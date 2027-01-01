'use strict';
// Keeps one channel playing, live or from the archive. Whatever goes wrong, it opens the stream again by itself
// until it plays or the viewer picks something else.
(function (root) {
    var START_LIMIT = 15000; // no picture this long after opening
    var STALL_LIMIT = 8000; // picture stands this long
    var PATIENCE = 22000; // the same while the player says it is gathering data; it gives up itself after 20 seconds
    var STABLE = 20000; // played this long: the next problem starts from the short waits
    var WAITS = [300, 1000, 2000, 4000, 6000, 10000];
    var EXTEND_BY = 900000;
    var LIVE_LAG = 20000; // the live picture is about this much behind the clock

    // options: api(name, body) -> Promise, player, onState(state), now(), setTimeout, clearTimeout,
    // places: { get(key), set(key, ms) }, where the viewer left the programmes,
    // programmeEnd(channel, start): by the guide, or nothing when it is not known
    // crossAt(channel, archive): when to go over to the next recording; both have the quarter of an hour after a programme
    function Keeper(options) {
        this.api = options.api;
        this.player = options.player;
        this.onState = options.onState;
        this.places = options.places || { get: function () {}, set: function () {} };
        this.programmeEnd = options.programmeEnd || function () { return 0; };
        this.crossAt = options.crossAt || function () { return 0; };
        this.now = options.now || function () { return Date.now(); };
        this.later = options.setTimeout || function (f, ms) { return setTimeout(f, ms); };
        this.cancel = options.clearTimeout || function (t) { clearTimeout(t); };
        this.run = 0; // calls of an older run are ignored
        this.channel = null;
        this.session = null;
        this.timers = {};
        var self = this;
        this.player.onProgress = function () { self.progress(); };
        this.player.onProblem = function (why) { self.problem(why); };
        this.player.onEnded = function () { self.ended(); };
        this.player.onBuffering = function () { self.gather(); };
        this.note = options.note || function () {}; // (text, problem), for finding out what went wrong
        this.player.onNote = this.note;
        this.waits = []; // when the picture had to wait for data
        this.any = false; // the player may always choose a poorer picture
        this.partsUntil = 0; // the TV could not play a recording whose end is still to come
        this.proven = false; // it could already
        this.anyUntil = 0; // until then the player may take a poorer picture
    }

    Keeper.prototype.timer = function (name, f, ms) {
        this.cancel(this.timers[name]);
        this.timers[name] = this.later(f, ms);
    };

    Keeper.prototype.stopTimers = function () {
        for (var name in this.timers) this.cancel(this.timers[name]);
        this.timers = {};
    };

    Keeper.prototype.state = function (name, extra) {
        this.current = name;
        this.onState({ name: name, channel: this.channel, attempt: this.attempt, reason: extra || null });
    };

    // Where the viewer left the programme; nothing worth keeping at its very beginning and end.
    Keeper.prototype.place = function () {
        var a = this.archive;
        var place = a && this.at ? this.at - a.start : -1;
        if (!a) return -1;
        // The recording goes on into the next programme; what counts is the end of this one.
        var stop = this.programmeEnd(this.channel, a.start) || a.stop;
        return place < 60000 || stop - this.at < 180000 ? 0 : place;
    };

    // Kept on the TV as well: the platform forgets it when the next channel is quicker, or when the TV is switched off.
    Keeper.prototype.remember = function () {
        var place = this.place();
        if (place >= 0) this.places.set(this.channel.id + '-' + this.archive.start, place);
        this.kept = this.now();
        return place;
    };

    // at: a time in the past to play from, or nothing for live. back: go on where the viewer left this programme.
    Keeper.prototype.play = function (channel, at, furthest, back) {
        this.leave();
        this.back = !!back;
        this.from = null;
        this.channel = channel;
        this.at = at || null;
        this.furthest = furthest || at || 0;
        this.begun = null;
        this.attempt = 0;
        this.state('opening');
        this.open();
    };

    Keeper.prototype.stop = function () {
        this.leave();
        this.channel = null;
        this.state('stopped');
    };

    // Ends the current stream and tells the platform, so that it does not count as another viewer.
    // still: the picture stays standing on the screen.
    Keeper.prototype.leave = function (still) {
        this.run++;
        this.stopTimers();
        var place = this.remember();
        this.paused = false;
        this.archive = null;
        this.next = null;
        this.over = null;
        this.gathering = null;
        if (!still) this.player.close();
        if (this.session) {
            this.api('expire', { id: this.session.id, place: place }).catch(function () {});
            this.session = null;
        }
    };

    Keeper.prototype.open = function () {
        var self = this;
        var run = this.run;
        this.playing = false;
        this.waiting = { what: 'picture', from: this.now() };
        // Covers a request that never comes back as well.
        this.timer('watch', function () { self.problem('start'); }, START_LIMIT);
        // One second in: a programme starts where the one before it ends.
        // Every fourth try takes the server's own list, in case ours is what does not open.
        var ask = { channel: this.channel.id, all: this.any || this.now() < this.anyUntil, plain: this.attempt % 4 === 3 };
        if (this.at) ask.at = this.at + 1000;
        if (this.at && this.now() >= this.partsUntil) ask.whole = true;
        this.api(this.at ? 'archive' : 'session', ask).then(function (s) {
            if (run !== self.run) {
                self.api('expire', { id: s.id }).catch(function () {});
                return;
            }
            self.session = s;
            self.keepSession(s.end - s.now);
            self.timer('watch', function () { self.problem('start'); }, START_LIMIT);
            if (self.at) self.archive = s;
            if (self.at && self.back) {
                var place = self.places.get(self.channel.id + '-' + s.start);
                if (typeof place !== 'number') place = s.place;
                if (place) self.from = self.at = self.furthest = s.start + place;
            }
            self.back = false;
            self.player.open(s.url, self.at ? Math.max(0, self.at - s.start) : null);
        }).catch(function (e) {
            if (run === self.run) self.problem(e.code || 'error');
        });
    };

    Keeper.prototype.keepSession = function (left) {
        var self = this;
        var run = this.run;
        this.timer('extend', function () {
            self.api('extend', { id: self.session.id, ms: EXTEND_BY }).then(function (r) {
                if (run === self.run) self.keepSession(Math.max(120000, (r.end || 0) - self.now()));
            }, function () {
                // The picture may well go on; if it does not, the stream is opened again.
                if (run === self.run) self.keepSession(100000);
            });
        }, Math.max(10000, left - 90000));
    };

    Keeper.prototype.progress = function () {
        if (!this.channel || this.paused || !this.session || this.over) return;
        var self = this;
        if (!this.playing) {
            this.playing = true;
            this.since = this.now();
            this.begun = this.begun || this.since; // of this programme, not of a stream opened again
            this.state('playing', this.waiting.next ? 'next' : null);
            this.note(this.waiting.what + ' in ' + (this.now() - this.waiting.from) + ' ms' + (this.attempt ? ', try ' + this.attempt : ''));
        }
        if (this.gathering) {
            this.note('gathered ' + (this.now() - this.gathering) + ' ms');
            this.gathering = null;
            this.state('playing', 'on');
        }
        if (this.archive) {
            this.at = this.archive.start + this.player.position();
            this.furthest = Math.max(this.furthest, this.at);
            if (this.archive.whole && this.at > this.archive.now + 60000) this.proven = true;
            if (!(this.now() - this.kept < 5000)) this.remember();
        }
        if (this.attempt && this.now() - this.since > STABLE) this.attempt = 0;
        this.lookAhead();
        this.timer('watch', function () { self.problem('stall'); }, STALL_LIMIT);
    };

    // The recording ends in the middle of the next programme. Opening the next one takes a few seconds, so it is asked for
    // while this one still plays, and taken over at a moment when it matters least. When that fails, ended() does it.
    Keeper.prototype.lookAhead = function () {
        var self = this;
        var run = this.run;
        var a = this.archive;
        if (!a || this.next || this.gathering || a.stop > this.now() || this.now() - this.since < 5000) return;
        var when = this.crossAt(this.channel, a);
        if (!when || this.at < when || this.at > a.stop - 3000) return;
        var next = this.next = {};
        this.api('archive', { channel: this.channel.id, at: this.at + 1000, all: this.any || this.now() < this.anyUntil, aside: true }).then(function (s) {
            var fits = run === self.run && self.next === next && s.start > a.start && self.at >= s.start && self.at < s.stop - 60000;
            if (fits && self.playing && !self.paused && !self.gathering) return self.cross(s);
            self.api('expire', { id: s.id }).catch(function () {});
            // Paused or moved elsewhere meanwhile: another time.
            if (self.next === next && s.start > a.start) self.next = null;
        }).catch(function () {});
    };

    Keeper.prototype.cross = function (s) {
        var self = this;
        var old = this.session;
        var place = this.remember();
        this.run++;
        this.stopTimers();
        this.playing = false;
        this.begun = null;
        this.attempt = 0;
        this.next = null;
        this.furthest = this.at;
        this.waiting = { what: 'next recording', from: this.now(), next: true };
        this.player.close();
        this.api('expire', { id: old.id, place: place }).catch(function () {});
        this.session = this.archive = s;
        this.state('crossing');
        this.keepSession(s.end - s.now);
        this.timer('watch', function () { self.problem('start'); }, START_LIMIT);
        this.player.open(s.url, this.at - s.start);
    };

    // The player ran out of data and is gathering more. Opening the stream again would only start that over.
    Keeper.prototype.gather = function () {
        var self = this;
        var playing = this.playing && !this.paused;
        this.weak();
        if (!playing || !this.playing || this.gathering || !this.player.patient) return; // weak() may have opened it anew
        this.gathering = this.now();
        this.state('gathering');
        this.timer('watch', function () { self.problem('stall'); }, PATIENCE);
    };

    // The best picture needs about 7 Mbit/s. When the line cannot keep up, the player may choose for ten minutes.
    Keeper.prototype.weak = function () {
        var now = this.now();
        if (!this.playing || this.paused || now - this.since < 5000 || now < this.anyUntil) return;
        this.waits = this.waits.filter(function (t) { return now - t < 60000; });
        this.waits.push(now);
        if (this.waits.length < 3) return;
        this.waits = [];
        this.anyUntil = now + 600000;
        this.problem('slow');
    };

    Keeper.prototype.problem = function (why) {
        if (why === 'stall') this.weak();
        if (this.channel && this.paused && !this.session) this.note('standing picture: ' + why);
        if (!this.channel || this.paused || this.timers.retry) return;
        var self = this;
        this.note(why + (this.playing ? ' after ' + Math.round((this.now() - this.since) / 1000) + ' s of picture' : ' without a picture') + (this.gathering ? ', gathering' : '') + ', try ' + (this.attempt + 1), true);
        if (why === 'BADLOGIN' || why === 'SIGNEDOUT') {
            this.leave();
            this.state('signin', why);
            return;
        }
        // Past what there was at opening: that way does not work here. The copy that ends always did.
        if (this.archive && this.archive.whole && this.at > this.archive.now - 90000) {
            // It worked here before: a fault of the line, not of the TV. Twice in a row it may be this programme.
            var often = this.now() - this.failedAt < 180000;
            this.failedAt = this.now();
            if (!this.proven || often) {
                this.partsUntil = this.proven ? this.now() + 600000 : Infinity;
                this.note('recordings on air in parts from now on');
            }
            this.api('why', {}).then(function (r) { if (r && r.text) self.note(r.text); }).catch(function () {});
        }
        this.leave();
        if (why === 'NOARCHIVE') {
            this.state('noarchive');
            return;
        }
        var wait = WAITS[Math.min(this.attempt, WAITS.length - 1)];
        // A channel outside the subscription will hardly appear within seconds.
        if (why === 'CHANNEL' && this.attempt > 2) wait = 30000;
        this.attempt++;
        this.state('retrying', why);
        this.timer('retry', function () {
            delete self.timers.retry;
            self.open();
        }, wait);
    };

    // The connection is back or the viewer pressed OK: do not wait for the timer.
    Keeper.prototype.retryNow = function () {
        if (!this.timers.retry) return;
        this.cancel(this.timers.retry);
        delete this.timers.retry;
        this.open();
    };

    // The time in the programme that is on screen.
    Keeper.prototype.time = function () {
        return this.at || (this.paused ? this.pausedAt : this.now() - LIVE_LAG);
    };

    // Opens the same programme anew. The time allowed for skipping does not start over.
    Keeper.prototype.goOn = function (at) {
        var begun = this.begun;
        this.play(this.channel, at, this.furthest);
        this.begun = begun;
    };

    Keeper.prototype.ended = function () {
        if (this.over) return; // the old picture, still there while the next recording is asked for
        if (this.paused && !this.session) return this.problem('ended');
        if (!this.archive) return this.problem('ended');
        // The list of a programme still on air ends where it was at opening. This close behind the broadcast
        // it would have to be opened again every half a minute: better to go on live.
        if (this.at > this.now() - 60000) return this.play(this.channel);
        // A finished one that ends twice
        // at the same place has nothing more to show.
        var again = this.archive.stop < this.now() && Math.abs(this.at - this.endedAt) < 5000;
        this.endedAt = this.at;
        if (this.archive.stop - this.at > 30000 && !again) {
            return this.now() - this.since > 10000 ? this.goOn(this.at) : this.problem('ended');
        }
        var channel = this.channel;
        var stop = this.archive.stop;
        this.leave();
        this.channel = channel;
        this.state('ended', stop);
    };

    // Where a jump may lead: { at, limit }, limit being 'start', 'forward', 'live' or null.
    // pastBreak: to the end of a commercial break, which the provider's own TV app allows everywhere.
    Keeper.prototype.reach = function (at, pastBreak) {
        var now = this.now();
        var from = this.time();
        var a = this.archive;
        if (at >= now - LIVE_LAG - 5000) return { at: now, limit: 'live' };
        if (!a) return { at: Math.max(at, now - this.channel.days * 86400000), limit: null };
        if (at < a.start) return { at: a.start, limit: 'start' };
        if (at > from && !pastBreak && !a.skip && this.begun && now - this.begun > a.grace * 1000) {
            var most = Math.max(from, this.furthest, a.free ? now - a.free * 3600000 : 0);
            if (at > most) return { at: most, limit: 'forward' };
        }
        return { at: Math.min(at, a.stop - 5000), limit: null };
    };

    Keeper.prototype.seek = function (at, pastBreak) {
        if (!this.channel) return;
        if (this.at && !this.archive) {
            if (this.paused) return this.resume();
            // Still opening, and what may be skipped is not known yet: only to what the viewer has seen already.
            if (at <= Math.max(this.at, this.furthest)) {
                this.at = at;
                this.back = false;
            }
            return;
        }
        var to = this.reach(at, pastBreak);
        if (to.limit === 'live') {
            if (this.archive || this.at || this.paused) this.play(this.channel);
            return;
        }
        // From live into the archive: everything up to now counts as seen.
        if (!this.archive) return this.play(this.channel, to.at, Math.max(this.furthest, this.time()));
        // Released during a long pause, still opening, or further than the list of a programme on air reached at opening.
        var beyond = !this.archive.whole && this.archive.stop > this.archive.now && to.at > this.archive.now - LIVE_LAG;
        if (!this.session || !this.playing && !this.paused || beyond) return this.goOn(to.at);
        var self = this;
        this.at = to.at;
        this.over = null;
        this.cancel(this.timers.release);
        this.paused = false;
        this.playing = false;
        this.waiting = { what: 'jump', from: this.now() };
        this.timer('watch', function () { self.problem('start'); }, this.player.patient ? PATIENCE : START_LIMIT);
        var when = this.archive.stop <= this.now() && this.crossAt(this.channel, this.archive);
        if (when && to.at >= when) this.seekOver(to.at);
        else this.player.seek(to.at - this.archive.start);
    };

    // Past the moment for the next recording: a jump in this one would be followed by another wait a few seconds later.
    Keeper.prototype.seekOver = function (at) {
        var self = this;
        var run = this.run;
        var over = this.over = {};
        // none: there is no next one, so do not look for it again a moment later.
        function here(none) {
            self.over = null;
            if (none) self.next = {};
            self.player.seek(at - self.archive.start);
        }
        this.api('archive', { channel: this.channel.id, at: at + 1000, all: this.any || this.now() < this.anyUntil, aside: true }).then(function (s) {
            var ours = run === self.run && self.over === over;
            if (ours && s.start > self.archive.start && at >= s.start && at < s.stop - 60000) {
                self.over = null;
                self.cross(s);
                self.waiting.what = 'jump into the next recording';
                return;
            }
            self.api('expire', { id: s.id }).catch(function () {});
            if (ours) here(s.start <= self.archive.start);
        }, function () {
            if (run === self.run && self.over === over) here(true);
        });
    };

    Keeper.prototype.pause = function () {
        if (!this.playing || this.paused) return;
        var self = this;
        this.pausedAt = this.time();
        this.pausedOn = this.now();
        this.paused = true;
        this.cancel(this.timers.watch);
        this.player.pause();
        // The platform allows a pause of a few minutes; after that the stream is opened anew.
        this.timer('release', function () {
            var archive = self.archive;
            self.leave(true);
            self.archive = archive;
            self.paused = true;
            self.note('long pause, stream given back');
        }, (this.archive && this.archive.pause || 300) * 1000 - 10000);
        this.state('paused');
    };

    Keeper.prototype.resume = function () {
        if (!this.paused) return;
        var self = this;
        var live = !this.at;
        if (!this.session || live && this.now() - this.pausedOn > 20000) {
            // Go on where it stopped, from the archive if the channel has one.
            return live && !this.channel.days ? this.play(this.channel) : live ? this.play(this.channel, this.pausedAt) : this.goOn(this.pausedAt);
        }
        this.cancel(this.timers.release);
        this.paused = false;
        this.playing = false;
        this.waiting = { what: 'resumed', from: this.now() };
        this.state('opening');
        this.timer('watch', function () { self.problem('start'); }, this.player.patient ? PATIENCE : START_LIMIT);
        this.player.resume();
    };

    root.Keeper = Keeper;
    if (typeof module !== 'undefined') module.exports = Keeper;
})(typeof window === 'undefined' ? {} : window);
