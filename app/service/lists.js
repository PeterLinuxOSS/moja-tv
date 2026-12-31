'use strict';
// Playlists the player gets from the app instead of from the server:
// - only the best picture. The TV picks among five by itself and often stays at a poor one.
// - a programme still on air has an open-ended playlist. Players take that for a live stream
//   and cannot start or jump inside it, so they get a copy that ends where it ends right now.
//   A viewer some minutes behind would soon come to that end and the picture would go black for a while. So the copy may
//   also go on to the end of the programme: the pieces that are not there yet come through this part once they are.
var crypto = require('crypto');
var url = require('url');
var failure = require('./web').failure;

// The player has about a minute of picture in store when it asks for the next piece.
var WAIT = 60000;

function Lists(web) {
    this.web = web;
    this.kept = []; // the streams opened last: the next recording is opened while the one before it still plays
    this.asked = 0;
    this.trouble = null; // { at, text }: why a piece did not come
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

// k: the stream it belongs to, file: its number there.
Lists.prototype.closed = function (r, k, file) {
    var lines = this.absolute(r, linesOf(r.text), function (u) { return u; });
    if (lines.indexOf('#EXT-X-ENDLIST') < 0) {
        if (k.length) whole(lines, k.length, file);
        lines.push('#EXT-X-ENDLIST');
    }
    return lines.join('\n') + '\n';
};

// Adds the pieces that are still to come.
function whole(lines, length, file) {
    var at = 0, count = 0, last = 0;
    lines.forEach(function (l) {
        if (l.indexOf('#EXTINF:') === 0) at += last = parseFloat(l.slice(8)) || 0;
        else if (l.charAt(0) !== '#') count++;
    });
    if (!(last > 1)) return;
    for (; at + last / 2 < length && count < 20000; at += last) lines.push('#EXTINF:' + last.toFixed(3) + ',', file + '-' + count++ + '.ts');
}

Lists.prototype.failed = function (text) { this.trouble = { at: Date.now(), text: text }; };

Lists.prototype.find = function (key) {
    return this.kept.filter(function (k) { return k.key === key; })[0];
};

// The address of a piece, as soon as there is one. Resolves with null when it will not come.
Lists.prototype.piece = function (path) {
    var m = /^\/list\/([0-9a-f]{32})\/(\d+)-(\d+)\.ts$/.exec(path);
    var self = this;
    var k = m && this.find(m[1]);
    if (!k || !k.files[m[2]]) return null;
    var file = m[2], number = Number(m[3]), until = Date.now() + WAIT;
    function look() {
        if (self.kept.indexOf(k) < 0) return null;
        var known = k.now[file];
        if (known && known.pieces[number]) return known.pieces[number];
        if (known && known.ended || Date.now() > until) {
            self.failed('piece ' + number + (known.ended ? ': the recording ended at ' : ' not there, known ') + known.pieces.length + (known.why ? ', ' + known.why : ''));
            return null;
        }
        // More pieces may be asked for at once; the list is loaded for all of them, every two seconds at most.
        if (!known || !known.loading && Date.now() - known.at > 2000) {
            known = k.now[file] = known || { pieces: [], at: 0 };
            known.loading = self.load(k.files[file]).then(function (r) {
                var lines = linesOf(r.text);
                known.pieces = lines.filter(function (l) { return l.charAt(0) !== '#'; }).map(function (l) { return url.resolve(r.url, l); });
                known.ended = lines.indexOf('#EXT-X-ENDLIST') >= 0;
                known.why = '';
            }).catch(function (e) { known.why = String(e.message || e).slice(0, 80); /* the next time */ }).then(function () {
                known.at = Date.now();
                known.loading = null;
            });
        }
        return (known.loading || new Promise(function (r) { setTimeout(r, 500); })).then(look);
    }
    return Promise.resolve(look());
};

// options.length: seconds of the whole recording, for a copy that goes on to its end.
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
        // length: of the whole recording, when the copy goes on to its end; now: number of a file -> its pieces known so far
        var k = { key: crypto.randomBytes(16).toString('hex'), files: [], length: options.length || 0, now: {} };
        var pick = master ? best(lines) : { height: 0 };
        k.index = master ? self.absolute(r, options.all ? lines : pick.lines, function (u) {
            return options.close ? k.files.push(u) - 1 + '.m3u8' : u;
        }).join('\n') + '\n' : self.closed(r, k, k.files.push(r.url) - 1);
        self.kept = self.kept.slice(-1).concat(k);
        return { path: '/list/' + k.key + '/index.m3u8', height: options.all ? 0 : pick.height };
    });
};

// The text for a local path, or null.
Lists.prototype.get = function (path) {
    var m = /^\/list\/([0-9a-f]{32})\/(index|\d+)\.m3u8$/.exec(path);
    var self = this;
    var k = m && this.find(m[1]);
    if (!k) return null;
    if (m[2] === 'index') return Promise.resolve(k.index);
    if (!k.files[m[2]]) return null;
    return this.load(k.files[m[2]]).then(function (r) { return self.closed(r, k, m[2]); });
};

module.exports = { Lists: Lists };
