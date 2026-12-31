'use strict';
// Signing in from a phone: the TV shows a QR code, the phone opens a small page from the TV and sends the account back.
// The page is there only while the sign-in screen is. The network carries plain HTTP, so the account is encrypted with
// a random key that is only in the QR code: it stands after # in the address, which browsers never send.
var http = require('http');
var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');

var IDLE = 20000; // the sign-in screen asks every second or two; without it the page closes

function sha(text) { return crypto.createHash('sha256').update(text, 'utf8').digest(); }

function address() {
    var all = os.networkInterfaces();
    var found = [];
    Object.keys(all).forEach(function (name) {
        all[name].forEach(function (a) {
            if ((a.family === 'IPv4' || a.family === 4) && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) found.push(a.address);
        });
    });
    return found[0];
}

function Phone(options) {
    this.options = options; // { port, host }, or nothing: no signing in from a phone
    this.server = null;
}

// Opens the page, or keeps it open. Resolves with { url, account }; no url when it is not possible here.
Phone.prototype.ask = function () {
    var self = this;
    if (!this.options) return Promise.resolve({});
    clearTimeout(this.timer);
    this.timer = setTimeout(function () { self.stop(); }, IDLE);
    var opened = this.opened = this.opened || this.open();
    return opened.then(function (url) {
        var account = self.account;
        self.account = null;
        return { url: url, account: account || undefined };
    }, function (e) {
        self.stop();
        throw e;
    });
};

Phone.prototype.stop = function () {
    clearTimeout(this.timer);
    if (this.server) this.server.close();
    this.server = this.opened = this.account = this.key = null;
};

Phone.prototype.open = function () {
    var self = this;
    var host = this.options.host || address();
    if (!host) return Promise.reject(new Error('the TV has no address in a home network'));
    var here = host + ':' + this.options.port;
    this.key = crypto.randomBytes(16).toString('hex');
    this.seen = {};
    this.bad = 0;
    return new Promise(function (resolve, reject) {
        var server = self.server = http.createServer(function (req, res) {
            function send(status, type, text) {
                res.writeHead(status, {
                    'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close', 'X-Content-Type-Options': 'nosniff',
                    'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"
                });
                res.end(text);
            }
            if (server !== self.server || req.headers.host !== here) return send(403, 'text/plain', '');
            if (req.method === 'GET' && req.url === '/') return send(200, 'text/html', fs.readFileSync(path.join(__dirname, 'phone.html'), 'utf8'));
            if (req.method !== 'POST' || req.url !== '/send') return send(404, 'text/plain', '');
            var text = '';
            req.setEncoding('utf8');
            req.on('data', function (d) {
                text += d;
                if (text.length > 5000) req.connection.destroy();
            });
            req.on('end', function () {
                var account = self.server === server && self.read(text);
                if (account) self.account = account;
                else if (++self.bad >= 20) self.stop(); // somebody is guessing; the screen opens it again with another key
                send(account ? 200 : 400, 'application/json', '{}');
            });
        });
        server.setTimeout(15000);
        server.on('error', reject);
        server.listen(self.options.port, host, function () { resolve('http://' + here + '/#' + self.key); });
    });
};

// The same as in phone.html: n is used once, c the account in hex, m proves that the sender has seen the QR code.
Phone.prototype.read = function (text) {
    try {
        var b = JSON.parse(text);
        if (!/^[0-9a-f]{32}$/.test(b.n) || !/^([0-9a-f]{2}){2,1000}$/.test(b.c) || this.seen[b.n]) return null;
        var start = this.key + '|m|';
        if (sha(start + sha(start + b.n + '|' + b.c).toString('hex')).toString('hex') !== b.m) return null;
        this.seen[b.n] = true;
        var data = new Buffer(b.c, 'hex');
        for (var i = 0; i < data.length; i += 32) {
            var pad = sha(this.key + '|e|' + b.n + '|' + i / 32);
            for (var j = 0; j < 32 && i + j < data.length; j++) data[i + j] ^= pad[j];
        }
        var a = JSON.parse(data.toString('utf8'));
        if (typeof a.username !== 'string' || typeof a.password !== 'string' || !a.username || !a.password) return null;
        return { username: a.username.slice(0, 200), password: a.password.slice(0, 200) };
    } catch (e) {
        return null;
    }
};

module.exports.Phone = Phone;
module.exports.address = address;
