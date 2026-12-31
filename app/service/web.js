'use strict';
// A small HTTPS client with cookies, on Node.js core modules only: the TV runs Node.js 4.
var https = require('https');
var http = require('http');
var url = require('url');
var zlib = require('zlib');

function failure(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
}

function Web(options) {
    this.allowed = options.allowed; // host names requests and redirects may go to
    this.insecure = options.insecure || false; // plain http, only for the test server
    this.ca = options.ca;
    this.small = options.small || false; // ask for compressed answers
    this.name = options.agent || 'Mozilla/5.0 (SMART-TV; Tizen 5.0) MojaTV/1.0';
    this.cookies = [];
    this.agent = new (this.insecure ? http : https).Agent({ keepAlive: true, maxSockets: 6 });
}

Web.prototype.clear = function () {
    this.cookies = [];
};

Web.prototype.setCookie = function (host, line) {
    var parts = line.split(';');
    var eq = parts[0].indexOf('=');
    if (eq < 1) return;
    var c = { name: parts[0].slice(0, eq).trim(), value: parts[0].slice(eq + 1).trim(), host: host, sub: false, path: '/' };
    var gone = false;
    parts.slice(1).forEach(function (p) {
        var i = p.indexOf('=');
        var k = (i < 0 ? p : p.slice(0, i)).trim().toLowerCase();
        var v = i < 0 ? '' : p.slice(i + 1).trim();
        if (k === 'path' && v.charAt(0) === '/') c.path = v;
        if (k === 'domain' && v) {
            v = v.replace(/^\./, '').toLowerCase();
            if (host === v || host.slice(-v.length - 1) === '.' + v) {
                c.host = v;
                c.sub = true;
            }
        }
        if (k === 'max-age' && Number(v) <= 0) gone = true;
        if (k === 'expires' && Date.parse(v) < Date.now()) gone = true;
    });
    this.cookies = this.cookies.filter(function (o) {
        return !(o.name === c.name && o.host === c.host && o.path === c.path);
    });
    if (!gone) this.cookies.push(c);
};

Web.prototype.cookieHeader = function (host, path) {
    return this.cookies.filter(function (c) {
        var hostOk = c.host === host || (c.sub && host.slice(-c.host.length - 1) === '.' + c.host);
        var base = c.path.charAt(c.path.length - 1) === '/' ? c.path : c.path + '/';
        return hostOk && (path === c.path || path.indexOf(base) === 0);
    }).sort(function (a, b) {
        return b.path.length - a.path.length;
    }).map(function (c) {
        return c.name + '=' + c.value;
    }).join('; ');
};

Web.prototype.once = function (address, body, type, timeout) {
    var self = this;
    var u = url.parse(address);
    var scheme = this.insecure ? 'http:' : 'https:';
    if (u.protocol !== scheme || this.allowed.indexOf(u.hostname) < 0) {
        return Promise.reject(failure('SERVER', 'refused to open ' + u.protocol + '//' + u.hostname));
    }
    return new Promise(function (resolve, reject) {
        var headers = { 'User-Agent': self.name, Accept: '*/*' };
        var cookie = self.cookieHeader(u.hostname, u.pathname || '/');
        if (cookie) headers.Cookie = cookie;
        if (self.small) headers['Accept-Encoding'] = 'gzip';
        var data = body === null || body === undefined ? null : new Buffer(body, 'utf8');
        if (data) {
            headers['Content-Type'] = type;
            headers['Content-Length'] = data.length;
        }
        var done = false;
        var timer;
        function finish(err, value) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (err) reject(failure('NET', String(err.message || err)));
            else resolve(value);
        }
        var req = (self.insecure ? http : https).request({
            method: data ? 'POST' : 'GET',
            hostname: u.hostname,
            port: u.port,
            path: u.path,
            headers: headers,
            agent: self.agent,
            ca: self.ca,
            rejectUnauthorized: true
        }, function (res) {
            var chunks = [];
            var size = 0;
            (res.headers['set-cookie'] || []).forEach(function (l) {
                self.setCookie(u.hostname, l);
            });
            res.on('data', function (c) {
                size += c.length;
                if (size > 8e6) return req.abort();
                chunks.push(c);
            });
            res.on('end', function () {
                function whole(data) {
                    finish(null, { status: res.statusCode, location: res.headers.location, url: address, text: data.toString('utf8') });
                }
                var data = Buffer.concat(chunks);
                if (res.headers['content-encoding'] !== 'gzip') return whole(data);
                zlib.gunzip(data, function (e, text) {
                    if (e || text.length > 8e6) finish(e || new Error('too long'));
                    else whole(text);
                });
            });
            // Node.js 4 can say "aborted" after a complete answer; "end" still follows then.
            res.on('aborted', function () {
                setTimeout(finish, 300, new Error('the connection was cut'));
            });
        });
        timer = setTimeout(function () {
            finish(new Error('no answer in time'));
            req.abort();
        }, timeout || 12000);
        req.on('error', finish);
        req.end(data || undefined);
    });
};

