'use strict';
// The shared server. First: reads from it where the commercial breaks are (ads/collect.js finds them there for every TV).
// One file holds all stations of a day, so the server never learns what is being watched.
// It is a few kilobytes and Cloudflare hands out its own copy; only names like .js are kept there without further settings.
// Second: once a day that the app works, and a report of faults, go there (ads/notes.js), only from a TV whose owner
// has been told and has left that on.
var http = require('http');
var url = require('url');
var address = require('./phone').address;
var Web = require('./web').Web;

var FRESH = 5 * 60e3;
var OLD = 6 * 3600e3; // nothing changes in older days any more
var DAY = 86400e3;

// o: { base, insecure, ca }
function Shared(o) {
    this.base = o.base; // e.g. https://example.com, or nothing
    this.web = o.base && new Web({ allowed: [url.parse(o.base).hostname], insecure: o.insecure, ca: o.ca, small: true });
    this.days = {}; // day -> { at, file: promise of the file or of null }
}

Shared.prototype.day = function (start) {
    var name = new Date(start).toISOString().slice(0, 10);
    var kept = this.days[name];
    if (kept && Math.abs(Date.now() - kept.at) < (kept.good && Date.now() - start > 4 * DAY ? OLD : FRESH)) return kept.file;
    var names = Object.keys(this.days);
    if (names.length >= 10) delete this.days[names[0]];
    // A server that does not answer is left alone for a while as well: the TV can look by itself.
    var mine = this.days[name] = { at: Date.now(), good: false };
    mine.file = this.web.once(this.base + '/breaks/' + name + '.js', null, null, 6000).then(function (r) {
        var x = r.status === 200 ? JSON.parse(r.text) : null;
        mine.good = !!(x && x.v === 1 && x.channels);
        return mine.good ? x : null;
    }).catch(function () { return null; });
    return mine.file;
};

// Resolves with { known: false }, or with { known: true, ads: [[from, to]], until, stop, more: false } in milliseconds of the clock.
Shared.prototype.find = function (channel, start) {
    if (!this.base || !(start > 0 && start < 1e14)) return Promise.resolve({ known: false });
    return this.day(start).then(function (file) {
        var list = file && Object.prototype.hasOwnProperty.call(file.channels, channel) && file.channels[channel];
        // [start, stop, [[from, to], ...]]: milliseconds, and seconds from the start
        var p = Array.isArray(list) && list.filter(function (x) { return Array.isArray(x) && Math.abs(x[0] - start) < 60e3; })[0];
        if (!p || !(p[1] > p[0] && p[1] - p[0] < DAY) || !Array.isArray(p[2]) || p[2].length > 100) return { known: false };
        var fine = p[2].every(function (b) { return Array.isArray(b) && b[0] >= 0 && b[1] > b[0] && b[1] * 1000 <= p[1] - p[0] + 60e3; });
        if (!fine) return { known: false };
        return { known: true, ads: p[2].map(function (b) { return [p[0] + b[0] * 1000, p[0] + b[1] * 1000]; }), until: p[1], stop: p[1], more: false };
    });
};

// What kind of a TV it is, as the TV itself says; for a report only.
Shared.prototype.model = function () {
    if (this.kind) return this.kind;
    return this.kind = new Promise(function (resolve) {
        var host = process.platform === 'linux' && address();
        if (!host) return resolve('');
        var req = http.get({ host: host, port: 8001, path: '/api/v2/', agent: false }, function (res) {
            var text = '';
            res.setEncoding('utf8');
            res.on('data', function (d) {
                text += d;
                if (text.length > 20000) req.abort();
            });
            res.on('end', function () { resolve((/"modelName"\s*:\s*"([\w-]{3,20})"/.exec(text) || ['', ''])[1]); });
        });
        req.setTimeout(3000, function () { req.abort(); });
        req.on('error', function () { resolve(''); });
        setTimeout(resolve, 4000, '');
    });
};

// tv: the number shown in the settings; without one nothing leaves the TV.
// No lines: only that the app works here.
Shared.prototype.note = function (tv, lines, version) {
    var self = this;
    if (!this.base || !/^\d{6}$/.test(tv)) return Promise.resolve({ off: true });
    return this.model().then(function (model) {
        var body = { v: 1, tv: String(tv), app: version, model: model, lines: lines.slice(0, 40).map(function (l) { return String(l).slice(0, 300); }) };
        if (!lines.length) body.hello = true;
        return self.web.once(self.base + '/notes', JSON.stringify(body), 'application/json', 8000);
    }).then(function (r) {
        // Refused for what it is: sending it again would not help.
        if (r.status === 200 || r.status === 400 || r.status === 413) return {};
        var e = new Error('reports: ' + r.status);
        e.code = 'NET';
        throw e;
    });
};

module.exports.Shared = Shared;
