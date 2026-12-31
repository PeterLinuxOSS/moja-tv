'use strict';
// Opens the sound of a recording for the screen part, which looks for commercial breaks in it by itself.
// Without a computer at home nothing else can do it.
var crypto = require('crypto');
var http = require('http');
var https = require('https');
var url = require('url');
var failure = require('./web').failure;

var LONGEST = 300000; // a borrowed recording is given back at the latest then

function Sound(web, ads) {
    this.web = web; // may open only the servers with streams
    this.ads = ads;
    this.key = null;
    this.pieces = [];
    this.back = null; // gives back what is borrowed
}

// Ends the borrowed recording, so that it does not count as another viewer.
Sound.prototype.done = function () {
    var back = this.back;
    this.back = null;
    clearTimeout(this.timer);
    return Promise.resolve(back && back());
};

Sound.prototype.list = function (address) {
    return this.web.open(address).then(function (r) {
        if (r.status !== 200 || r.text.indexOf('#EXTM3U') !== 0) throw failure('NET', 'playlist: ' + r.status);
        return { url: r.url, lines: r.text.split(/\r?\n/).filter(Boolean) };
    });
};

// The address of the list with sound only; the smallest picture when there is none.
function smallest(r) {
    var sound = null, only = null, small = null, least = Infinity;
    r.lines.forEach(function (l, i) {
        var m = /^#EXT-X-MEDIA:.*TYPE=AUDIO.*URI="([^"]+)"/.exec(l);
        if (m && !sound) sound = m[1];
        if (l.indexOf('#EXT-X-STREAM-INF') !== 0 || !r.lines[i + 1]) return;
        var size = /RESOLUTION=\d+x(\d+)/.exec(l);
        if (!size) only = r.lines[i + 1];
        else if (Number(size[1]) < least) {
            least = Number(size[1]);
            small = r.lines[i + 1];
        }
    });
    var found = sound || only || small;
    return found && url.resolve(r.url, found);
}

Sound.prototype.open = function (r) {
    var self = this;
    return this.list(r.url).then(function (top) {
        var next = smallest(top);
        return next ? self.list(next) : top;
    }).then(function (l) {
        var at = 0, length = 0, pieces = [];
        l.lines.forEach(function (x) {
            if (x.indexOf('#EXTINF:') === 0) length = parseFloat(x.slice(8)) || 0;
            else if (x.charAt(0) !== '#') {
                pieces.push([Math.round(at * 1000) / 1000, url.resolve(l.url, x)]);
                at += length;
            }
        });
        if (pieces.length > 20000 || !(at < 12 * 3600)) throw failure('SERVER', 'length of the recording');
        self.key = crypto.randomBytes(16).toString('hex');
        self.pieces = pieces.map(function (p) { return p[1]; });
        return { start: r.start, stop: r.stop, length: at, pieces: pieces, path: '/piece/' + self.key + '/' };
    });
};

// own: the recording being watched. Otherwise one more programme of the channel; known: starts of those that are not needed.
// Resolves with { none: true } when there is none left.
Sound.prototype.ask = function (b) {
    var self = this;
    var channel = Number(b.channel), start = Number(b.start);
    return this.done().then(function () {
        var it = self.ads.item(channel, start);
        if (b.own) return self.ads.open(it, start);
        it.stop = it.stop || Number(b.stop);
        return self.ads.next(it, String(b.epg), [].concat(b.known || []).map(Number));
    }).then(function (r) {
        if (!r) return { none: true };
        if (r.missing) return r;
        self.back = r.done;
        self.timer = setTimeout(function () { self.done(); }, LONGEST);
        return self.open(r).catch(function (e) {
            return self.done().then(function () { throw e; });
        });
    });
};

// A piece through this part, in case the screen may not open it itself. Returns false when it is not one of ours.
Sound.prototype.send = function (path, res) {
    var m = /^\/piece\/([0-9a-f]{32})\/(\d+)$/.exec(path);
    var address = m && m[1] === this.key && this.pieces[m[2]];
    if (!address) return false;
    var u = url.parse(address);
    var plain = this.web.insecure;
    function fail() {
        if (!res.headersSent) res.writeHead(502);
        res.end();
    }
    if (u.protocol !== (plain ? 'http:' : 'https:') || this.web.allowed.indexOf(u.hostname) < 0) {
        fail();
        return true;
    }
    var req = (plain ? http : https).get({
        hostname: u.hostname, port: u.port, path: u.path, agent: this.web.agent, ca: this.web.ca, rejectUnauthorized: true
    }, function (r) {
        res.writeHead(r.statusCode === 200 ? 200 : 502, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
        r.pipe(res);
    });
    req.setTimeout(20000, function () { req.abort(); });
    req.on('error', fail);
    return true;
};

module.exports = { Sound: Sound };
