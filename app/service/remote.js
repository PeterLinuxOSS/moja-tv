'use strict';
// Remote control from Home Assistant, only when the viewer turned it on in the settings.
// Pairing: the TV shows a code of six digits while that setting is on the screen; it is good for a few minutes more. Both sides agree on a key by
// Diffie-Hellman and prove with it that they know the code, so listening on the network gives neither away.
// Every later request is signed with the key, and so is every answer. What plays is not secret and goes in the open.
var http = require('http');
var crypto = require('crypto');
var address = require('./phone').address;

var IDLE = 40000; // the app asks all the time; when it stopped, it was closed
var HOLD = 20000; // how long a question waits for something new
var LINGER = 300000; // writing the code down elsewhere takes a while
var TRIES = 5; // wrong codes, then there is another one
var WINDOW = 10000; // the numbers of requests are milliseconds; some come out of order
var GROUP = 'modp14';
var APP_ID = 'MojaTV0001.App';

function mac(key, text) { return crypto.createHmac('sha256', key).update(text, 'utf8').digest('hex'); }

function same(a, b) {
    if (typeof a !== 'string' || a.length !== b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return !diff;
}

function fail(status, error) {
    var e = new Error(error);
    e.status = status;
    e.code = error;
    return e;
}

function Remote(options) {
    this.options = options; // { port, host, version }, or nothing: no remote control
    this.sockets = [];
    this.commands = [];
    this.waiting = []; // for something new to show: functions
    this.pending = {}; // commands the app has not answered yet
    this.keys = {};
    this.seen = {};
    this.rev = 0;
    this.count = 0;
}

// ---- for the app on the TV

// The app asks again and again: { id, keys: [{ id, key }] }.
// Resolves with what to do, or with nothing after a while. needs: the service does not know what is on.
Remote.prototype.ask = function (b) {
    var self = this;
    if (!this.options) return Promise.resolve({ none: true });
    this.id = String(b.id);
    this.keys = {};
    [].concat(b.keys || []).forEach(function (k) { self.keys[k.id] = String(k.key); });
    if (this.paired && this.keys[this.paired.id]) this.paired = null;
    if (this.paired) this.keys[this.paired.id] = this.paired.key;
    clearTimeout(this.timer);
    this.timer = setTimeout(function () { self.stop(); }, IDLE);
    this.opened = this.opened || this.open();
    return this.opened.then(function () {
        if (self.answer) self.answer(); // an older question of the app is over
        return new Promise(function (resolve) {
            var timer = setTimeout(done, HOLD);
            function done() {
                clearTimeout(timer);
                self.answer = null;
                resolve({ commands: self.commands.splice(0), paired: self.paired || undefined, code: self.code || undefined, refused: self.refused || undefined, needs: !self.state });
                self.refused = 0;
            }
            self.answer = done;
            if (self.commands.length || self.paired || !self.state) done();
        });
    }, function (e) {
        self.stop();
        throw e;
    });
};

// What is on the screen now. The time it came is kept: an answer may go out much later.
Remote.prototype.show = function (state, channels) {
    if (channels) {
        this.channels = channels;
        this.list = crypto.createHash('sha256').update(JSON.stringify(channels)).digest('hex').slice(0, 16);
    }
    this.state = state;
    this.stateAt = Date.now();
    this.rev++;
    this.waiting.splice(0).forEach(function (f) { f(); });
};

// The code is made for the screen. Who leaves it and comes back finds the same one.
Remote.prototype.pair = function (on) {
    var self = this;
    clearTimeout(this.codeTimer);
    if (!on || !this.options) {
        if (this.code) this.codeTimer = setTimeout(function () { self.code = self.dh = null; }, this.options.linger || LINGER);
        return {};
    }
    if (!this.code) this.fresh();
    return { code: this.code, address: this.options.host || address() };
};

Remote.prototype.fresh = function () {
    this.code = ('00000' + crypto.randomBytes(4).readUInt32BE(0) % 1000000).slice(-6);
    this.dh = crypto.getDiffieHellman(GROUP);
    this.dh.generateKeys();
    this.bad = 0;
};

// The app did, or could not do, what was asked.
Remote.prototype.done = function (id, error) {
    var f = this.pending[id];
    if (f) f(error ? String(error).slice(0, 200) : null);
};

Remote.prototype.stop = function () {
    clearTimeout(this.timer);
    clearTimeout(this.codeTimer);
    this.refused = 0;
    if (this.server) this.server.close();
    this.server = this.opened = this.state = this.code = this.dh = this.paired = null;
    this.commands = [];
    for (var id in this.pending) this.pending[id]('Appka sa zavrela.');
    this.waiting.splice(0).forEach(function (f) { f(); });
    if (this.answer) this.answer();
    // Whoever waits for news learns at once that the app is gone.
    this.sockets.splice(0).forEach(function (s) { s.destroy(); });
};

// ---- for the home network

Remote.prototype.open = function () {
    var self = this;
    var host = this.options.host || address();
    if (!host) return Promise.reject(new Error('the TV has no address in a home network'));
    var here = host + ':' + this.options.port;
    this.boot = crypto.randomBytes(8).toString('hex'); // a request signed for an earlier run is refused
    this.seen = {};
    return new Promise(function (resolve, reject) {
        var server = self.server = http.createServer(function (req, res) {
            var text = '';
            var sign = null;
            function send(status, body) {
                var out = JSON.stringify(body);
                var headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close', 'X-Content-Type-Options': 'nosniff' };
                if (sign) headers['X-Mac'] = mac(sign.key, 'tv|' + sign.n + '|' + out);
                res.writeHead(status, headers);
                res.end(out);
            }
            // The name in the address must be the TV itself: a web page under a name of its own is refused.
            if (server !== self.server || req.headers.host !== here || req.headers.origin) return send(403, {});
            req.setEncoding('utf8');
            req.on('data', function (d) {
                text += d;
                if (text.length > 5000) req.connection.destroy();
            });
            req.on('end', function () {
                Promise.resolve().then(function () {
                    if (req.method === 'GET' && req.url === '/hello') return self.hello();
                    if (req.method !== 'POST') throw fail(404, 'UNKNOWN');
                    if (req.url === '/pair') return self.agree(JSON.parse(text));
                    if (['/wait', '/channels', '/do'].indexOf(req.url) < 0) throw fail(404, 'UNKNOWN');
                    sign = self.check(req, text);
                    var b = JSON.parse(text);
                    return req.url === '/wait' ? self.wait(b) : req.url === '/do' ? self.command(b) : { list: self.list, channels: self.channels || [] };
                }).then(function (r) { send(200, r); }, function (e) {
                    send(e.status || 400, e.status === 401 ? { error: e.code, boot: self.boot, top: e.top } : { error: e.status ? e.code : 'BAD' });
                });
            });
        });
        server.maxConnections = 20;
        server.setTimeout(HOLD + 10000);
        server.on('connection', function (s) {
            self.sockets.push(s);
            s.on('close', function () {
                var at = self.sockets.indexOf(s);
                if (at >= 0) self.sockets.splice(at, 1);
            });
        });
        server.on('error', reject);
        server.listen(self.options.port, host, function () { resolve(); });
    });
};

Remote.prototype.hello = function () {
    var r = { app: 'moja-tv', name: 'Moja TV', version: this.options.version, id: this.id, appId: APP_ID, boot: this.boot, pairing: !!this.code };
    if (this.code) r.public = pad(this.dh.getPublicKey('hex'));
    return r;
};

function pad(hex) {
    while (hex.length < 512) hex = '0' + hex;
    return hex;
}

// { public, proof }: the other side has made the same key and knows the code.
Remote.prototype.agree = function (b) {
    if (!this.code) throw fail(409, 'CLOSED');
    if (!/^[0-9a-f]{512}$/.test(b.public)) throw fail(400, 'BAD');
    // 0, 1 and p - 1 would make a key that anybody can guess.
    var prime = pad(this.dh.getPrime('hex'));
    if (/^0*[01]$/.test(b.public) || b.public >= prime.slice(0, -1) + (parseInt(prime.slice(-1), 16) - 1).toString(16)) throw fail(400, 'BAD');
    var secret = crypto.createHash('sha256').update(new Buffer(pad(this.dh.computeSecret(b.public, 'hex', 'hex')), 'hex')).digest();
    var talk = this.code + '|' + b.public + '|' + pad(this.dh.getPublicKey('hex'));
    if (!same(b.proof, mac(secret, 'ha|' + talk))) {
        if (++this.bad >= TRIES) this.fresh();
        this.refused = (this.refused || 0) + 1;
        if (this.answer) this.answer(); // the screen has to tell it, and to show the new code
        throw fail(403, 'CODE');
    }
    var id = crypto.randomBytes(8).toString('hex');
    this.paired = { id: id, key: mac(secret, 'key') };
    this.keys[id] = this.paired.key;
    this.code = this.dh = null; // one code, one pairing
    if (this.answer) this.answer();
    return { client: id, proof: mac(secret, 'tv|' + talk + '|' + id) };
};

// Signed by somebody paired, for this run, and not seen before.
Remote.prototype.check = function (req, text) {
    var id = String(req.headers['x-id']);
    var n = Number(req.headers['x-n']);
    var key = Object.prototype.hasOwnProperty.call(this.keys, id) && this.keys[id];
    if (!key || !(n > 0) || n % 1 || !same(req.headers['x-mac'], mac(key, [this.boot, n, req.url, text].join('|')))) throw fail(401, 'KEY');
    var mine = this.seen[id] = this.seen[id] || { top: 0, n: {} };
    if (mine.n[n] || n < mine.top - WINDOW) {
        var old = fail(401, 'OLD');
        old.top = mine.top; // the clock of the other side may have gone back
        throw old;
    }
    mine.n[n] = true;
    mine.top = Math.max(mine.top, n);
    for (var gone in mine.n) if (Number(gone) < mine.top - WINDOW) delete mine.n[gone];
    return { key: key, n: n };
};

// Answers once there is something newer than what the other side has.
Remote.prototype.wait = function (b) {
    var self = this;
    function now() { return { rev: self.rev, list: self.list, state: self.state || null, age: self.state ? Date.now() - self.stateAt : 0 }; }
    if (b.rev !== this.rev) return now();
    return new Promise(function (resolve) {
        var timer = setTimeout(done, HOLD);
        function done() {
            clearTimeout(timer);
            var at = self.waiting.indexOf(done);
            if (at >= 0) self.waiting.splice(at, 1);
            resolve(now());
        }
        self.waiting.push(done);
    });
};

var KNOWN = { play: 1, pause: 1, live: 1, start: 1, next: 1, skip: 1, up: 1, down: 1, channel: 1, seek: 1, exit: 1 };

Remote.prototype.command = function (b) {
    var self = this;
    if (!KNOWN.hasOwnProperty(b.do) || (b.value !== undefined && typeof b.value !== 'number')) throw fail(400, 'BAD');
    if (this.commands.length >= 10) throw fail(429, 'BUSY');
    var id = ++this.count;
    return new Promise(function (resolve) {
        var timer = setTimeout(done, 8000, 'Appka neodpovedá.');
        function done(error) {
            clearTimeout(timer);
            delete self.pending[id];
            // Too late now: it must not happen by itself some time later.
            self.commands = self.commands.filter(function (c) { return c.id !== id; });
            resolve(error ? { ok: false, message: error } : { ok: true });
        }
        self.pending[id] = done;
        self.commands.push({ id: id, do: b.do, value: b.value });
        if (self.answer) self.answer();
    });
};

module.exports.Remote = Remote;
