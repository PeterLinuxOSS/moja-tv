'use strict';
// Asks the computer at home where the commercial breaks of a recording are.
// Without that computer the TV looks for them by itself, from the sound only: sound.js here and listen.js of the screen part.
// The answer gets better in steps: the picture first, then the sound, then the sound compared with
// programmes before and after. Each call of find() is one step; more: true means that another one is worth it.
var http = require('http');

var NEIGHBOURS = 4;

function Ads(address, platform, shortest) {
    this.address = address; // { host, port } or nothing
    this.shortest = address && address.shortest || shortest || 25 * 60e3;
    this.platform = platform;
    this.items = {}; // channel-start of a recording: how far its search is
    this.last = null; // the recording being watched
    this.turn = Promise.resolve();
}

Ads.prototype.remember = function (channel, s) {
    if (this.last) this.last.url = null; // its session has ended
    var it = this.last = this.item(channel, s.start);
    it.url = s.url;
    it.start = s.start;
    it.stop = s.stop;
};

Ads.prototype.item = function (channel, start) {
    var name = channel + '-' + start;
    var names = Object.keys(this.items);
    if (!this.items[name] && names.length >= 30) delete this.items[names[0]];
    return this.items[name] = this.items[name] || { name: name, channel: channel, step: 0, tried: [] };
};

// Lines for the log at home. Without that computer there is no log at all.
Ads.prototype.note = function (lines) {
    if (!this.address) return Promise.resolve({ off: true });
    return this.ask('/note', { lines: lines.slice(0, 40).map(function (l) { return String(l).slice(0, 300); }) });
};

Ads.prototype.ask = function (path, body) {
    var to = this.address;
    return new Promise(function (resolve, reject) {
        var text = JSON.stringify(body);
        var req = http.request({
            host: to.host, port: to.port, path: path, method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }
        }, function (res) {
            var got = '';
            res.setEncoding('utf8');
            res.on('data', function (d) {
                got += d;
                if (got.length > 1e5) req.abort();
            });
            res.on('end', function () {
                try {
                    if (res.statusCode !== 200) throw new Error('ads ' + res.statusCode);
                    resolve(JSON.parse(got));
                } catch (e) {
                    reject(e);
                }
            });
        });
        req.setTimeout(170000, function () { req.abort(); });
        req.on('error', reject);
        req.end(text);
    });
};

// Borrows one more programme of the same channel. Resolves with null when there is none left,
// with { missing: start } when it cannot be had. known: starts of programmes that are not needed.
Ads.prototype.next = function (it, epg, known) {
    var self = this;
    // The nearest ones first; at night there are other commercials.
    function far(p) {
        var hour = new Date(p.start).getHours();
        return Math.abs(p.start - it.start) + (hour >= 7 && hour <= 22 ? 0 : 1e9);
    }
    return this.platform.day(epg, it.start - 30 * 3600e3, Math.min(Date.now() - 60000, it.stop + 6 * 3600e3)).then(function (list) {
        var next = list.filter(function (p) {
            var long = p.stop - p.start;
            return !p.blocked && long >= self.shortest && long < 200 * 60e3 && p.stop < Date.now() - 300e3 &&
                (p.stop <= it.start + 60e3 || p.start >= it.stop - 60e3) && it.tried.indexOf(p.start) < 0 &&
                !known.some(function (k) { return Math.abs(k - p.start) < 60e3; });
        }).sort(function (a, b) { return far(a) - far(b); })[0];
        if (!next) return null;
        it.tried.push(next.start);
        // Not in the archive, or too many viewers right now.
        return self.platform.borrow(it.channel, next.start + 60000).catch(function () { return { missing: next.start }; });
    });
};

// Shows the computer one more programme of the same channel. Resolves with false when there is none left.
Ads.prototype.teach = function (it, group, epg) {
    var self = this;
    if (it.tried.length >= NEIGHBOURS) return Promise.resolve(false);
    return this.next(it, epg, []).then(function (r) {
        if (!r || r.missing) return !!r;
        return self.ask('/learn', { id: it.channel + '-' + r.start, group: group, at: r.start, url: r.url }).then(r.done, r.done).then(function () { return true; });
    });
};

// Resolves with { ads: [[from, to]], more } in milliseconds of the clock.
// One after another: a recording borrowed meanwhile counts as another viewer.
Ads.prototype.find = function (channel, start, group, epg) {
    var self = this;
    if (!this.address) return Promise.resolve({ ads: [], more: false });
    var mine = this.turn.then(function () { return self.look(channel, start, group, epg); });
    this.turn = mine.catch(function () {});
    return mine;
};

Ads.prototype.look = function (channel, start, group, epg) {
    var self = this;
    var it = this.item(channel, start);
    return (it.step > 1 ? this.teach(it, group, epg) : Promise.resolve(true)).then(function (taught) {
        return self.open(it, start).then(function (r) {
            if (!r) return { ads: [], more: false };
            it.start = r.start;
            it.stop = r.stop;
            return self.ask('/ads', { id: it.name, group: group, at: r.start, stop: r.stop, url: r.url, quick: it.step === 0 }).then(function (x) {
                it.step++;
                return {
                    ads: x.ads.map(function (a) { return [r.start + a[0] * 1000, r.start + a[1] * 1000]; }),
                    until: x.length > 0 ? r.start + x.length * 1000 : 0, // how far the recording reached
                    stop: r.stop,
                    more: taught && x.want > 0 || x.partial === true
                };
            }).then(function (x) { return r.done().then(function () { return x; }); }, function (e) { return r.done().then(function () { throw e; }); });
        });
    });
};

// The recording being watched is open already; the next one is borrowed for a moment.
Ads.prototype.open = function (it, start) {
    if (it.url) return Promise.resolve({ url: it.url, start: it.start, stop: it.stop, done: function () { return Promise.resolve(); } });
    return this.platform.borrow(it.channel, start + 1000).then(function (r) {
        return r.start === start ? r : r.done().then(function () { return null; });
    });
};

module.exports.Ads = Ads;
