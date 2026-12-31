'use strict';
(function () {
    // The TV's own player.
    function TvPlayer() {
        this.active = false;
    }
    // from: where to start, in ms; nothing for a live stream.
    TvPlayer.prototype.open = function (url, from) {
        var self = this;
        var av = webapis.avplay;
        this.close();
        this.run = (this.run || 0) + 1;
        this.seeking = false;
        this.next = null;
        var run = this.run;
        function problem(why) {
            if (run === self.run && self.active) self.onProblem(String(why && (why.name || why)));
        }
        try {
            av.open(url);
            this.active = true;
            av.setListener({
                oncurrentplaytime: function (ms) {
                    if (run !== self.run || ms === self.last || self.seeking) return;
                    self.last = ms;
                    self.onProgress();
                },
                onbufferingstart: function () { if (run === self.run && !self.seeking) self.onBuffering(); },
                onstreamcompleted: function () { if (run === self.run && self.active) self.onEnded(); },
                onerror: function (e) { problem(e); }
            });
            // By default it goes on only with ten more seconds in store, and a live stream brings just a second each second.
            try {
                av.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', 5);
            } catch (e) { // then the default
                this.onNote('setBufferingParam ' + e.name);
            }
            this.rect();
            av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
            av.prepareAsync(function () {
                if (run !== self.run) return;
                function play() {
                    if (run !== self.run) return;
                    try {
                        av.play();
                    } catch (e) {
                        problem(e);
                    }
                }
                if (typeof from === 'number') av.seekTo(from, play, function (e) {
                    if (run === self.run) self.onNote('start at a place: ' + (e && e.name || e));
                    play();
                });
                else play();
            }, problem);
        } catch (e) {
            // Reported later: the caller is still inside open().
            setTimeout(problem, 0, e);
        }
    };
    // It gathers the picture again by itself; for how long, see PATIENCE in keeper.js.
    TvPlayer.prototype.patient = true;
    TvPlayer.prototype.close = function () {
        this.active = false;
        this.last = null;
        this.run = (this.run || 0) + 1;
        try {
            if (webapis.avplay.getState() !== 'NONE') {
                webapis.avplay.stop();
                webapis.avplay.close();
            }
        } catch (e) {
            try {
                webapis.avplay.close();
            } catch (e2) { /* nothing was open */ }
        }
    };
    // In the window of the menu, or over the whole screen. The same place as #window in app.css.
    var WINDOW = [1230, 60, 624, 351];
    TvPlayer.prototype.small = function (on) {
        this.inWindow = on;
        if (this.active) this.rect();
    };
    TvPlayer.prototype.rect = function () {
        var r = this.inWindow ? WINDOW : [0, 0, 1920, 1080];
        try {
            webapis.avplay.setDisplayRect(r[0], r[1], r[2], r[3]);
        } catch (e) {
            this.onNote('setDisplayRect ' + e.name); // the picture stays as it was
        }
    };
    TvPlayer.prototype.position = function () { return this.last || 0; };
    // One jump at a time: the player refuses a second one before the first is done.
    TvPlayer.prototype.seek = function (ms) {
        var self = this;
        var run = this.run;
        if (this.seeking) {
            this.next = ms;
            return;
        }
        function done() {
            if (run !== self.run) return;
            self.seeking = false;
            var next = self.next;
            self.next = null;
            if (next !== null) return self.seek(next);
            try {
                if (webapis.avplay.getState() !== 'PLAYING') webapis.avplay.play();
            } catch (e) {
                self.onProblem(e.name);
            }
        }
        this.last = ms;
        this.seeking = true;
        try {
            webapis.avplay.seekTo(ms, done, function (e) {
                if (run === self.run) self.onNote('jump: ' + (e && e.name || e), true);
                done();
            });
        } catch (e) {
            this.seeking = false;
            this.onProblem(e.name);
        }
    };
    // Height of the picture that is really playing.
    TvPlayer.prototype.height = function () {
        if (!this.active) return 0;
        try {
            var info = webapis.avplay.getCurrentStreamInfo();
            for (var i = 0; i < info.length; i++) {
                if (info[i].type !== 'VIDEO') continue;
                var x = JSON.parse(info[i].extra_info);
                return Number(x.Height || x.height) || 0; // by the documentation, and by a TV from 2019
            }
        } catch (e) { /* not known yet */ }
        return 0;
    };
    // For the log: what the TV says about the picture, as it is.
    TvPlayer.prototype.about = function () {
        try {
            return JSON.stringify(webapis.avplay.getCurrentStreamInfo().filter(function (i) { return i.type === 'VIDEO'; })).slice(0, 250);
        } catch (e) {
            return e.name;
        }
    };
    TvPlayer.prototype.pause = function () {
        try {
            webapis.avplay.pause();
        } catch (e) { // it has just stopped by itself; going on opens it again
            this.onNote('pause ' + e.name, true);
        }
    };
    TvPlayer.prototype.resume = function () {
        try {
            webapis.avplay.play();
        } catch (e) {
            this.onProblem(e.name);
        }
    };

    // For trying the app on a computer.
    function PagePlayer(video) {
        var self = this;
        this.video = video;
        video.crossOrigin = 'anonymous'; // list and pictures come from different servers
        video.addEventListener('timeupdate', function () {
            if (video.currentTime !== self.last && !video.paused && !video.seeking) {
                self.last = video.currentTime;
                self.onProgress();
            }
        });
        video.addEventListener('error', function () {
            if (video.getAttribute('src')) self.onProblem('media ' + (video.error && video.error.code));
        });
        video.addEventListener('ended', function () { self.onEnded(); });
        video.addEventListener('loadedmetadata', function () {
            if (self.from !== null) video.currentTime = self.from / 1000;
        });
        // The browser sometimes forgets the place while it loads.
        video.addEventListener('playing', function () {
            if (self.from !== null && self.from - video.currentTime * 1000 > 5000) video.currentTime = self.from / 1000;
            self.from = null;
        });
    }
    PagePlayer.prototype.open = function (url, from) {
        var self = this;
        this.from = from === undefined ? null : from;
        this.last = 0;
        this.video.src = url;
        this.video.play().catch(function (e) {
            if (e.name === 'NotAllowedError') {
                self.video.muted = true;
                self.video.play().catch(function () {});
            }
        });
    };
    PagePlayer.prototype.close = function () {
        this.video.removeAttribute('src');
        this.video.load();
    };
    PagePlayer.prototype.small = function (on) { this.video.classList.toggle('small', on); };
    PagePlayer.prototype.position = function () { return this.video.currentTime * 1000; };
    PagePlayer.prototype.height = function () { return this.video.videoHeight; };
    PagePlayer.prototype.seek = function (ms) {
        this.video.currentTime = ms / 1000;
        this.video.play().catch(function () {});
    };
    PagePlayer.prototype.pause = function () { this.video.pause(); };
    PagePlayer.prototype.resume = function () { this.video.play().catch(function () {}); };

    window.createPlayer = function () {
        if (window.webapis && webapis.avplay) return new TvPlayer();
        document.getElementById('tv').style.display = 'none';
        document.getElementById('video').style.display = 'block';
        return new PagePlayer(document.getElementById('video'));
    };
})();
