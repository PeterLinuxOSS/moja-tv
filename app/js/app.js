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
    // [['OK', 'potvrdiť'], ...] as keys of the remote with what they do.
    function hints(id, list) {
        var text = JSON.stringify(list);
        if ($(id).getAttribute('data-keys') === text) return;
        $(id).setAttribute('data-keys', text);
        $(id).innerHTML = '';
        list.forEach(function (h) {
            var span = document.createElement('span');
            var key = document.createElement('b');
            key.textContent = h[0];
            span.appendChild(key);
            span.appendChild(document.createTextNode(h[1]));
            $(id).appendChild(span);
        });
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
    var about = {};
    var past = null; // the programmes column: { channel, list, from, to, picked }
    var days = {}; // programmes by EPG id and day

    var settings = createSettings(load, save);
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
    var log = new Log({ send: function (lines) { return api('note', { lines: lines, tv: reporting() || about.helper && lines.some(Log.fault) ? load('tv', '') : undefined }).then(function (r) {
        // The settings say that it has arrived.
        if (reporting() && shown('menu') && page === 'settings') setTimeout(draw, 100);
        return r;
    }); } });
    var keeper = new Keeper({ api: guarded, player: player, onState: onState, places: places, programmeEnd: programmeEnd, crossAt: crossAt, note: note });
    keeper.any = settings.quality === 'auto';
    log.faults = log.wait = true;
    log.quiet = !settings.log && !settings.report; // until the service says whether there is a computer at home

    // ---- reports of faults: on, but nothing leaves the TV before the viewer has been told

    var TOLD = 2; // what was said has changed: who agreed to less is told once more before more is sent

    function reporting() { return settings.report && !about.helper && about.shared; }
    function startLog() {
        log.quiet = about.helper ? !settings.log : !reporting();
        log.faults = !about.helper;
        log.wait = log.faults && !load('told', false);
        if (log.quiet) return log.drop();
        if (!about.shared) return log.on();
        // Without a name: six random digits, new ones each time it is switched on.
        if (!/^\d{6}$/.test(load('tv', ''))) save('tv', String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
        log.on();
    }

    // Once a day: the app works here. So the author sees the TVs on which nothing goes wrong, too.
    function hello() {
        var today = new Date().toISOString().slice(0, 10);
        if (!about.shared || log.quiet || !about.helper && load('told', 0) !== TOLD || !playing || load('hello', '') === today) return;
        api('note', { hello: true, tv: load('tv', '') }).then(function (r) { if (!r.off) save('hello', today); }, function () {});
    }
    setInterval(hello, 60000);

    // Said once, over the picture or over what has failed.
    function tell() {
        if (!reporting() || load('told', 0) === TOLD) return;
        if (shown('leave') || shown('menu') || shown('signin') || document.hidden) return setTimeout(tell, 2000);
        question('Appka sa hlási autorovi', 'Vypnúť', 'V poriadku', function () {
            save('told', TOLD);
            settings.next('report');
            changed('report');
        }, function () {
            save('told', TOLD);
            startLog();
            hello();
        }, 1, 'Raz za deň pošle, že funguje: verziu, typ televízora a IP adresu. Keď sa niečo pokazí, aj chybu, názov stanice a posledné tlačidlá. E-mail ani heslo nie. Po dvoch týždňoch sa to zmaže. Vypneš to aj neskôr v Nastaveniach.');
    }

    // The player does not always know; the list of the stream does.
    function height() { return player.height() || keeper.session && keeper.session.height || 0; }

    // problem: with the last keys and states, for finding out how it came to it.
    function note(text, problem) {
        log.write((playing ? playing.name : '-') + (keeper.at ? ' archive ' + hm(keeper.at) : ' live') + ' ' + height() + 'p: ' + text);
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

    // still: nothing is being loaded.
    function notice(title, text, still) {
        $('notice').classList.toggle('still', !!still);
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

    var cameFrom = null; // the channel, while its archive plays
    var liveText = null;
    var described = false;
    var told; // the session whose limit was shown
    var openingTimer;
    function onState(s) {
        log.step(s.name + (s.reason && typeof s.reason === 'string' ? ' ' + s.reason : ''));
        screenSaver(s.name === 'paused' || s.name === 'stopped' || s.name === 'signin');
        clearTimeout(openingTimer);
        show('paused', s.name === 'paused');
        if (s.name === 'paused' && !shown('menu')) openButtons();
        setTimeout(pushRemote);
        if (s.name === 'playing' && s.reason === 'on') notice();
        else if (s.name === 'playing' && s.reason === 'next') { // the viewer should not notice
            notice();
            told = keeper.archive.id;
            needBreaks();
        }
        else if (s.name === 'playing') {
            notice();
            update.fine();
            if (!shown('menu')) showBar();
            needBreaks();
            var a = keeper.archive;
            if (player.about && !described) setTimeout(function () {
                if (keeper.playing && !player.height()) log.write('height not known: ' + player.about());
            }, 10000);
            described = true;
            // Caught up with the broadcast, by a jump or by itself.
            if (!a && cameFrom === s.channel.id) toast(liveText || 'Si naživo.');
            liveText = null;
            cameFrom = a ? s.channel.id : null;
            if (a && returned) {
                told = a.id;
                toast('Pokračujem tam, kde si skončil. Zelené tlačidlo = naživo.');
            } else if (a && keeper.from && a.id !== told) {
                toast('Pokračujem od ' + hm(keeper.from) + '. Od začiatku: ▼');
                keeper.from = null;
                told = a.id;
            } else if (a && !a.skip && a.grace && a.id !== told && Date.now() - keeper.begun < 2000) {
                told = a.id;
                toast('Prvých ' + a.grace + ' sekúnd môžeš pretáčať aj dopredu, potom už iba dozadu.');
            }
            returned = false;
        } else if (s.name === 'gathering') {
            openingTimer = setTimeout(notice, 1500, 'Načítavam…', s.channel.name);
        } else if (s.name === 'crossing') {
            openingTimer = setTimeout(notice, 4000, 'Načítavam…', s.channel.name);
        } else if (s.name === 'opening') {
            openingTimer = setTimeout(notice, 1200, 'Načítavam…', s.channel.name);
        } else if (s.name === 'retrying') {
            if (/^(NET|SERVER|CHANNEL|AUTH)$/.test(s.reason)) update.fine(); // not the fault of a new version
            notice('Obnovujem obraz…', (WHY[s.reason] || 'Stream vypadol.') + (s.attempt > 1 ? ' Pokus ' + s.attempt + '.' : ''));
        } else if (s.name === 'noarchive' && returned) {
            returned = false;
            watch(playing);
        } else if (s.name === 'noarchive') {
            notice();
            toast('Tento program nie je v archíve.');
            openMenu(true);
        } else if (s.name === 'ended') {
            var open = shown('menu');
            watch(playing, s.reason); // on to the next programme, as on air
            if (open) {
                show('bar', false);
                showMenu(true);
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
        showMenu(false);
        show('bar', false);
        show('signin', true);
        update.fine();
        $('signin-error').textContent = error || '';
        $('user').value = account ? account.username : '';
        $('pass').value = '';
        // On a computer the app is only being tried, so do not offer to store the password there.
        $('keep').classList.toggle('yes', !!window.tizen);
        phoneUrl = null;
        askPhone();
    }

    // ---- signing in from a phone: a QR code leads to a page of this TV

    var phoneUrl = null, phoneTimer;

    function askPhone() {
        clearTimeout(phoneTimer);
        if (!shown('signin')) return;
        api('phone').then(function (r) {
            if (!shown('signin')) return api('phone', { stop: true });
            showPhone(r.url);
            if (r.account && !$('go').disabled) {
                $('user').value = r.account.username;
                $('pass').value = r.account.password;
                sendAccount();
            }
            if (r.url) phoneTimer = setTimeout(askPhone, 1500);
        }).catch(function () {
            showPhone();
            phoneTimer = setTimeout(askPhone, 10000);
        });
    }

    function showPhone(url) {
        var first = phoneUrl === null;
        if (phoneUrl === (url || '')) return;
        phoneUrl = url || '';
        show('phone', !!url);
        $('signin').classList.toggle('with-phone', !!url);
        if (url) {
            var dots = '';
            qr(url).forEach(function (row, y) {
                row.forEach(function (dark, x) { if (dark) dots += 'M' + x + ' ' + y + 'h1v1h-1z'; });
            });
            $('qr').innerHTML = '<svg viewBox="-4 -4 41 41" width="410" height="410" shape-rendering="crispEdges"><path d="' + dots + '"/></svg>';
        } else if (first) $('user').focus(); // with the code there, the keyboard of the TV would only cover it
    }

    $('signin').addEventListener('submit', function (ev) {
        ev.preventDefault();
        sendAccount();
    });

    function sendAccount() {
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
            clearTimeout(phoneTimer);
            api('phone', { stop: true }).catch(function () {});
            return begin();
        }).catch(function (e) {
            $('signin-error').textContent = e.code === 'BADLOGIN' ? 'Nesprávny e-mail alebo heslo.'
                : e.code === 'NET' ? 'Nejde internet alebo server neodpovedá. Skús to znova.'
                    : 'Prihlásenie sa nepodarilo: ' + e.message;
        }).then(function () {
            $('go').disabled = false;
            $('go').textContent = 'Prihlásiť';
        });
    }
    $('keep').addEventListener('click', function () { $('keep').classList.toggle('yes'); });

    function signOut() {
        keeper.stop();
        api('logout').catch(function () {});
        localStorage.removeItem('account');
        localStorage.removeItem('where');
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

    // No answer for a while: ask once more beside it, the first answer counts. One lost packet must not cost the whole wait.
    function eager(name, ms) {
        return new Promise(function (resolve, reject) {
            var open = 1;
            function ask() { guarded(name).then(function (r) { clearTimeout(second); resolve(r); }, function (e) {
                clearTimeout(second);
                if (!--open) reject(e);
            }); }
            var second = setTimeout(function () {
                open++;
                ask();
            }, ms);
            ask();
        });
    }

    var tries = 0;
    function begin() {
        notice('Načítavam kanály…');
        return eager('channels', 4000).then(function (r) {
            channels = r.channels.sort(function (a, b) { return a.number - b.number; });
            byId = {};
            channels.forEach(function (c) { byId[c.id] = c; });
            setGroups(r.categories);
            notice();
            comeBack();
        }).catch(function (e) {
            if (e.code === 'BADLOGIN' || e.code === 'SIGNEDOUT') return signIn(e.code === 'BADLOGIN' ? 'Nesprávny e-mail alebo heslo.' : '');
            if (e.code) update.fine(); // an answer or no internet, not a mistake of ours
            notice('Kanály sa nepodarilo načítať', (WHY[e.code] || e.message) + ' Skúšam znova.');
            setTimeout(begin, tries++ ? 5000 : 1500);
        });
    }

    // A new version or a short look elsewhere must not cost the viewer the place: soon after, the app opens where it was.
    var RETURN = 900000;
    var returned = false; // opened so, and nothing has played yet

    function keepPlace() {
        if (!playing || !keeper.channel && !keeper.at || document.hidden) return;
        var at = keeper.at || keeper.paused && playing.days && keeper.time();
        if (at) save('where', { channel: playing.id, at: at, when: Date.now() });
        else localStorage.removeItem('where');
    }

    function comeBack() {
        var w = load('where', null);
        localStorage.removeItem('where'); // once: a place that does not play must not come again and again
        var c = w && byId[w.channel];
        var age = w ? Date.now() - w.when : 0;
        returned = !!c && age >= 0 && age < RETURN && w.at > 0 && w.at < Date.now() - 90000;
        if (returned) watch(c, w.at);
        else watch(byId[load('last', 0)] || channels[0]);
    }

    // at: a time in the past, or nothing for live.
    // back: go on where the viewer left the programme.
    function watch(channel, at, back) {
        if (!channel) return;
        cancelSeek();
        buttons = null;
        playing = channel;
        save('last', channel.id);
        showMenu(false);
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

    // Where the few seconds without a picture matter least: in the first break after the programme, or right between the two.
    function crossAt(channel, a) {
        var last = a.stop - 20000;
        var end = programmeEnd(channel, a.start);
        if (!end || end > last) return last;
        // Its breaks are asked for in time, and waited for a while.
        if (keeper.at > end - 180000) wantBreaks(end, 'next', false);
        var next = breaks[playing.id + '-' + end];
        if (next && next.state === 'searching' && keeper.at < end + 120000) return 0;
        var b = breaksBetween(end, last).filter(function (x) { return Math.min(x[1], last) - Math.max(x[0] + 3000, end) > 8000; })[0];
        return b ? Math.max(b[0] + 3000, end) : end;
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

    // ---- commercial breaks of a recording, found by the computer at home or by the TV itself

    var listener = createListener({
        api: api,
        base: apiBase,
        note: function (text) { log.write(text); },
        calm: function () { return (keeper.playing || keeper.paused) && !keeper.gathering; }
    });

    var AD_STATIONS = /mark[ií]za|doma|dajto|joj(?! ?cinema)/i;
    var breaks = {}; // channel-start of the recording: { session, list, state, asked }

    function needBreaks() {
        var a = keeper.archive;
        if (a) wantBreaks(a.start, a.id, a.stop > a.now);
    }

    // growing: still on air, so ask again now and then.
    function wantBreaks(start, session, growing) {
        if (!playing || !settings.ads || settings.finder !== 'shared' && !AD_STATIONS.test(playing.name)) return;
        var key = playing.id + '-' + start;
        var was = breaks[key];
        // Close behind the broadcast every new break matters soon, the end of one that was still on even sooner.
        var wait = was && was.near ? 40000 : keeper.at > Date.now() - 600000 ? 120000 : 300000;
        var old = was && was.state === 'done' && growing && Date.now() - was.asked > wait;
        var again = was && was.state === 'failed' && (was.session !== session || Date.now() - was.asked > 60000);
        if (was && !old && !again) return;
        var keys = Object.keys(breaks);
        if (keys.length > 30) delete breaks[keys[0]];
        breaks[key] = { session: session, list: was ? was.list : [], until: was ? was.until : 0, stop: was ? was.stop : 0, state: old ? 'better' : 'searching', asked: Date.now() };
        askBreaks(breaks[key], playing, { channel: playing.id, start: start, epg: playing.epg, group: /joj/i.test(playing.name) ? 'joj' : 'markiza' });
    }

    // Every answer is better than the one before; the last one says there is no more.
    function askBreaks(mine, channel, what) {
        function wanted() { return !!keeper.at && playing === channel && settings.ads; }
        // At home: the computer there when there is one, or this TV.
        function here() {
            mine.here = true;
            if (!AD_STATIONS.test(channel.name)) return { ads: [], more: false };
            return about.helper && settings.finder !== 'tv' ? api('ads', what) : listener.ask(what, wanted);
        }
        (settings.finder !== 'shared' || mine.here ? Promise.resolve(here()) : api('shared', { channel: what.channel, start: what.start }).then(function (r) {
            return r.known ? r : here();
        }, here)).then(function (r) {
            mine.list = r.ads;
            mine.until = r.until || 0;
            mine.stop = r.stop || 0;
            mine.state = !r.more ? 'done' : r.ads.length ? 'better' : 'searching';
            if (r.more && keeper.archive && playing === channel) askBreaks(mine, channel, what);
            else if (r.more) mine.state = 'failed'; // the viewer is elsewhere; goes on when they come back
        }, function () { mine.state = 'failed'; }).then(function () {
            if (playing === channel && shown('bar')) fillBar();
        });
    }

    // The end of the last break is only as far as the recording was, when the break is still on air.
    function openEnd(known, b) { return known.until > 0 && known.until < known.stop - 30000 && Date.now() < known.stop + 900000 && b[1] > known.until - 20000; }

    // Recordings overlap, each goes on a quarter of an hour into the next programme: put together what is known.
    function breaksBetween(from, to) {
        var all = [];
        if (!settings.ads) return all;
        Object.keys(breaks).forEach(function (key) {
            if (playing && key.split('-')[0] === String(playing.id)) {
                breaks[key].list.forEach(function (b) { if (b[1] > from && b[0] < to) all.push([b[0], b[1], openEnd(breaks[key], b) && breaks[key]]); });
            }
        });
        all.sort(function (x, y) { return x[0] - y[0]; });
        return all.reduce(function (out, b) {
            var last = out[out.length - 1];
            if (last && b[0] <= last[1] + 5000) {
                if (b[1] >= last[1]) last[2] = b[2];
                last[1] = Math.max(last[1], b[1]);
            } else out.push(b);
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
        $('bar-ad').textContent = here ? here[2] ? 'Reklama' : 'Reklama do ' + hm(here[1]) + (mine && mine.state === 'done' ? '' : ' (spresňujem)') : mine && mine.state === 'searching' ? 'Hľadám reklamy…' : '';
    }

    // ---- the button in the corner while a break is on

    var skipTo = null; // the end of the break, when it was on air already
    var skipLive = false; // the break is on air right now: skipping it means going live
    var breakSeen = null, breakSince = 0;

    function fillSkip() {
        var a = keeper.archive;
        var at = a && keeper.time();
        var here = a && playing && !seekTo && !shown('menu') && !shown('leave') &&
            (keeper.playing || keeper.paused) && breaksBetween(at + 3000, at + 1000)[0];
        skipTo = null;
        skipLive = false;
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
        var open = here[2];
        if (open) {
            // Known up to now: it goes on live. Known only up to some time ago: it may have ended since, so ask first.
            open.near = true;
            if (Date.now() - open.until < 90000) skipLive = true;
            else needBreaks();
        } else if (keeper.reach(here[1], true).limit === 'live') skipLive = true;
        else skipTo = here[1];
        $('skip').classList.toggle('locked', !skipTo && !skipLive);
        $('skip-text').textContent = skipTo ? 'Pretočiť reklamu  ' + time : skipLive ? 'Reklama ešte beží: prejsť naživo' : 'Reklama, hľadám jej koniec…';
        // Where OK does something else, the corner must not promise it; the row of buttons then has its own.
        show('skip', !buttons && !keeper.paused && (!!skipTo || skipLive || shown('bar') || Date.now() - breakSince < 8000));
    }

    function skipBreak() {
        var to = skipTo;
        if (skipLive) {
            liveText = 'Si naživo, reklama ešte beží.';
            return watch(playing);
        }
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
        var toLive = !at || !!seekTo && keeper.reach(seekTo).limit === 'live';
        $('bar-when').textContent = toLive ? 'Naživo' : behind(at) || dayName(at);
        $('bar-when').className = toLive ? 'live' : '';
        var tall = keeper.playing ? height() : 0;
        $('bar-quality').textContent = tall ? QUALITY[tall] || tall + 'p' : '';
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
        hints('bar-help', buttons ? [['◀ ▶', 'vybrať'], ['OK', 'potvrdiť'], ['Späť', 'skryť']] :
            seekTo ? [['◀ ▶', 'podrž a ide rýchlejšie'], ['OK', toLive ? 'naživo hneď' : 'skočiť hneď'], ['Späť', 'zrušiť']] :
            keeper.paused ? [['OK', 'pokračovať'], ['▼', 'možnosti']] :
            skipTo || skipLive ? [['OK', skipTo ? 'pretočiť reklamu' : 'prejsť naživo'], ['◀ ▶', 'posun v čase'], ['▼', 'možnosti']] :
            at ? [['OK', 'možnosti'], ['◀ ▶', 'posun v čase'], ['Späť', 'programy']] :
            [['OK', 'možnosti'], ['CH', 'iný kanál']].concat(playing.days ? [['◀', 'späť v čase']] : [], [['Späť', 'kanály']]));
        $('clock').textContent = hm(Date.now());
        fillButtons(at);
    }

    // How far behind the broadcast, while the programme is still on air.
    function behind(at) {
        var a = keeper.archive;
        if (seekTo || !a || a.stop < Date.now()) return '';
        var s = Math.max(0, Math.round((Date.now() - 20000 - at) / 1000));
        return s >= 3600 ? '' : (s < 60 ? Math.ceil(s / 10) * 10 + ' s' : Math.round(s / 60) + ' min') + ' za živým vysielaním';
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
            list.push(['Ďalší program', nextProgramme]);
        }
        if (past) list.push(['Naživo', function () { watch(playing); }]);
        // Live, the list of channels is what one wants most; in the archive it is the pause.
        var ways = [['Kanály', openMenu]];
        if (playing.days) ways.push(['Programy', function () { openMenu(true); }]);
        if (past) return list.concat(ways.reverse());
        list = ways.concat(list);
        list.push(['Pauza', pause, 'pause']);
        return list;
    }

    // By the guide: a recording goes on a quarter of an hour into the next programme.
    function nextProgramme() {
        var p = current(playing, keeper.time()).now;
        var stop = p ? p.stop : keeper.archive ? keeper.archive.stop : 0;
        watch(playing, stop && stop < Date.now() - 35000 ? stop : null);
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
        buttons = { name: keeper.paused ? 'pause' : skipTo ? 'Pretočiť reklamu' : skipLive ? 'Naživo' : keeper.at || keeper.paused ? 'pause' : 'Kanály' };
        showBar();
    }

    function closeButtons() {
        buttons = null;
        fillBar();
    }

    // Drawn in a square of 24, so that a button is known before its name is read.
    var ICONS = {
        'Od začiatku': '<path d="M4 5h3v14H4zM20 5v14L9 12z"/>',
        'Pauza': '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
        'Pokračovať': '<path d="M7 4v16l13-8z"/>',
        'Ďalší program': '<path d="M17 5h3v14h-3zM4 5v14l11-7z"/>',
        'Pretočiť reklamu': '<path d="M2 5v14l10-7zM12 5v14l10-7z"/>',
        'Naživo': '<circle cx="12" cy="12" r="4"/><path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 6.3a8 8 0 0 1 0 11.4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
        'Programy': '<path d="M4 5h16v3H4z"/><path d="M4 10h16v10H4z" opacity=".35"/><path d="M7 2h2.6v4H7zM14.4 2H17v4h-2.6zM6.5 12.5h5v4.5h-5z"/>',
        'Kanály': '<path d="M3 4h5v4.5H3zM10 4h11v4.5H10zM3 10h5v4.5H3zM10 10h11v4.5H10zM3 16h5v4.5H3zM10 16h11v4.5H10z"/>'
    };
    var COLOURS = { 'Naživo': 'red', 'Pretočiť reklamu': 'red', 'Programy': 'way', 'Kanály': 'way' };

    function fillButtons() {
        var box = $('bar-buttons');
        box.classList.toggle('hidden', !buttons);
        if (!buttons) return;
        var list = choices();
        var at = chosen(list);
        while (box.children.length > list.length) box.removeChild(box.lastChild);
        while (box.children.length < list.length) box.appendChild(document.createElement('div'));
        for (var i = 0; i < list.length; i++) {
            var el = box.children[i];
            var name = list[i][0];
            if (el.textContent !== name) {
                el.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor">' + ICONS[name] + '</svg><span></span>';
                el.lastChild.textContent = name;
            }
            // A wider space between what the picture does and what leads elsewhere.
            var way = COLOURS[name] === 'way';
            var apart = i > 0 && way !== (COLOURS[list[i - 1][0]] === 'way');
            el.className = (i === at ? 'on ' : '') + (COLOURS[name] || '') + (apart ? ' apart' : '');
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
        page = null;
        if (groups[group].list.indexOf(playing) < 0) group = 0;
        picked = Math.max(0, groups[group].list.indexOf(playing));
        showMenu(true);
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
        hints('keys', (x && canPlay(x) ? [['OK', 'pustiť']] : []).concat([['CH ▲ ▼', 'iný deň'], ['◀', 'kanály']]));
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
            if (on && c && on.start === c.start) return showMenu(false); // it is playing already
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
        var size = big ? 60 : hold > 5000 ? 120 : Math.max(settings.step, hold > 3000 ? 60 : hold > 1200 || !keeper.at ? 30 : 10);
        if (!seekTo) seekFrom = keeper.time();
        var to = keeper.reach((seekTo || seekFrom) + direction * size * 1000);
        if (to.limit === 'forward') {
            // Going live is always allowed. Close behind it that is what ▶ is for; from further back only on purpose.
            if (to.at < now - 90000) toast('Táto stanica púšťa dopredu iba po miesto, ktoré si už videl. Zelené tlačidlo = naživo.');
            else if (to.at < (seekTo || seekFrom) + 2000) to = { at: now, limit: 'live' };
        }
        seekTo = to.at;
        buttons = null;
        showBar();
        clearTimeout(seekTimer);
        seekTimer = setTimeout(finishSeek, 1000);
    }

    // The rows around the picked one. Only those on screen exist: hundreds of logos at once are too much for the TV.
    // The picked one stays in the middle, unless the list begins or ends sooner.
    function place(list, at, key, make, fill) {
        var keep = {};
        var scroll = Math.max(0, Math.min(at * ROW - 424, list.length * ROW - 968));
        for (var i = 0; i < list.length; i++) {
            var top = 56 + i * ROW - scroll;
            if (top <= -ROW || top >= 1080) continue;
            var id = key(list[i]);
            var el = keep[id] = visibleRows[id] || make(list[i]);
            if (!el.parentNode) $('rows').appendChild(el);
            el.style.top = top + 'px';
            el.classList.toggle('on', i === at);
            fill(el, list[i]);
        }
        for (var old in visibleRows) if (!keep[old]) $('rows').removeChild(visibleRows[old]);
        visibleRows = keep;
    }

    function draw() {
        var programmes = column === 'programmes';
        show('brand', !programmes);
        show('pages', !programmes);
        show('remote', !programmes && page === 'keys');
        $('list').classList.toggle('dim', column === 'groups' && !page);
        $('d-playing').textContent = playing ? 'Práve hrá ' + playing.name : '';
        show('d-code', false);
        show('d-tv', false);
        if (programmes) return drawPast();
        drawPages();
        var list = groups[group].list;
        picked = Math.max(0, Math.min(picked, list.length - 1));
        $('cats').innerHTML = '';
        var first = Math.max(0, Math.min(group - 5, groups.length - 10));
        groups.slice(first, first + 10).forEach(function (g, i) {
            var d = document.createElement('div');
            d.textContent = g.name;
            if (first + i === group && !page) d.className = column === 'groups' ? 'on' : 'on dim';
            $('cats').appendChild(d);
        });
        if (page) return drawPage();
        offerCode();
        place(list, picked, function (c) { return group + ':' + c.id; }, row, function (el, channel) {
            var c = current(channel);
            el.querySelector('span').textContent = c.now ? c.now.title : '';
            el.querySelector('i').style.width = c.now ? percent(c.now) + '%' : 0;
            el.querySelector('.f').textContent = favourites.indexOf(channel.id) >= 0 ? '★' : '';
        });

        var channel = list[picked];
        var p = channel ? current(channel) : {};
        $('d-title').textContent = !channel ? 'Zatiaľ žiadne kanály' : p.now ? p.now.title : channel.name;
        $('d-time').textContent = p.now ? hm(p.now.start) + ' – ' + hm(p.now.stop) : '';
        $('d-about').textContent = !channel ? 'Žltým tlačidlom si kanál pridáš medzi obľúbené.' : p.now ? p.now.about : '';
        $('d-next').textContent = p.next ? 'Potom ' + hm(p.next.start) + ': ' + p.next.title : '';
        hints('keys', column === 'groups' ? [['▲ ▼', 'vybrať'], ['OK', 'otvoriť'], ['◀', 'nastavenia'], ['Späť', 'ukončiť appku']] :
            [['OK', 'pozerať naživo']].concat(channel && channel.days ? [['▶', 'programy a archív']] : [], [['◀', 'skupiny a nastavenia'], ['Žlté', channel && favourites.indexOf(channel.id) >= 0 ? 'odobrať z obľúbených' : 'pridať k obľúbeným']]));
        needPrograms(list.slice(Math.max(0, picked - 10), picked + 25));
    }

    // The picture goes on in the window of the menu.
    function showMenu(on) {
        show('menu', on);
        player.small(on);
        if (!on) offerCode();
    }

    // ---- pages under the groups: the remote, the settings, about

    var PAGES = [['keys', 'Ovládanie'], ['settings', 'Nastavenia'], ['about', 'O appke']];
    var page = null; // the one on screen instead of the channels
    var pageRow = 0;

    function drawPages() {
        $('pages').innerHTML = '';
        $('pages').classList.toggle('near', column === 'groups' && !page);
        PAGES.forEach(function (p) {
            var d = document.createElement('div');
            d.textContent = p[1];
            if (p[0] === page) d.className = column === 'groups' ? 'on' : 'on dim';
            $('pages').appendChild(d);
        });
    }

    function pageRows() {
        if (page === 'settings') {
            return settings.list.filter(function (s) { return s.id === 'log' ? about.helper : s.id === 'report' ? about.shared && !about.helper : s.id === 'finder' ? s.values.length > 1 && settings.ads : s.id !== 'remote' || !remote.none; }).concat({ id: 'out', name: 'Odhlásiť sa', about: 'Appka zabudne účet na tomto televízore. Obľúbené kanály a nastavenia ostanú.' });
        }
        if (page === 'about') {
            var tall = height();
            return [
                { id: 'version', name: 'Verzia', value: update.version + (update.ready() ? ' (' + update.ready() + ' po otvorení)' : '') },
                { id: 'author', name: 'Vytvoril', value: 'PeterLinuxOSS' },
                { id: 'web', name: 'Projekt', value: 'github.com/PeterLinuxOSS/moja-tv' },
                { id: 'tv', name: 'Televízor', value: (/Tizen [\d.]+/.exec(navigator.userAgent) || ['počítač'])[0] },
                { id: 'picture', name: 'Obraz', value: !keeper.playing || !tall ? 'nehrá' : (QUALITY[tall] || '') + ' ' + tall + 'p' },
                { id: 'home', name: 'Počítač doma', value: !about.helper ? 'nenastavený' : log.quiet ? 'denník vypnutý' : log.fine ? 'pripojený' : 'neodpovedá' }
            ];
        }
        return [];
    }

    function pageLine(x) {
        var el = document.createElement('div');
        el.className = 'row set';
        el.innerHTML = '<b></b><div class="values"></div>';
        el.querySelector('b').textContent = x.name;
        return el;
    }

    function drawPage() {
        var list = pageRows();
        pageRow = Math.max(0, Math.min(pageRow, list.length - 1));
        place(list, column === 'page' ? pageRow : -1, function (x) { return page + ':' + x.id; }, pageLine, function (el, x) {
            var box = el.querySelector('.values');
            box.innerHTML = '';
            (x.values || (x.value ? [[null, x.value]] : [])).forEach(function (v) {
                var chip = document.createElement('span');
                chip.textContent = v[1];
                if (x.values && settings[x.id] === v[0]) chip.className = 'yes';
                box.appendChild(chip);
            });
        });
        var x = column === 'page' && list[pageRow];
        var title = PAGES.filter(function (p) { return p[0] === page; })[0][1];
        $('d-title').textContent = page === 'settings' && x ? x.name : page === 'about' ? 'Moja TV' : title;
        $('d-time').textContent = '';
        $('d-about').textContent = page === 'settings' ? (x ? x.about : 'Obraz, pretáčanie, reklamy a účet.') :
            page === 'about' ? 'Neoficiálna appka pre TeatrO a flexiTV. Vznikla doma, aby sa televízia dala pozerať bez zasekávania. S prevádzkovateľom služby nemá nič spoločné.' :
            'Stačí si pamätať jedno: OK ukáže možnosti a urobí to, čo je zvýraznené. Späť ťa vždy vráti o krok.';
        $('d-next').textContent = '';
        offerCode();
        if (x && x.id === 'remote' && settings.remote) {
            $('d-about').textContent = remote.paired() ? 'Home Assistant je spojený s týmto televízorom. Vypnutím sa spojenie zruší.' : 'V Home Assistante pridaj integráciu Moja TV a napíš do nej:';
            show('d-code', !!remote.code);
            $('d-address').textContent = remote.address || '';
            $('d-number').textContent = (remote.code || '').replace(/^(...)/, '$1 ');
        }
        if (x && x.id === 'report' && reporting()) {
            $('d-about').textContent = x.about;
            show('d-tv', true);
            $('d-tv').querySelector('b').textContent = load('tv', '').replace(/^(...)/, '$1 ');
            $('d-next').textContent = log.fine ? '✓ Odoslané' : log.due() ? 'Odosielam…' : load('hello', '') ? '✓ Ohlásené, zatiaľ bez chyby.' : 'Zatiaľ nebolo čo poslať.';
        }
        hints('keys', x ? [['OK', x.id === 'out' ? 'odhlásiť' : 'zmeniť'], ['▲ ▼', 'vybrať'], ['◀', 'naspäť']] :
            (page === 'settings' ? [['OK', 'otvoriť nastavenia']] : []).concat([['▲ ▼', 'vybrať'], ['◀', 'skupiny'], ['Späť', 'ukončiť appku']]));
    }

    function pageKey(k) {
        var list = pageRows();
        var x = list[pageRow];
        if (k === KEY.UP || k === KEY.DOWN) pageRow = (pageRow + (k === KEY.UP ? -1 : 1) + list.length) % list.length;
        else if (k === KEY.LEFT || k === KEY.BACK || k === KEY.ESC) column = 'groups';
        else if (k === KEY.OK && x.id === 'out') return question('Odhlásiť sa na tomto televízore?', 'Odhlásiť', 'Nie', signOut, null, 1);
        else if (k === KEY.OK && x.id === 'remote' && settings.remote && remote.paired()) {
            return question('Odpojiť Home Assistant?', 'Odpojiť', 'Nie', function () {
                settings.next('remote');
                changed('remote');
                draw();
            }, null, 1);
        } else if ((k === KEY.OK || k === KEY.RIGHT && (x.id !== 'remote' || !settings.remote)) && x.values) {
            settings.next(x.id);
            changed(x.id);
        } else return;
        draw();
    }

    function changed(id) {
        log.step('set ' + id + ' ' + settings[id]);
        if (id === 'report') {
            localStorage.removeItem('tv');
            localStorage.removeItem('hello');
            save('told', TOLD); // it is written beside the switch
        }
        if (id === 'log' || id === 'report') startLog();
        if (id === 'report' && settings.report) log.write('reports switched on, ' + ((/Tizen [\d.]+/.exec(navigator.userAgent) || ['computer'])[0]));
        if (id === 'finder') breaks = {}; // the other one looks from the beginning
        if (id === 'ads' || id === 'finder') needBreaks();
        if (id === 'remote') {
            if (settings.remote) remote.start();
            else {
                remote.stop();
                remote.forget();
            }
        }
        if (id === 'quality') {
            keeper.any = settings.quality === 'auto';
            // The stream that plays was opened with the old choice.
            if (keeper.playing && !keeper.paused) keeper.at ? keeper.goOn(keeper.time()) : keeper.play(playing);
        }
    }

    function menuKey(k) {
        if (column === 'programmes') return pastKey(k);
        if (column === 'page') return pageKey(k);
        var list = groups[group].list;
        if (column === 'groups' && k !== KEY.BACK && k !== KEY.ESC) {
            if (k === KEY.UP || k === KEY.DOWN) {
                // The groups and the pages below them are one column.
                var names = PAGES.map(function (p) { return p[0]; });
                var all = groups.length + PAGES.length;
                var to = ((page ? groups.length + names.indexOf(page) : group) + (k === KEY.UP ? -1 : 1) + all) % all;
                page = to < groups.length ? null : names[to - groups.length];
                pageRow = 0;
                if (!page) {
                    group = to;
                    picked = Math.max(0, groups[group].list.indexOf(playing));
                }
            } else if (k === KEY.RIGHT || k === KEY.OK) {
                if (page && page !== 'settings') return; // only to be read
                column = page ? 'page' : 'channels';
            } else if (k === KEY.LEFT) {
                // Straight to the settings and back, without walking through all the groups.
                page = page ? null : 'settings';
                pageRow = 0;
            } else return;
            return draw();
        }
        if (k === KEY.UP || k === KEY.DOWN) {
            if (list.length) picked = (picked + (k === KEY.UP ? -1 : 1) + list.length) % list.length;
        } else if (k === KEY.UP_CH || k === KEY.PGUP) picked = Math.max(0, picked - 8);
        else if (k === KEY.DOWN_CH || k === KEY.PGDN) picked = Math.min(list.length - 1, picked + 8);
        else if (k === KEY.LEFT) column = 'groups';
        else if (k === KEY.RIGHT) {
            if (list[picked] && !list[picked].days) return toast('Tento kanál nemá archív.');
            return openPast(list[picked]);
        } else if (k === KEY.OK) {
            if (!list[picked]) return;
            if (list[picked] === playing && keeper.current === 'playing' && !keeper.at) return showMenu(false);
            return watch(list[picked]);
        } else if ((k === KEY.YELLOW || k === KEY.F4) && list[picked]) {
            var at = favourites.indexOf(list[picked].id);
            if (at < 0) favourites.push(list[picked].id);
            else favourites.splice(at, 1);
            save('favourites', favourites);
            updateFavourites();
        } else if (k === KEY.BACK || k === KEY.ESC) return leave();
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
        } else if (k === KEY.OK && at < 0) {
            ev.preventDefault();
            order[0].focus();
        } else if (k === KEY.OK && document.activeElement === $('keep')) {
            ev.preventDefault();
            $('keep').classList.toggle('yes');
        } else if (k === 65376 || k === 65385) document.activeElement.blur(), order[Math.max(0, at)].focus(); // the TV's keyboard closed
        else if (k === KEY.BACK) leave();
    }

    var answer = null;

    // Two buttons: ◀ ▶ picks, OK does it. Back is always the second one. first: the one lit at the beginning.
    function question(text, yes, no, onYes, onNo, first, more) {
        answer = { acts: [onYes, onNo], at: first || 0 };
        $('leave-text').textContent = text;
        $('leave-more').textContent = more || '';
        $('leave-buttons').innerHTML = '';
        [yes, no].forEach(function (name) {
            var b = document.createElement('b');
            b.textContent = name;
            $('leave-buttons').appendChild(b);
        });
        lightAnswer();
        show('leave', true);
    }

    function lightAnswer() {
        [].forEach.call($('leave-buttons').children, function (b, i) { b.className = i === answer.at ? 'on' : ''; });
    }

    function questionKey(k) {
        var back = k === KEY.BACK || k === KEY.ESC;
        if (k === KEY.LEFT || k === KEY.RIGHT) {
            answer.at = k === KEY.LEFT ? 0 : 1;
            return lightAnswer();
        }
        if (k !== KEY.OK && !back) return;
        var act = answer.acts[back ? 1 : answer.at];
        show('leave', false);
        if (act) act();
    }

    function exit() {
        keeper.stop();
        remote.stop();
        if (window.tizen) setTimeout(function () { tizen.application.getCurrentApplication().exit(); }, 300);
    }

    function leave() {
        question('Ukončiť Moja TV?', 'Ukončiť', 'Pozerať ďalej', exit, function () {
            // Staying means going on watching: the list goes away as well.
            if (!shown('menu')) return;
            showMenu(false);
            if (keeper.current === 'ended' || keeper.current === 'noarchive') watch(playing);
        });
    }

    // ---- nobody is watching

    var lastKey = Date.now();
    var asleep = false;

    function checkIdle() {
        var quiet = Date.now() - lastKey;
        if (!settings.idle || !keeper.playing || shown('leave') || quiet < settings.idle * 3600000) return;
        question('Ešte pozeráš?', 'Vypnúť', 'Pozerám ďalej', exit, null, 1);
        setTimeout(function () { if (Date.now() - lastKey > quiet) sleep(); }, 60000);
    }

    function sleep() {
        log.write('nobody is watching, stopped');
        show('leave', false);
        showMenu(false);
        hideBar();
        asleep = true;
        keeper.stop();
        notice('Prehrávanie je zastavené', 'Stlač ktorékoľvek tlačidlo a pozeraj ďalej.', true);
    }

    function goOnWatching() {
        asleep = false;
        var begun = keeper.at && keeper.begun;
        keeper.play(playing, keeper.at, keeper.at && keeper.furthest);
        keeper.begun = begun || null;
    }

    // ---- remote control from Home Assistant

    var remote = createRemote({
        load: load, save: save, api: api, state: remoteState, act: remoteAct,
        channels: function () { return channels; },
        onChange: function (paired) {
            if (paired) {
                log.write('remote control paired');
                toast('Home Assistant je spojený.');
            }
            if (shown('menu')) draw();
        },
        onRefused: function () {
            log.write('remote control: a wrong code');
            toast('Home Assistant poslal zlý kód. Opíš ten, čo je teraz na obrazovke.');
        }
    });
    if (settings.remote) remote.start();

    function pushRemote() { if (settings.remote) remote.push().catch(function () {}); }

    // The code is on the screen, and valid, only while its row in the settings is picked.
    function offerCode() {
        var x = shown('menu') && page === 'settings' && column === 'page' && pageRows()[pageRow];
        remote.pair(x && x.id === 'remote' && settings.remote && !remote.paired());
    }

    function remoteState() {
        if (!playing || shown('signin')) return { state: 'signin' };
        needPrograms([playing]);
        var live = !keeper.at && !keeper.paused;
        var at = keeper.time();
        var p = current(playing, live ? null : at).now;
        var name = keeper.current;
        return {
            state: asleep ? 'idle' : keeper.paused ? 'paused' : name === 'playing' ? 'playing' : /opening|retrying|gathering/.test(name) ? 'buffering' : 'idle',
            channel: playing.id, live: live, at: Math.round(at), archive: !!playing.days,
            title: p ? p.title : '', start: p ? p.start : 0, stop: p ? p.stop : 0,
            height: keeper.playing ? height() : 0,
            // Breaks are looked for only in recordings; null: not known.
            ad: live || !settings.ads || !AD_STATIONS.test(playing.name) ? null : !!breaksBetween(at, at + 1)[0]
        };
    }

    // The same as the buttons, with the same limits. Returns why it cannot be done.
    function remoteAct(name, value) {
        if (!playing || shown('signin')) return 'Appka čaká na prihlásenie.';
        log.step('remote ' + name);
        lastKey = Date.now();
        if (shown('leave')) questionKey(KEY.BACK);
        if (name === 'exit') {
            setTimeout(exit, 300); // the answer first
            return;
        }
        var past = keeper.at || keeper.paused;
        if (asleep) {
            if (name === 'play') return goOnWatching();
            if (name === 'pause') return;
            if (name === 'skip' || name === 'seek' || name === 'next') return 'Nič nehrá.';
            asleep = false;
        }
        if (name === 'channel') {
            if (!byId[value]) return 'Taký kanál tu nie je.';
            watch(byId[value]);
        } else if (name === 'up' || name === 'down') step(name === 'up' ? 1 : -1);
        else if (name === 'play') {
            keeper.resume();
            keeper.retryNow();
        } else if (name === 'pause') {
            if (!keeper.playing && !keeper.paused) return 'Obraz ešte nebeží.';
            keeper.pause();
        } else if (name === 'live') {
            if (past || keeper.current !== 'playing') watch(playing);
        } else if (name === 'start') {
            if (!playing.days) return 'Tento kanál nemá archív.';
            if (!keeper.archive && !current(playing, keeper.at).now) return 'K tomuto kanálu nie je program.';
            fromStart();
        } else if (name === 'next') {
            if (!past) return 'Ide sa naživo, ďalší program ešte nezačal.';
            nextProgramme();
        } else if (name === 'skip') {
            if (shown('menu')) showMenu(false);
            fillSkip();
            if (!skipTo && !skipLive) return 'Teraz nejde reklama, ktorá sa dá pretočiť.';
            buttons = null;
            skipBreak();
        } else if (name === 'seek') {
            if (!playing.days && !keeper.at) return 'Tento kanál nemá archív.';
            if (keeper.at && !keeper.archive && !keeper.paused) return 'Obraz sa ešte načítava.';
            var to = keeper.reach(value);
            if (to.limit === 'forward' && to.at < Date.now() - 90000) return 'Táto stanica púšťa dopredu iba po miesto, ktoré si už videl.';
            cancelSeek();
            keeper.seek(to.limit === 'forward' ? Date.now() : value);
            if (!shown('menu')) showBar();
        }
    }

    document.addEventListener('keydown', function (ev) {
        var k = ev.keyCode;
        if (shown('leave')) {
            ev.preventDefault();
            lastKey = Date.now();
            return questionKey(k);
        }
        if (shown('signin')) return signInKey(ev, k); // never into the log: here the password is typed
        log.step(KEY_NAMES[k] || (k >= 48 && k <= 57 ? 'digit' : 'key ' + k));
        ev.preventDefault();
        lastKey = Date.now();
        if (asleep) return goOnWatching();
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
        if ((skipTo || skipLive) && k === KEY.OK && !keeper.paused) return skipBreak();
        var past = keeper.at || keeper.paused;
        if (k >= 48 && k <= 57) digit(k - 48);
        else if (k === KEY.UP || k === KEY.DOWN) openButtons(); // channels have a key of their own
        else if (k === KEY.UP_CH || k === KEY.PGUP) step(1);
        else if (k === KEY.DOWN_CH || k === KEY.PGDN) step(-1);
        else if (k === KEY.LEFT || k === KEY.REWIND) seekBy(-1, k === KEY.REWIND);
        else if (!past && (k === KEY.RIGHT || k === KEY.FORWARD)) openButtons();
        else if (k === KEY.RIGHT || k === KEY.FORWARD) seekBy(1, k === KEY.FORWARD);
        else if ((k === KEY.GREEN || k === KEY.F3 || k === KEY.STOP) && (keeper.at || keeper.paused)) watch(playing);
        else if (k === KEY.OK && keeper.paused) keeper.resume();
        else if (k === KEY.OK) {
            // One meaning everywhere: it shows what can be done; the next one does what is lit.
            keeper.retryNow();
            openButtons();
        } else if (k === KEY.INFO) showBar();
        else if (k === KEY.PLAYPAUSE) pause();
        else if (k === KEY.PLAY) keeper.resume();
        else if (k === KEY.PAUSE || k === KEY.STOP) keeper.pause();
        else if (k === KEY.BACK || k === KEY.ESC) keeper.at ? openMenu(true) : openMenu();
    });

    // Leaving the app or turning the TV off ends the stream; coming back opens a new one.
    document.addEventListener('visibilitychange', function () {
        log.write(document.hidden ? 'app put away' : 'app is back');
        if (document.hidden) remote.stop();
        else if (update.ready() && settings.update) {
            keepPlace();
            return location.replace('start.html');
        }
        else if (settings.remote) remote.start();
        if (document.hidden) keeper.stop();
        else if (playing && !shown('signin')) goOnWatching();
    });
    window.addEventListener('online', function () { keeper.retryNow(); });

    setInterval(function () {
        if (shown('bar')) fillBar();
        fillSkip();
        pushRemote();
    }, 1000);
    setInterval(keepPlace, 3000);
    setInterval(function () {
        if (shown('menu')) draw();
        needBreaks();
        checkIdle();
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

    // ---- new versions

    function lookForUpdate() {
        if (!settings.update) return;
        update.look().then(function (v) {
            if (v) log.write('version ' + v + ' is ready');
        }, function (e) { log.write('update: ' + (e.message || e)); });
    }
    setTimeout(lookForUpdate, 60000);
    setInterval(lookForUpdate, 6 * 3600000);

    notice('Spúšťam…');
    startService().then(function (r) {
        about.version = r.version;
        about.helper = r.helper;
        about.shared = r.shared;
        startLog();
        setTimeout(tell, 8000);
        settings.only('finder', (r.shared ? ['shared'] : []).concat(r.helper ? ['home'] : [], 'tv'));
        if (load('version', r.version) !== r.version) setTimeout(toast, 6000, 'Appka je aktualizovaná na verziu ' + r.version + '.');
        save('version', r.version);
        log.write('app started, version ' + r.version + ', ' + (/Tizen [\d.]+/.exec(navigator.userAgent) || ['computer'])[0]);
        if (!account && !r.signedIn) return signIn();
        return (r.signedIn ? Promise.resolve() : api('login', account).catch(function (e) {
            if (e.code === 'BADLOGIN') throw e;
        })).then(begin);
    }).catch(function (e) {
        if (e.code === 'BADLOGIN') return signIn('Nesprávny e-mail alebo heslo.');
        if (update.giveUp()) return;
        notice('Appka sa nespustila', 'Zavri ju a otvor znova. (' + e.message + ')');
    });
})();