Web.prototype.open = function (address, body, type, hops) {
    var self = this;
    hops = hops || 0;
    return this.once(address, body, type).then(function (res) {
        if (res.status < 300 || res.status > 399 || !res.location) return res;
        if (hops > 12) throw failure('SERVER', 'too many redirects');
        // 307 and 308 would repeat the form, password included; no page here needs that.
        if (res.status > 303 && body) throw failure('SERVER', 'unexpected redirect');
        return self.open(url.resolve(address, res.location), null, null, hops + 1);
    });
};

// Passes a piece of a stream on, once it is here whole. The player gives up the whole stream when one piece fails,
// though it has a minute of picture left; so a piece that fails is asked for again, over a new connection.
// onFail(text): it did not come at all.
var AGAIN = [300, 1000, 2000, 3000, 4000, 5000];
Web.prototype.pipe = function (address, res, onFail) {
    var self = this;
    var u = url.parse(address);
    var tries = 0;
    var gone = false;
    var req;
    var timer;
    function fail(why) {
        if (gone) return;
        if (onFail) onFail('piece: ' + why + ', tries ' + (tries + 1));
        res.writeHead(502);
        res.end();
    }
    if (u.protocol !== (this.insecure ? 'http:' : 'https:') || this.allowed.indexOf(u.hostname) < 0) return fail('refused');
    function ask() {
        var over = false;
        function next(why) {
            if (over || gone) return;
            over = true;
            req.abort();
            if (tries >= AGAIN.length) return fail(why);
            timer = setTimeout(ask, AGAIN[tries++]);
        }
        req = (self.insecure ? http : https).get({
            hostname: u.hostname, port: u.port, path: u.path, agent: tries ? false : self.agent, ca: self.ca, rejectUnauthorized: true
        }, function (r) {
            var chunks = [];
            var size = 0;
            if (r.statusCode !== 200) {
                r.resume();
                return next(r.statusCode);
            }
            r.on('data', function (c) {
                size += c.length;
                if (size > 4e7) return next('too long');
                chunks.push(c);
            });
            r.on('aborted', function () { if (!(size && size === Number(r.headers['content-length']))) next('cut'); });
            r.on('end', function () {
                if (over || gone) return;
                if (!size || r.headers['content-length'] && size !== Number(r.headers['content-length'])) return next('cut');
                over = true;
                res.writeHead(200, { 'Content-Type': r.headers['content-type'] || 'application/octet-stream', 'Content-Length': size, 'Cache-Control': 'no-store' });
                res.end(Buffer.concat(chunks));
            });
        });
        req.setTimeout(8000, function () { next('no answer in time'); });
        req.on('error', function (e) { next(e.code || e.message); });
    }
    res.on('close', function () { // the player does not want it any more
        gone = true;
        clearTimeout(timer);
        if (req) req.abort();
    });
    ask();
};

module.exports = { Web: Web, failure: failure };
