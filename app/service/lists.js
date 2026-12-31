'use strict';
// Playlists the player gets from the app instead of from the server:
// - only the best picture. The TV picks among five by itself and often stays at a poor one.
// - a programme still on air has an open-ended playlist. Players take that for a live stream
//   and cannot start or jump inside it, so they get a copy that ends where it ends right now.
var crypto = require('crypto');
var url = require('url');
var failure = require('./web').failure;

function Lists(web) {
    this.web = web;
    this.key = null; // only the stream opened last is kept
    this.files = [];
    this.asked = 0;
}

Lists.prototype.load = function (address) {
    return this.web.open(address).then(function (r) {
        if (r.status !== 200 || r.text.indexOf('#EXTM3U') !== 0) throw failure('NET', 'playlist: ' + r.status);
        return r;
    });
};

// Leaves the tallest picture in a list of variants; returns its height.
function best(lines) {
    var variants = [];
    lines.forEach(function (l, i) {
        if (l.indexOf('#EXT-X-STREAM-INF') !== 0) return;
        var size = /RESOLUTION=\d+x(\d+)/.exec(l);
        var rate = /[:,]BANDWIDTH=(\d+)/.exec(l);
        variants.push({ at: i, height: size ? Number(size[1]) : 0, rate: rate ? Number(rate[1]) : 0 });
    });
    var top = variants.slice().sort(function (a, b) { return b.height - a.height || b.rate - a.rate; })[0];
    return {
        height: top ? top.height : 0,
        lines: !top || !top.height ? lines : lines.filter(function (l, i) {
            return !variants.some(function (v) { return v !== top && (v.at === i || v.at + 1 === i); });
        })
    };
}

Lists.prototype.absolute = function (r, lines, name) {
    function at(uri) { return name(url.resolve(r.url, uri)); }
    return lines.map(function (l) {
        if (l.charAt(0) !== '#') return at(l);
        return l.replace(/URI="([^"]+)"/, function (all, uri) { return 'URI="' + at(uri) + '"'; });
    });
};

function linesOf(text) { return text.split(/\r?\n/).filter(Boolean); }

Lists.prototype.closed = function (r) {
    var lines = this.absolute(r, linesOf(r.text), function (u) { return u; });
    if (lines.indexOf('#EXT-X-ENDLIST') < 0) lines.push('#EXT-X-ENDLIST');
    return lines.join('\n') + '\n';
};

// options.close: the copy has an end; options.all: every quality is left for the player to choose from.
// Resolves with { path, height }; no path when the original serves as well.
Lists.prototype.open = function (address, options) {
    var self = this;
    var mine = ++this.asked;
    return this.load(address).then(function (r) {
        if (mine !== self.asked) return { path: null, height: 0 }; // another stream was opened meanwhile
        var lines = linesOf(r.text);
        var master = r.text.indexOf('#EXT-X-STREAM-INF') >= 0;
        if (!master && !options.close) return { path: null, height: 0 };
        self.key = crypto.randomBytes(16).toString('hex');
        self.files = [];
        var pick = master ? best(lines) : { height: 0 };
        self.index = master ? self.absolute(r, options.all ? lines : pick.lines, function (u) {
            return options.close ? self.files.push(u) - 1 + '.m3u8' : u;
        }).join('\n') + '\n' : self.closed(r);
        return { path: '/list/' + self.key + '/index.m3u8', height: options.all ? 0 : pick.height };
    });
};

// The text for a local path, or null.
Lists.prototype.get = function (path) {
    var m = /^\/list\/([0-9a-f]{32})\/(index|\d+)\.m3u8$/.exec(path);
    var self = this;
    if (!m || m[1] !== this.key) return null;
    if (m[2] === 'index') return Promise.resolve(this.index);
    if (!this.files[m[2]]) return null;
    return this.load(this.files[m[2]]).then(function (r) { return self.closed(r); });
};

module.exports = { Lists: Lists };
