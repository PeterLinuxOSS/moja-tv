'use strict';
(function () {
    function $(id) { return document.getElementById(id); }
    function show(id, on) { $(id).classList.toggle('hidden', !on); }
    function shown(id) { return !$(id).classList.contains('hidden'); }
    function load(key, other) {
        try {
            var v = JSON.parse(localStorage.getItem(key));
            return v === null ? other : v;
        } catch (e) {
            return other;
        }
    }
    function save(key, v) { localStorage.setItem(key, JSON.stringify(v)); }
    function hm(ms) {
        var d = new Date(ms);
        return d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2);
    }

    var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 10009, ESC: 27, UP_CH: 427, DOWN_CH: 428, PGUP: 33, PGDN: 34, RED: 403, GREEN: 404, YELLOW: 405, REWIND: 412, FORWARD: 417, INFO: 457, PLAYPAUSE: 10252, PLAY: 415, PAUSE: 19, STOP: 413, F2: 113, F3: 114, F4: 115 };
    var KEY_NAMES = {};
    Object.keys(KEY).forEach(function (name) { KEY_NAMES[KEY[name]] = name; });
    var ROW = 120;

    var channels = [];
    var byId = {};
    var groups = [];
    var group = 0;
    var picked = 0;
    var playing = null;
    var favourites = load('favourites', []);
    var programs = {}; // by EPG id
    var asked = {};
    var barTimer, digitTimer, digits = '';
    var visibleRows = {};
    var column = 'channels'; // of the list: groups, channels or programmes
    var DAY = 86400000;
    var DAYS = ['Nedeľa', 'Pondelok', 'Utorok', 'Streda', 'Štvrtok', 'Piatok', 'Sobota'];
    var past = null; // the programmes column: { channel, list, from, to, picked }
    var days = {}; // programmes by EPG id and day

    var player = createPlayer();
    // The last hundred programmes: [[key, milliseconds from the start], ...], the newest at the end.
    var places = {
        get: function (key) {
            var hit = load('places', []).filter(function (p) { return p[0] === key; })[0];
            return hit && hit[1];
        },
        set: function (key, ms) {
            var list = load('places', []).filter(function (p) { return p[0] !== key; });
            list.push([key, Math.round(ms)]);
            save('places', list.slice(-100));
        }
    };
    var log = new Log({ send: function (lines) { return api('note', { lines: lines }); } });
    var keeper = new Keeper({ api: guarded, player: player, onState: onState, places: places, programmeEnd: programmeEnd, note: note });

    // problem: with the last keys and states, for finding out how it came to it.
    function note(text, problem) {
        log.write((playing ? playing.name : '-') + (keeper.at ? ' archive ' + hm(keeper.at) : ' live') + ' ' + player.height() + 'p: ' + text);
        if (problem) log.write('before it: ' + log.steps());
    }
    window.addEventListener('error', function (e) {
        if (!e.message) return; // a picture that did not load
        log.write('SCRIPT ' + e.message + ' in ' + String(e.filename || '').split('/').pop() + ':' + e.lineno + ':' + e.colno);
        log.write('before it: ' + log.steps());
    });
    window.addEventListener('unhandledrejection', function (e) {
        var r = e.reason;
        log.write('PROMISE ' + (r && (r.code || r.name)) + ' ' + (r && r.message || r) + ' ' + (/[\w-]+\.js:\d+:\d+/.exec(r && r.stack || '') || [''])[0]);
    });
    onApiFail = function (name, e, ms) {
        // OLD: the viewer picked another channel meanwhile. What the platform says about an account is nobody's business.
        if (e.code !== 'OLD') log.write('api ' + name + ' ' + e.code + (name === 'login' || e.message === e.code ? '' : ' ' + e.message) + ' after ' + ms + ' ms');
    };
    // A long evening: is it still well, and does the memory grow?
    setInterval(function () {
        var m = window.performance && performance.memory;
        if (keeper.playing) note('fine for ' + Math.round((Date.now() - keeper.since) / 60000) + ' min' + (m ? ', memory ' + Math.round(m.usedJSHeapSize / 1e6) + ' MB' : ''));
    }, 1800000);

    // Every call of the keeper. A service that restarted has lost the account, so sign in again.
    function guarded(name, body) {
        return api(name, body).catch(function (e) {
            if (e.code === 'SERVICE') {
                log.write('starting the service again');
                return startService().then(signInAgain).then(function () { return api(name, body); });
            }
            if (e.code !== 'AUTH') throw e;
            return signInAgain().then(function () { return api(name, body); });
        });
    }

    function serial() {
        var id = load('serial', null);
        if (!id) {
            id = 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function () { return (crypto.getRandomValues(new Uint8Array(1))[0] & 15).toString(16); });
            save('serial', id);
        }
        return id;
    }

    var account = load('account', null);
    function signInAgain() {
        if (account) return api('login', account);
        var e = new Error('no account');
        e.code = 'SIGNEDOUT';
        return Promise.reject(e);
    }

    // ---- messages

    var WHY = {
        NET: 'Nejde internet alebo server neodpovedá.',
        SERVICE: 'Reštartujem službu appky.',
        SERVER: 'Server televízie hlási chybu.',
        CHANNEL: 'Kanál teraz nie je dostupný.',
        AUTH: 'Prihlasujem znova.',
        stall: 'Obraz sa zastavil.',
        start: 'Obraz neprišiel včas.'
    };

    function notice(title, text) {
        show('notice', !!title);
        $('notice-title').textContent = title || '';
        $('notice-text').textContent = text || '';
    }

    // The TV may dim a standing picture, just not a running channel.
    function screenSaver(on) {
        try {
            var states = webapis.appcommon.AppCommonScreenSaverState;
            webapis.appcommon.setScreenSaver(on ? states.SCREEN_SAVER_ON : states.SCREEN_SAVER_OFF);
        } catch (e) { /* not on a TV */ }
    }

    var toastTimer;
    function toast(text) {
        $('toast').textContent = text;
        show('toast', true);
        clearTimeout(toastTimer);
        toastTimer = setTimeout(show, 4000, 'toast', false);
    }

    var told; // the session whose limit was shown
    var openingTimer;
    function onState(s) {
        log.step(s.name + (s.reason && typeof s.reason === 'string' ? ' ' + s.reason : ''));
        screenSaver(s.name === 'paused' || s.name === 'stopped' || s.name === 'signin');
        clearTimeout(openingTimer);
        show('paused', s.name === 'paused');
        if (s.name === 'paused') showBar();
        if (s.name === 'playing' && s.reason === 'on') notice();
        else if (s.name === 'playing') {
            notice();
            if (!shown('menu')) showBar();
            needBreaks();
            var a = keeper.archive;
            if (a && keeper.from && a.id !== told) {
                toast('Pokračujem od ' + hm(keeper.from) + '. Od začiatku: ▼');
                keeper.from = null;
                told = a.id;
            } else if (a && !a.skip && a.grace && a.id !== told && Date.now() - keeper.begun < 2000) {
                told = a.id;
                toast('Prvých ' + a.grace + ' sekúnd môžeš pretáčať aj dopredu, potom už iba dozadu.');
            }
        } else if (s.name === 'gathering') {
            openingTimer = setTimeout(notice, 1500, 'Načítavam…', s.channel.name);
        } else if (s.name === 'opening') {
            openingTimer = setTimeout(notice, 1200, 'Načítavam…', s.channel.name);
        } else if (s.name === 'retrying') {
            notice('Obnovujem obraz…', (WHY[s.reason] || 'Stream vypadol.') + (s.attempt > 1 ? ' Pokus ' + s.attempt + '.' : ''));
        } else if (s.name === 'noarchive') {
            notice();
            toast('Tento program nie je v archíve.');
            openMenu(true);
        } else if (s.name === 'ended') {
            var open = shown('menu');
            watch(playing, s.reason); // on to the next programme, as on air
            if (open) {
                show('bar', false);
                show('menu', true);
            }
        } else if (s.name === 'signin') {
            signIn('Prihlásenie už neplatí. Prihlás sa znova.');
        } else {
            notice();
        }
    }

    // ---- sign-in

    function signIn(error) {
        keeper.stop();
        notice();
        show('menu', false);
        show('bar', false);
        show('signin', true);
        $('signin-error').textContent = error || '';
        $('user').value = account ? account.username : '';
        $('pass').value = '';
        // On a computer the app is only being tried, so do not offer to store the password there.
        $('keep').classList.toggle('yes', !!window.tizen);
        $('user').focus();
    }

    $('signin').addEventListener('submit', function (ev) {
        ev.preventDefault();
        var a = { username: $('user').value.trim(), password: $('pass').value, serial: serial() };
        if (!a.username || !a.password || $('go').disabled) return;
        $('go').disabled = true;
        $('go').textContent = 'Prihlasujem…';
        $('signin-error').textContent = '';
        api('login', a).then(function () {
            account = a;
            if ($('keep').classList.contains('yes')) save('account', a);
            else localStorage.removeItem('account');
            $('pass').value = '';
            show('signin', false);
            return begin();
        }).catch(function (e) {
            $('signin-error').textContent = e.code === 'BADLOGIN' ? 'Nesprávny e-mail alebo heslo.'
                : e.code === 'NET' ? 'Nejde internet alebo server neodpovedá. Skús to znova.'
                    : 'Prihlásenie sa nepodarilo: ' + e.message;
        }).then(function () {
            $('go').disabled = false;
            $('go').textContent = 'Prihlásiť';
        });
    });
    $('keep').addEventListener('click', function () { $('keep').classList.toggle('yes'); });

    function signOut() {
        keeper.stop();
        api('logout').catch(function () {});
        localStorage.removeItem('account');
        account = null;
        playing = null;
        signIn();
    }

    // ---- channels

    function setGroups(categories) {
        groups = [{ name: 'Všetko', list: channels }, { name: 'Obľúbené', favourites: true, list: [] }];
        categories.forEach(function (c) {
            var list = channels.filter(function (ch) { return ch.categories.indexOf(c.id) >= 0; });
            if (list.length) groups.push({ name: c.name, list: list });
        });
        updateFavourites();
    }

    function updateFavourites() {
        groups[1].list = channels.filter(function (c) { return favourites.indexOf(c.id) >= 0; });
    }

    function begin() {
        notice('Načítavam kanály…');
        return guarded('channels').then(function (r) {
            channels = r.channels.sort(function (a, b) { return a.number - b.number; });
            byId = {};
            channels.forEach(function (c) { byId[c.id] = c; });
            setGroups(r.categories);
            notice();
            watch(byId[load('last', 0)] || channels[0]);
        }).catch(function (e) {
            if (e.code === 'BADLOGIN' || e.code === 'SIGNEDOUT') return signIn(e.code === 'BADLOGIN' ? 'Nesprávny e-mail alebo heslo.' : '');
            notice('Kanály sa nepodarilo načítať', (WHY[e.code] || e.message) + ' Skúšam znova.');
            setTimeout(begin, 5000);
        });
    }

    // at: a time in the past, or nothing for live.
    // back: go on where the viewer left the programme.
    function watch(channel, at, back) {
        if (!channel) return;
        cancelSeek();
        buttons = null;
        playing = channel;
        save('last', channel.id);
        show('menu', false);
        showBar();
        keeper.play(channel, at, null, back);
    }

    function step(by) {
        var list = groups[group].list.indexOf(playing) >= 0 ? groups[group].list : channels;
        var i = list.indexOf(playing);
        watch(list[(i + by + list.length) % list.length]);
    }

    // ---- programme

    function dayStart(t) {
        var d = new Date(t);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    }

    function addDays(day, n) {
        var d = new Date(day);
        d.setDate(d.getDate() + n);
        return d.getTime();
    }

    function dayName(t) {
        var d = new Date(t);
        var name = dayStart(t) === dayStart(Date.now()) ? 'Dnes' : dayStart(t) === addDays(dayStart(Date.now()), -1) ? 'Včera' : DAYS[d.getDay()];
        return name + ' ' + d.getDate() + '. ' + (d.getMonth() + 1) + '.';
    }

    function loadDay(channel, day) {
        var key = channel.epg + ':' + day;
        if (days[key]) return Promise.resolve(days[key]);
        return api('day', { epg: channel.epg, from: day, to: addDays(day, 1) }).then(function (r) {
            // Today's programme may still change; older days will not.
            if (day < dayStart(Date.now())) days[key] = r.programs;
            return r.programs;
        });
    }

    function current(channel, at) {
        var now = at || Date.now();
        var list = programs[channel.epg] || [];
        if (at) {
            if (shownDay && shownDay.key === channel.epg + ':' + dayStart(at) && shownDay.list.length) list = shownDay.list;
            else needDay(channel, at);
        }
        for (var i = 0; i < list.length; i++) if (list[i].start <= now && list[i].stop > now) return { now: list[i], next: list[i + 1] };
        return {};
    }

    // The day of the archive that is playing, for the bar.
    var shownDay = null;

    // When the programme that began then ends, if the guide at hand says so.
    function programmeEnd(channel, start) {
        var day = shownDay && shownDay.key.indexOf(channel.epg + ':') === 0 ? shownDay.list : [];
        var p = day.concat(programs[channel.epg] || []).filter(function (x) { return Math.abs(x.start - start) < 60000; })[0];
        return p ? p.stop : 0;
    }

    function needDay(channel, at) {
        var key = channel.epg + ':' + dayStart(at);
        if (shownDay && shownDay.key === key) return;
        var mine = shownDay = { key: key, list: [] };
        // A programme over midnight belongs to the day before.
        Promise.all([loadDay(channel, addDays(dayStart(at), -1)), loadDay(channel, dayStart(at))]).then(function (r) {
            var last = r[0].length ? r[0][r[0].length - 1].start : 0;
            mine.list = r[0].concat(r[1].filter(function (p) { return p.start > last; }));
            if (shown('bar')) fillBar();
        }).catch(function () { if (shownDay === mine) shownDay = null; });
    }

    function percent(p, at) { return Math.max(0, Math.min(100, ((at || Date.now()) - p.start) / (p.stop - p.start) * 100)); }

    function needPrograms(list) {
        var now = Date.now();
        var ids = list.filter(function (c) {
            return c && c.epg && !current(c).now && !(asked[c.epg] > now - 60000);
        }).map(function (c) {
            asked[c.epg] = now;
            return c.epg;
        });
        if (!ids.length) return;
        api('programs', { ids: ids }).then(function (r) {
            for (var id in r) programs[id] = r[id];
            if (shown('menu')) draw();
            if (shown('bar')) fillBar();
        }).catch(function () {});
    }

    var QUALITY = { 2160: '4K', 1080: 'Full HD', 720: 'HD' };

    // ---- commercial breaks of a recording, found by the computer at home

    var AD_STATIONS = /mark[ií]za|doma|dajto|joj(?! ?cinema)/i;
    var breaks = {}; // channel-start of the recording: { session, list, state, asked }

    function needBreaks() {
        var a = keeper.archive;
        if (a) wantBreaks(a.start, a.id, a.stop > a.now);
    }

    // growing: still on air, so ask again now and then.
    function wantBreaks(start, session, growing) {
        if (!playing || !AD_STATIONS.test(playing.name)) return;
        var key = playing.id + '-' + start;
        var was = breaks[key];
        var old = was && was.state === 'done' && growing && Date.now() - was.asked > 300000;
        var again = was && was.state === 'failed' && (was.session !== session || Date.now() - was.asked > 60000);
        if (was && !old && !again) return;
        var keys = Object.keys(breaks);
        if (keys.length > 30) delete breaks[keys[0]];
        breaks[key] = { session: session, list: was ? was.list : [], state: old ? 'better' : 'searching', asked: Date.now() };
        askBreaks(breaks[key], playing, { channel: playing.id, start: start, epg: playing.epg, group: /joj/i.test(playing.name) ? 'joj' : 'markiza' });
    }

    // Every answer is better than the one before; the last one says there is no more.
    function askBreaks(mine, channel, what) {
        api('ads', what).then(function (r) {
            mine.list = r.ads;
            mine.state = !r.more ? 'done' : r.ads.length ? 'better' : 'searching';
            if (r.more && keeper.archive && playing === channel) askBreaks(mine, channel, what);
            else if (r.more) mine.state = 'failed'; // the viewer is elsewhere; goes on when they come back
        }, function () { mine.state = 'failed'; }).then(function () {
            if (playing === channel && shown('bar')) fillBar();
        });
    }

    // Recordings overlap, each goes on a quarter of an hour into the next programme: put together what is known.
    function breaksBetween(from, to) {
        var all = [];
        Object.keys(breaks).forEach(function (key) {
            if (playing && key.split('-')[0] === String(playing.id)) {
                breaks[key].list.forEach(function (b) { if (b[1] > from && b[0] < to) all.push([b[0], b[1]]); });
            }
        });
        all.sort(function (x, y) { return x[0] - y[0]; });
        return all.reduce(function (out, b) {
            var last = out[out.length - 1];
            if (last && b[0] <= last[1] + 5000) last[1] = Math.max(last[1], b[1]);
            else out.push(b);
            return out;
        }, []);
    }

    function fillBreaks(p, at) {
        var box = $('bar-ads');
        var a = keeper.archive;
        // The next programme has begun, but the recording of the one before still plays: its own breaks are needed as well.
        if (a && p && p.start > a.start && p.start < a.stop) wantBreaks(p.start, 'next', p.stop > Date.now() - 900000);
        var mine = a && p && (breaks[playing.id + '-' + p.start] || breaks[playing.id + '-' + a.start]);
        var list = a && p ? breaksBetween(p.start, p.stop) : [];
        while (box.children.length > list.length) box.removeChild(box.lastChild);
        while (box.children.length < list.length) box.appendChild(document.createElement('i'));
        var here = null;
        list.forEach(function (b, i) {
            var from = percent(p, Math.max(b[0], p.start));
            box.children[i].style.left = from + '%';
            box.children[i].style.width = percent(p, Math.min(b[1], p.stop)) - from + '%';
            if (at >= b[0] && at < b[1]) here = b;
        });
        $('bar-ad').className = here ? 'on' : '';
        $('bar-ad').textContent = here ? 'Reklama do ' + hm(here[1]) + (mine && mine.state === 'done' ? '' : ' (spresňujem)') : mine && mine.state === 'searching' ? 'Hľadám reklamy…' : '';
    }

    // ---- the button in the corner while a break is on

    var skipTo = null; // the end of the break, when it was on air already
    var breakSeen = null, breakSince = 0;

    function fillSkip() {
        var a = keeper.archive;
        var at = a && keeper.time();
        var here = a && playing && !seekTo && !shown('menu') && !shown('leave') &&
            (keeper.playing || keeper.paused) && breaksBetween(at + 3000, at + 1000)[0];
        skipTo = null;
        if (!here) {
            breakSeen = null;
            return show('skip', false);
        }
        if (breakSeen !== here[0]) {
            breakSeen = here[0];
            breakSince = Date.now();
        }
        var left = Math.max(0, Math.round((here[1] - at) / 1000));
        var time = Math.floor(left / 60) + ':' + ('0' + left % 60).slice(-2);
        if (keeper.reach(here[1], true).limit !== 'live') skipTo = here[1];
        $('skip').classList.toggle('locked', !skipTo);
        $('skip-text').textContent = skipTo ? 'Pretočiť reklamu  ' + time : 'Reklama ešte ' + time;
        // Where OK does something else, the corner must not promise it; the row of buttons then has its own.
        show('skip', !buttons && !keeper.paused && (!!skipTo || shown('bar') || Date.now() - breakSince < 8000));
    }

    function skipBreak() {
        var to = skipTo;
        if (!to) return; // the break ended meanwhile
        show('skip', false);
        cancelSeek();
        keeper.seek(to, true);
        hideBar();
    }

    function fillBar() {
        if (!playing) return;
        fillSkip();
        var at = seekTo || (keeper.at ? keeper.time() : null);
        var c = current(playing, at);
        var p = c.now;
        $('bar-number').textContent = playing.number;
        $('bar-name').textContent = playing.name;
        if ($('bar-logo').getAttribute('src') !== playing.logo) $('bar-logo').src = playing.logo || '';
        $('bar-title').textContent = p ? p.title : 'Bez programu';
        $('bar-when').textContent = at ? dayName(at) : 'Naživo';
        $('bar-when').className = at ? '' : 'live';
        var height = keeper.playing ? player.height() : 0;
        $('bar-quality').textContent = height ? QUALITY[height] || height + 'p' : '';
        fillBreaks(p, at);
        $('bar-start').textContent = p ? hm(p.start) : '';
        $('bar-stop').textContent = p ? hm(p.stop) : '';
        var x = p ? percent(p, at) : 0;
        $('bar-line').style.width = x + '%';
        $('bar-knob').style.left = x + '%';
        $('bar-aired').style.width = p ? percent(p) + '%' : 0;
        $('bar-time').style.left = Math.max(5, Math.min(95, x)) + '%';
        $('bar-time').textContent = at ? hm(at) + ':' + ('0' + new Date(at).getSeconds()).slice(-2) + (seekTo ? '  (' + away(seekTo - seekFrom) + ')' : '') : '';
        $('bar').classList.toggle('seeking', !!seekTo);
        $('bar-next').textContent = c.next ? 'Potom ' + hm(c.next.start) + '  ' + c.next.title : '';
        $('bar-help').textContent = buttons ? '◀ ▶ výber · OK potvrdiť · Späť skryje' :
            seekTo ? 'Podržaním zrýchliš · OK hneď · Späť zruší' :
            skipTo && !keeper.paused ? '◀ ▶ pretáčanie · OK pretočí reklamu · ▼ ďalšie možnosti' :
            keeper.paused ? 'OK pokračovať · ▼ ďalšie možnosti' :
            at ? '◀ ▶ pretáčanie · OK pauza · ▼ ďalšie možnosti' :
            playing.days ? '◀ späť v čase · ▶ ďalšie možnosti · OK kanály' : 'OK kanály';
        $('clock').textContent = hm(Date.now());
        fillButtons(at);
    }

    function away(ms) {
        var t = Math.round(Math.abs(ms) / 1000);
        var m = Math.floor(t / 60);
        return (ms < 0 ? '−' : '+') + (m ? m + ' min' + (t % 60 ? ' ' + t % 60 + ' s' : '') : t + ' s');
    }

    // ---- buttons under the time line

    var buttons = null; // { name } while the viewer is choosing one

    function choices() {
        var past = !!keeper.at || keeper.paused;
        var list = [];
        if (skipTo) list.push(['Pretočiť reklamu', skipBreak]);
        if (playing.days) list.push(['Od začiatku', fromStart]);
        if (past) {
            list.push([keeper.paused ? 'Pokračovať' : 'Pauza', pause, 'pause']);
            list.push(['Ďalší program', function () {
                // By the guide: a recording goes on a quarter of an hour into the next programme.
                var p = current(playing, keeper.time()).now;
                var stop = p ? p.stop : keeper.archive ? keeper.archive.stop : 0;
                watch(playing, stop && stop < Date.now() - 35000 ? stop : null);
            }]);
        }
        if (playing.days) list.push(['Všetky programy', function () { openMenu(true); }]);
        list.push(['Kanály', openMenu]);
        if (past) list.push(['Naživo', function () { watch(playing); }]);
        return list;
    }

    function fromStart() {
        var a = keeper.archive;
        var p = current(playing, keeper.at).now;
        if (a && (!p || p.start < a.start + 60000)) return keeper.seek(a.start);
        if (p) watch(playing, p.start);
        else toast('K tomuto kanálu nie je program.');
    }

    // The list changes under the viewer's hand when a break begins or ends. When the picked button is gone,
    // OK pauses: it must never lead somewhere far.
    function chosen(list) {
        var names = list.map(function (b) { return b[2] || b[0]; });
        var at = names.indexOf(buttons.name);
        return Math.max(0, at < 0 ? names.indexOf('pause') : at);
    }

    function pause() { keeper.paused ? keeper.resume() : keeper.pause(); }

    function openButtons() {
        if (seekTo) return;
        fillSkip();
        // Fixed now: a break that begins later must not change what OK does.
        buttons = { name: skipTo ? 'Pretočiť reklamu' : 'pause' };
        showBar();
    }

    function closeButtons() {
        buttons = null;
        fillBar();
    }

    function fillButtons() {
        var box = $('bar-buttons');
        box.classList.toggle('hidden', !buttons);
        if (!buttons) return;
        var list = choices();
        var at = chosen(list);
        while (box.children.length > list.length) box.removeChild(box.lastChild);
        while (box.children.length < list.length) box.appendChild(document.createElement('div'));
        for (var i = 0; i < list.length; i++) {
            box.children[i].textContent = list[i][0];
            box.children[i].className = i === at ? 'on' : '';
        }
    }

    function buttonKey(k) {
        var list = choices();
        var at = chosen(list);
        if (k === KEY.LEFT || k === KEY.RIGHT) {
            var to = list[(at + (k === KEY.LEFT ? -1 : 1) + list.length) % list.length];
            buttons.name = to[2] || to[0];
        } else if (k === KEY.OK) {
            var act = list[at][1];
            closeButtons();
            act();
            if (shown('menu')) return true;
        } else if (k === KEY.UP || k === KEY.DOWN) buttons = null;
        else {
            buttons = null;
            return false;
        }
        showBar();
        return true;
    }

    function hideBar() {
        clearTimeout(barTimer);
        cancelSeek();
        buttons = null;
        show('bar', false);
    }

    function showBar() {
        needPrograms([playing]);
        fillBar();
        show('bar', true);
        clearTimeout(barTimer);
        barTimer = setTimeout(function hide() {
            if (keeper.paused || seekTo) barTimer = setTimeout(hide, 2000); // stays with a standing picture
            else {
                buttons = null;
                show('bar', false);
            }
        }, buttons ? 10000 : 5000);
    }

    // ---- list of channels

    function openMenu(programmes) {
        cancelSeek();
        buttons = null;
        show('bar', false);
        column = 'channels';
        if (groups[group].list.indexOf(playing) < 0) group = 0;
        picked = Math.max(0, groups[group].list.indexOf(playing));
        show('menu', true);
        if (programmes === true) openPast(playing, keeper.at);
        else draw();
    }

    function row(channel) {
        var el = document.createElement('div');
        el.className = 'row';
        el.innerHTML = '<div class="n"></div><div class="l"><img alt=""></div><div class="t"><b></b><span></span><div class="line"><i></i></div></div><div class="f"></div>';
        el.querySelector('.n').textContent = channel.number;
        el.querySelector('b').textContent = channel.name;
        var img = el.querySelector('img');
        img.onerror = function () { img.style.display = 'none'; };
        if (channel.logo) img.src = channel.logo;
        else img.style.display = 'none';
        return el;
    }

    // ---- programmes of one channel, back to the oldest day of its archive

    function openPast(channel, at) {
        if (!channel) return;
        var t = at || Date.now();
        var day = dayStart(t);
        var mine = past = { channel: channel, list: [], from: day, to: addDays(day, 1), picked: 0, busy: true };
        column = 'programmes';
        draw();
        loadDay(channel, day).then(function (list) {
            if (past !== mine) return;
            mine.busy = false;
            mine.list = list;
            for (var i = 0; i < list.length; i++) if (list[i].start <= t) mine.picked = i;
            draw();
            morePast();
        }).catch(function (e) {
            if (past !== mine) return;
            mine.busy = false;
            toast('Program sa nenačítal. ' + (WHY[e.code] || ''));
            column = 'channels';
            draw();
        });
    }

    // Loads the next day as the selection comes near an end of what is loaded.
    function morePast() {
        var p = past;
        if (!p || p.busy) return;
        var back = p.picked < 6 && p.from > Date.now() - p.channel.days * DAY;
        var ahead = !back && p.picked > p.list.length - 7 && p.to < Date.now() + DAY;
        if (!back && !ahead) return;
        p.busy = true;
        var day = back ? addDays(p.from, -1) : p.to;
        loadDay(p.channel, day).then(function (list) {
            var have = {};
            p.list.forEach(function (x) { have[x.start] = true; });
            list = list.filter(function (x) { return !have[x.start]; });
            if (back) {
                p.list = list.concat(p.list);
                p.picked += list.length;
                p.from = day;
            } else {
                p.list = p.list.concat(list);
                p.to = addDays(day, 1);
            }
            p.busy = false;
            if (past === p && shown('menu')) draw();
            if (list.length) morePast();
        }).catch(function () { p.busy = false; });
    }

    function canPlay(p) {
        var now = Date.now();
        return p.start < now && !p.blocked && p.start > now - past.channel.days * DAY;
    }

    function pastRow(p) {
        var el = document.createElement('div');
        el.className = 'row';
        el.innerHTML = '<div class="h"></div><div class="t"><b></b><div class="line"><i></i></div></div><div class="f"></div>';
        el.querySelector('.h').textContent = hm(p.start);
        el.querySelector('b').textContent = p.title;
        return el;
    }

    function drawPast() {
        var p = past;
        place(p.list, p.picked, function (x) { return 'p' + x.start; }, pastRow, function (el, x) {
            var now = x.start <= Date.now() && x.stop > Date.now();
            el.classList.toggle('off', !canPlay(x));
            el.querySelector('.line').style.display = now ? '' : 'none';
            el.querySelector('i').style.width = percent(x) + '%';
            el.querySelector('.f').textContent = now ? '●' : canPlay(x) ? '▶' : '';
        });
        var x = p.list[p.picked];
        $('d-title').textContent = x ? x.title : p.busy ? 'Načítavam…' : 'Bez programu';
        $('d-time').textContent = x ? dayName(x.start) + '  ' + hm(x.start) + ' – ' + hm(x.stop) : '';
        $('d-about').textContent = x ? x.about : '';
        $('d-next').textContent = !x || canPlay(x) ? '' : x.start > Date.now() ? 'Ešte sa nevysielal.' : 'Nie je v archíve.';
        $('cats').innerHTML = '';
        var name = document.createElement('div');
        name.textContent = p.channel.name;
        name.className = 'name';
        $('cats').appendChild(name);
        for (var d = 1; d >= -p.channel.days; d--) {
            var day = addDays(dayStart(Date.now()), d);
            var el = document.createElement('div');
            el.textContent = d === 1 ? 'Zajtra' : dayName(day);
            if (x && dayStart(x.start) === day) el.className = 'on dim';
            $('cats').appendChild(el);
        }
    }

    function pastKey(k) {
        var p = past;
        var by = k === KEY.UP ? -1 : k === KEY.DOWN ? 1 : 0;
        if (by) p.picked = Math.max(0, Math.min(p.list.length - 1, p.picked + by));
        else if (k === KEY.UP_CH || k === KEY.PGUP || k === KEY.REWIND || k === KEY.DOWN_CH || k === KEY.PGDN || k === KEY.FORWARD) {
            // The same time a day away; a day that is not loaded yet comes with the next press.
            var x = p.list[p.picked];
            var older = k === KEY.UP_CH || k === KEY.PGUP || k === KEY.REWIND;
            if (!x) return;
            var t = x.start + (older ? -DAY : DAY);
            var i = 0;
            while (i < p.list.length - 1 && p.list[i + 1].start <= t) i++;
            p.picked = i;
        } else if (k === KEY.OK) {
            var c = p.list[p.picked];
            var on = keeper.archive && playing === p.channel && keeper.current === 'playing' && current(playing, keeper.time()).now;
            if (on && c && on.start === c.start) return show('menu', false); // it is playing already
            if (c && canPlay(c)) return watch(p.channel, c.start, true);
            if (c && c.start <= Date.now() && c.stop > Date.now()) return watch(p.channel);
            return;
        } else if (k === KEY.LEFT || k === KEY.BACK || k === KEY.ESC) {
            past = null;
            column = 'channels';
        } else return;
        draw();
        morePast();
    }

    // ---- left and right move the knob on the time line; the jump comes once the presses stop

    var seekTo = null, seekFrom = null;
    var seekTimer, held = 0, lastPress = 0;

    function cancelSeek() {
        clearTimeout(seekTimer);
        seekTo = null;
        held = 0;
    }

    function finishSeek() {
        var at = seekTo;
        cancelSeek();
        keeper.seek(at);
        showBar();
    }

    function seekBy(direction, big) {
        if (!keeper.channel || !playing.days && !keeper.at) return toast('Tento kanál nemá archív.');
        if (keeper.at && !keeper.archive && !keeper.paused) return; // still opening
        var now = Date.now();
        // A held key repeats quickly: the longer it is held, the bigger the steps.
        if (!seekTo || now - lastPress > 250) held = now;
        lastPress = now;
        var hold = now - held;
        var size = big ? 60 : hold > 5000 ? 120 : hold > 3000 ? 60 : hold > 1200 ? 30 : keeper.at ? 10 : 30;
        if (!seekTo) seekFrom = keeper.time();
        var to = keeper.reach((seekTo || seekFrom) + direction * size * 1000);
        if (to.limit === 'forward') toast('Táto stanica dovoľuje pretočiť dopredu iba po miesto, ktoré si už videl.');
        seekTo = to.at;
        buttons = null;
        showBar();
        clearTimeout(seekTimer);
        seekTimer = setTimeout(finishSeek, 1000);
    }

    // The rows around the picked one. Only those on screen exist: hundreds of logos at once are too much for the TV.
    function place(list, at, key, make, fill) {
        var keep = {};
        for (var i = Math.max(0, at - 5); i < Math.min(list.length, at + 6); i++) {
            var id = key(list[i]);
            var el = keep[id] = visibleRows[id] || make(list[i]);
            if (!el.parentNode) $('rows').appendChild(el);
            el.style.top = 480 + (i - at) * ROW + 'px';
            el.classList.toggle('on', i === at);
            fill(el, list[i]);
        }
        for (var old in visibleRows) if (!keep[old]) $('rows').removeChild(visibleRows[old]);
        visibleRows = keep;
    }

    function draw() {
        $('keys-list').classList.toggle('hidden', column === 'programmes');
        $('keys-past').classList.toggle('hidden', column !== 'programmes');
        if (column === 'programmes') return drawPast();
        var list = groups[group].list;
        picked = Math.max(0, Math.min(picked, list.length - 1));
        $('cats').innerHTML = '';
        var first = Math.max(0, Math.min(group - 8, groups.length - 16));
        groups.slice(first, first + 16).forEach(function (g, i) {
            var d = document.createElement('div');
            d.textContent = g.name;
            if (first + i === group) d.className = column === 'groups' ? 'on' : 'on dim';
            $('cats').appendChild(d);
        });
        place(list, picked, function (c) { return group + ':' + c.id; }, row, function (el, channel) {
            var c = current(channel);
            el.querySelector('span').textContent = c.now ? c.now.title : '';
            el.querySelector('i').style.width = c.now ? percent(c.now) + '%' : 0;
            el.querySelector('.f').textContent = favourites.indexOf(channel.id) >= 0 ? '★' : '';
        });
        $('list').classList.toggle('dim', column === 'groups');

        var channel = list[picked];
        var p = channel ? current(channel) : {};
        $('d-title').textContent = !channel ? 'Zatiaľ žiadne kanály' : p.now ? p.now.title : channel.name;
        $('d-time').textContent = p.now ? hm(p.now.start) + ' – ' + hm(p.now.stop) : '';
        $('d-about').textContent = !channel ? 'Žltým tlačidlom si kanál pridáš medzi obľúbené.' : p.now ? p.now.about : '';
        $('d-next').textContent = p.next ? 'Potom ' + hm(p.next.start) + ': ' + p.next.title : '';
        needPrograms(list.slice(Math.max(0, picked - 10), picked + 25));
    }

    function menuKey(k) {
        if (column === 'programmes') return pastKey(k);
        var list = groups[group].list;
        if (column === 'groups' && k !== KEY.BACK && k !== KEY.ESC) {
            if (k === KEY.UP || k === KEY.DOWN) {
                group = (group + (k === KEY.UP ? -1 : 1) + groups.length) % groups.length;
                picked = Math.max(0, groups[group].list.indexOf(playing));
            } else if (k === KEY.RIGHT || k === KEY.OK) column = 'channels';
            else return;
            return draw();
        }
        if (k === KEY.UP || k === KEY.DOWN) {
            if (list.length) picked = (picked + (k === KEY.UP ? -1 : 1) + list.length) % list.length;
        } else if (k === KEY.UP_CH || k === KEY.PGUP) picked = Math.max(0, picked - 8);
        else if (k === KEY.DOWN_CH || k === KEY.PGDN) picked = Math.min(list.length - 1, picked + 8);
        else if (k === KEY.LEFT) column = 'groups';
        else if (k === KEY.RIGHT) {
            return openPast(list[picked]);
        } else if (k === KEY.OK) {
            if (!list[picked]) return;
            if (list[picked] === playing && keeper.current === 'playing' && !keeper.at) return show('menu', false);
            return watch(list[picked]);
        } else if ((k === KEY.YELLOW || k === KEY.F4) && list[picked]) {
            var at = favourites.indexOf(list[picked].id);
            if (at < 0) favourites.push(list[picked].id);
            else favourites.splice(at, 1);
            save('favourites', favourites);
            updateFavourites();
        } else if (k === KEY.RED || k === KEY.F2) return signOut();
        else if (k === KEY.BACK || k === KEY.ESC) return leave();
        else return;
        draw();
    }

    // ---- keys

    function digit(n) {
        digits = (digits + n).slice(-4);
        $('digits').textContent = digits;
        show('digits', true);
        clearTimeout(digitTimer);
        digitTimer = setTimeout(function () {
            var number = Number(digits);
            digits = '';
            show('digits', false);
            var hit = channels.filter(function (c) { return c.number === number; })[0];
            if (hit) watch(hit);
        }, 1600);
    }

    function signInKey(ev, k) {
        var order = [$('user'), $('pass'), $('keep'), $('go')];
        var at = order.indexOf(document.activeElement);
        if (k === KEY.DOWN || k === KEY.UP) {
            ev.preventDefault();
            order[Math.max(0, Math.min(order.length - 1, at + (k === KEY.DOWN ? 1 : -1)))].focus();
        } else if (k === KEY.OK && document.activeElement === $('keep')) {
            ev.preventDefault();
            $('keep').classList.toggle('yes');
        } else if (k === 65376 || k === 65385) document.activeElement.blur(), order[Math.max(0, at)].focus(); // the TV's keyboard closed
        else if (k === KEY.BACK) leave();
    }

    function leave() { show('leave', true); }

    function leaveKey(k) {
        if (k === KEY.OK) {
            keeper.stop();
            if (window.tizen) setTimeout(function () { tizen.application.getCurrentApplication().exit(); }, 300);
        }
        if (k === KEY.OK || k === KEY.BACK || k === KEY.ESC) show('leave', false);
        // Staying means going on watching: the list goes away as well.
        if ((k === KEY.BACK || k === KEY.ESC) && shown('menu')) {
            show('menu', false);
            if (keeper.current === 'ended' || keeper.current === 'noarchive') watch(playing);
        }
    }

    document.addEventListener('keydown', function (ev) {
        var k = ev.keyCode;
        if (shown('leave')) {
            ev.preventDefault();
            return leaveKey(k);
        }
        if (shown('signin')) return signInKey(ev, k); // never into the log: here the password is typed
        log.step(KEY_NAMES[k] || (k >= 48 && k <= 57 ? 'digit' : 'key ' + k));
        ev.preventDefault();
        if (!channels.length) {
            if (k === KEY.BACK || k === KEY.ESC) leave();
            return;
        }
        if (shown('menu')) return menuKey(k);
        // Back first puts away what is on the screen; the picture goes on.
        if ((k === KEY.BACK || k === KEY.ESC) && shown('bar')) return hideBar();
        if (buttons && buttonKey(k)) return;
        if (seekTo && k === KEY.OK) return finishSeek();
        fillSkip();
        if (skipTo && k === KEY.OK && !keeper.paused) return skipBreak();
        var past = keeper.at || keeper.paused;
        if (k >= 48 && k <= 57) digit(k - 48);
        else if (past && (k === KEY.UP || k === KEY.DOWN)) openButtons();
        else if (k === KEY.UP_CH || k === KEY.UP || k === KEY.PGUP) step(1);
        else if (k === KEY.DOWN_CH || k === KEY.DOWN || k === KEY.PGDN) step(-1);
        else if (k === KEY.LEFT || k === KEY.REWIND) seekBy(-1, k === KEY.REWIND);
        else if (!past && (k === KEY.RIGHT || k === KEY.FORWARD)) openButtons();
        else if (k === KEY.RIGHT || k === KEY.FORWARD) seekBy(1, k === KEY.FORWARD);
        else if ((k === KEY.GREEN || k === KEY.F3 || k === KEY.STOP) && (keeper.at || keeper.paused)) watch(playing);
        else if (k === KEY.OK && past && keeper.current !== 'retrying') pause();
        else if (k === KEY.OK) {
            keeper.retryNow();
            openMenu();
        } else if (k === KEY.INFO) showBar();
        else if (k === KEY.PLAYPAUSE) pause();
        else if (k === KEY.PLAY) keeper.resume();
        else if (k === KEY.PAUSE || k === KEY.STOP) keeper.pause();
        else if (k === KEY.BACK || k === KEY.ESC) keeper.at ? openMenu(true) : openMenu();
    });

    // Leaving the app or turning the TV off ends the stream; coming back opens a new one.
    document.addEventListener('visibilitychange', function () {
        log.write(document.hidden ? 'app put away' : 'app is back');
        if (document.hidden) keeper.stop();
        else if (playing && !shown('signin')) {
            var begun = keeper.at && keeper.begun;
            keeper.play(playing, keeper.at, keeper.at && keeper.furthest);
            keeper.begun = begun || null;
        }
    });
    window.addEventListener('online', function () { keeper.retryNow(); });

    setInterval(function () {
        if (shown('bar')) fillBar();
        fillSkip();
    }, 1000);
    setInterval(function () {
        if (shown('menu')) draw();
        needBreaks();
    }, 30000);

    if (window.tizen && tizen.tvinputdevice) {
        ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'MediaRewind', 'MediaFastForward', 'Info', 'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop'].forEach(function (name) {
            try {
                tizen.tvinputdevice.registerKey(name);
            } catch (e) { /* this remote does not have it */ }
        });
    }

    // The screen is laid out for 1920 x 1080; on a computer it shrinks to the window.
    if (!window.tizen) {
        var fit = function () { document.documentElement.style.zoom = Math.min(innerWidth / 1920, innerHeight / 1080); };
        fit();
        window.addEventListener('resize', fit);
    }

    notice('Spúšťam…');
    startService().then(function (r) {
        log.write('app started, version ' + r.version + ', ' + (/Tizen [\d.]+/.exec(navigator.userAgent) || ['computer'])[0]);
        if (!account && !r.signedIn) return signIn();
        return (r.signedIn ? Promise.resolve() : api('login', account).catch(function (e) {
            if (e.code === 'BADLOGIN') throw e;
        })).then(begin);
    }).catch(function (e) {
        if (e.code === 'BADLOGIN') return signIn('Nesprávny e-mail alebo heslo.');
        notice('Appka sa nespustila', 'Zavri ju a otvor znova. (' + e.message + ')');
    });
})();
