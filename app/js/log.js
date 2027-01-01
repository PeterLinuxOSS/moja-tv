'use strict';
// What happened in the app, for finding bugs. It goes to the computer at home. An app built without one keeps nothing,
// until the viewer switches reports on; then it goes to the shared server.
// Never in it: the account, what is typed at sign-in, addresses of streams.
(function (root) {
    var KEEP = 200; // lines waiting while the line is down
    var AT_ONCE = 20;
    var TRAIL = 15; // the last keys and states, added to a problem

    // options: send(lines) -> Promise of { off }, now(), setTimeout
    function Log(options) {
        this.send = options.send;
        this.now = options.now || function () { return Date.now(); };
        this.later = options.setTimeout || function (f, ms) { return setTimeout(f, ms); };
        this.lines = [];
        this.trail = [];
        this.recent = {}; // text: { at, more }
        this.lost = 0;
        this.off = false; // no computer at home
        this.none = false; // the same, for the settings
        this.quiet = false; // the viewer does not want it
        this.fine = false; // the last lines arrived
        this.busy = false;
    }

    function clean(text) {
        return String(text).replace(/\w+:\/\/\S+/g, '(address)').replace(/\S+@\S+/g, '(mail)').replace(/[\w-]{24,}/g, function (w) {
            return /^[A-Z_]+$/.test(w) ? w : '(key)'; // PLAYER_ERROR_CONNECTION_FAILED is no secret
        }).replace(/\s+/g, ' ').slice(0, 280);
    }

    function clock(ms) {
        var d = new Date(ms);
        return [d.getHours(), d.getMinutes(), d.getSeconds()].map(function (n) { return ('0' + n).slice(-2); }).join(':');
    }

    // The same line again within a minute is only counted; a failed call is the same however long it took.
    Log.prototype.write = function (text) {
        if (this.off || this.quiet) return;
        var now = this.now();
        text = clean(text);
        var same = /^api /.test(text) ? text.replace(/\d+ ms$/, '') : text;
        var was = this.recent[same];
        if (was && now - was.at < 60000) {
            was.more++;
            return;
        }
        if (Object.keys(this.recent).length > 100) this.recent = {};
        this.recent[same] = { at: now, more: 0 };
        this.lines.push(clock(now) + ' ' + text + (was && was.more ? ' (+' + was.more + ' before)' : ''));
        if (this.lines.length > KEEP) {
            this.lines.shift();
            this.lost++;
        }
        this.soon(2000);
    };

    Log.prototype.soon = function (ms) {
        var self = this;
        if (this.busy) return;
        this.busy = true;
        this.later(function () { self.flush(); }, ms);
    };

    Log.prototype.flush = function () {
        var self = this;
        var part = this.lines.splice(0, AT_ONCE);
        var lost = this.lost;
        this.lost = 0;
        this.send(lost ? ['(' + lost + ' older lines lost)'].concat(part) : part).then(function (r) {
            self.busy = false;
            self.fine = true;
            if (r && r.off) {
                self.off = self.none = true;
                self.lines = [];
                self.trail = [];
            } else if (self.lines.length) self.soon(500);
        }, function () {
            self.busy = self.fine = false;
            self.lines = part.concat(self.lines);
            self.lost += lost + Math.max(0, self.lines.length - KEEP);
            self.lines = self.lines.slice(-KEEP);
            self.soon(30000);
        });
    };

    // There is somebody to send it to after all.
    Log.prototype.on = function () { this.off = this.none = false; };

    Log.prototype.step = function (what) {
        if (this.off) return;
        var last = this.trail[this.trail.length - 1];
        if (last && last.what === what) {
            last.times++;
            last.at = this.now();
            return;
        }
        this.trail.push({ what: what, at: this.now(), times: 1 });
        if (this.trail.length > TRAIL) this.trail.shift();
    };

    // "LEFT x12 3s" is a key pressed twelve times, last three seconds ago.
    Log.prototype.steps = function () {
        var now = this.now();
        return this.trail.map(function (s) { return s.what + (s.times > 1 ? ' x' + s.times : '') + ' ' + Math.round((now - s.at) / 1000) + 's'; }).join(', ');
    };

    root.Log = Log;
    if (typeof module !== 'undefined') module.exports = Log;
})(typeof window === 'undefined' ? {} : window);
