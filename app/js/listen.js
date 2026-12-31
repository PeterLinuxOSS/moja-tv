'use strict';
// Looks for commercial breaks on the TV itself: takes the sound of the recording and of a few more programmes
// of the same station, and compares them (sound.js). Slower than a computer at home, but nothing else is needed.
(function () {
    var FPS = 8000 / 256;
    var AT_ONCE = 10; // pieces, about a minute of sound
    var LINES = 3;
    var NEAR = 36 * 3600e3; // commercials change within days
    var KEEP = 40; // programmes, a megabyte or two each

    // ---- sound out of an MPEG transport stream: the packets of the first sound track in it, as an ADTS file

    function track(data) {
        if (data[0] !== 0x47) return data; // not a transport stream
        var out = new Uint8Array(data.length), size = 0, pid = -1;
        for (var p = 0; p + 188 <= data.length; p += 188) {
            if (data[p] !== 0x47) continue;
            var id = (data[p + 1] & 0x1f) << 8 | data[p + 2];
            var from = p + 4;
            if (data[p + 3] & 0x20) from += 1 + data[p + 4];
            if (!(data[p + 3] & 0x10) || from >= p + 188) continue;
            if (data[p + 1] & 0x40) {
                var pes = data[from] === 0 && data[from + 1] === 0 && data[from + 2] === 1 && (data[from + 3] & 0xe0) === 0xc0;
                if (pid < 0 && pes) pid = id;
                if (id !== pid) continue;
                if (pes) from += 9 + data[from + 8];
            }
            if (id !== pid || from >= p + 188) continue;
            out.set(data.subarray(from, p + 188), size);
            size += p + 188 - from;
        }
        return out.subarray(0, size);
    }

    function joined(parts) {
        var size = parts.reduce(function (n, p) { return n + p.length; }, 0), at = 0, out = new Uint8Array(size);
        parts.forEach(function (p) {
            out.set(p, at);
            at += p.length;
        });
        return out;
    }

    // Resolves with samples of one channel, 8000 a second, in the range of 16 bits.
    function decode(data) {
        return new Promise(function (resolve, reject) {
            var Context = window.OfflineAudioContext || window.webkitOfflineAudioContext;
            var both = new Context(1, 1, 8000).decodeAudioData(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), function (sound) {
                var many = sound.numberOfChannels, out = new Float32Array(sound.length);
                for (var c = 0; c < many; c++) {
                    var one = sound.getChannelData(c);
                    for (var i = 0; i < out.length; i++) out[i] += one[i] * 32768 / many;
                }
                resolve(out);
            }, function (e) { reject(new Error('decoding: ' + (e && (e.message || e.name) || 'refused'))); });
            if (both && both.catch) both.catch(function () {}); // newer browsers report it twice
        });
    }

    // ---- the worker

    function createWork() {
        var worker = null, waiting = {}, last = 0;
        return function (message, move) {
            if (!worker) {
                worker = new Worker(URL.createObjectURL(new Blob(['(' + soundWork + ')(self)'], { type: 'text/javascript' })));
                worker.onmessage = function (e) {
                    waiting[e.data.id].resolve(e.data);
                    delete waiting[e.data.id];
                };
                worker.onerror = function (e) {
                    Object.keys(waiting).forEach(function (id) { waiting[id].reject(new Error('worker: ' + e.message)); });
                    waiting = {};
                    worker = null;
                };
            }
            return new Promise(function (resolve, reject) {
                message.id = ++last;
                waiting[last] = { resolve: resolve, reject: reject };
                worker.postMessage(message, move || []);
            });
        };
    }

    // ---- what was heard already: the memory gets better with every programme.
    // Kept on the TV, or only until the app is closed when that is not possible.

    // The key tells enough to choose by, so that the sound itself is read only when needed.
    function describe(key) {
        var x = key.split('|');
        return { key: key, group: x[0], channel: x[1], at: Number(x[2]), saved: Number(x[3]) };
    }

    function createShelf() {
        var memory = {};
        var base = new Promise(function (resolve) {
            try {
                var r = indexedDB.open('sound', 1);
                r.onupgradeneeded = function () { r.result.createObjectStore('programmes'); };
                r.onsuccess = function () { resolve(r.result); };
                r.onerror = function () { resolve(null); };
            } catch (e) {
                resolve(null);
            }
        });
        function read(ask, other) {
            return base.then(function (db) {
                if (!db) return other();
                return new Promise(function (resolve) {
                    var r = ask(db.transaction('programmes').objectStore('programmes'));
                    r.onsuccess = function () { resolve(r.result); };
                    r.onerror = function () { resolve(null); };
                });
            });
        }
        function list() {
            return read(function (s) { return s.getAllKeys(); }, function () { return Object.keys(memory); }).then(function (keys) { return (keys || []).map(describe); });
        }
        return {
            list: list,
            // { prints, read } or nothing
            get: function (key) { return read(function (s) { return s.get(key); }, function () { return memory[key]; }); },
            put: function (group, channel, at, value) {
                var key = [group, channel, at, Date.now()].join('|');
                return Promise.all([base, list()]).then(function (x) {
                    var db = x[0];
                    var rest = [];
                    var gone = x[1].filter(function (o) {
                        var same = o.channel === String(channel) && o.at === at;
                        if (!same) rest.push(o);
                        return same;
                    }).concat(rest.sort(function (a, b) { return b.saved - a.saved; }).slice(KEEP - 1));
                    if (!db) {
                        gone.forEach(function (o) { delete memory[o.key]; });
                        memory[key] = value;
                        return;
                    }
                    return new Promise(function (resolve) {
                        var t = db.transaction('programmes', 'readwrite');
                        gone.forEach(function (o) { t.objectStore('programmes').delete(o.key); });
                        t.objectStore('programmes').put(value, key);
                        t.oncomplete = t.onerror = t.onabort = function () { resolve(); };
                    });
                });
            }
        };
    }

    // o: { api, piece(url or path, own, done), calm(), note(text) }; calm: the picture does not need the line right now
    window.createListener = function (o) {
        var work = createWork(), shelf = createShelf();
        var items = {}; // name -> the recording being searched
        var relay = false; // pieces come through the background part
        var turn = Promise.resolve();
        var silent = 0; // how many times the sound could not be decoded; some TVs may not know how

        function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

        function load(address, path) {
            return new Promise(function (resolve, reject) {
                var x = new XMLHttpRequest();
                x.open('GET', relay ? o.base + path : address);
                if (relay) x.setRequestHeader('X-Moja-TV', '1');
                x.responseType = 'arraybuffer';
                x.timeout = 25000;
                x.onload = function () { resolve(x.status === 200 ? new Uint8Array(x.response) : null); };
                x.ontimeout = function () { resolve(null); };
                x.onerror = function () { reject(new Error('refused')); };
                x.send();
            });
        }

        // One missing piece does not matter.
        function piece(address, path) {
            return load(address, path).catch(function () {
                if (relay) return null;
                return sleep(500).then(function () { return load(address, path); }).catch(function () {
                    relay = true;
                    return load(address, path).then(function (d) {
                        if (d) o.note('sound comes through the background part');
                        else relay = false;
                        return d;
                    }, function () {
                        relay = false;
                        return null;
                    });
                });
            });
        }

        function calm(wanted) {
            if (!wanted()) return Promise.reject(new Error('left'));
            return o.calm() ? Promise.resolve() : sleep(1000).then(function () { return calm(wanted); });
        }

        // Goes on where it ended the last time. p: { prints: [these, half a step later], read }
        function listen(p, r, wanted, spent) {
            function some() {
                var from = p.read, to = Math.min(r.pieces.length, from + AT_ONCE);
                if (from >= to) return;
                var parts = [], next = from, t = Date.now();
                function line() {
                    if (next >= to) return;
                    var n = next++;
                    return piece(r.pieces[n][1], r.path + n).then(function (d) {
                        parts[n - from] = d;
                        return line();
                    });
                }
                return calm(wanted).then(function () {
                    var lines = [];
                    for (var i = 0; i < LINES; i++) lines.push(line());
                    return Promise.all(lines);
                }).then(function () {
                    spent.load += Date.now() - t;
                    t = Date.now();
                    parts = parts.filter(Boolean);
                    // Most of them missing: the viewer left and the address does not work any more.
                    if (to - from - parts.length > (to - from) * 0.1 + 1) throw new Error('pieces are missing');
                    spent.bytes += parts.reduce(function (n, x) { return n + x.length; }, 0);
                    if (!parts.length) return new Float32Array(0);
                    return decode(track(joined(parts))).catch(function (e) {
                        // The last piece may be too short, and one broken piece does not matter either.
                        if (!from || ++spent.broken > 3) throw e;
                        return new Float32Array(0);
                    });
                }).then(function (pcm) {
                    spent.decode += Date.now() - t;
                    return work({ pcm: pcm }, [pcm.buffer]);
                }).then(function (x) {
                    spent.work += x.took;
                    var start = Math.round(r.pieces[from][0] * FPS);
                    var end = Math.round((to < r.pieces.length ? r.pieces[to][0] : r.length) * FPS);
                    p.prints = x.result.map(function (now, i) {
                        var whole = new Uint32Array(end);
                        whole.set(p.prints[i].subarray(0, start));
                        whole.set(now.subarray(0, end - start), start);
                        return whole;
                    });
                    p.read = to;
                    return some();
                });
            }
            return Promise.resolve(some());
        }

        // At night there are other commercials.
        function near(list, at) {
            return list.filter(function (p) {
                var hour = new Date(p.at).getHours();
                return Math.abs(p.at - at) < NEAR && hour >= 7 && hour <= 22;
            }).length;
        }

        // Compares with everything known of the same group of stations, the nearest first; each one only once.
        function compare(it, what, spent) {
            return shelf.list().then(function (all) {
                var list = all.filter(function (p) { return p.group === what.group && !(p.channel === String(what.channel) && p.at === it.start); })
                    .sort(function (a, b) { return Math.abs(a.at - it.start) - Math.abs(b.at - it.start); });
                it.wants = near(list, it.start) < (list.length < 12 ? 5 : 3);
                if (!it.hits || it.hits.length !== it.prints[0].length) {
                    it.hits = new Uint8Array(it.prints[0].length);
                    it.compared = {};
                }
                function add(name, prints, later) {
                    return work({ mine: it.prints, other: prints, later: later, hits: it.hits }).then(function (x) {
                        it.hits = x.result;
                        it.compared[name] = true;
                        spent.work += x.took;
                    });
                }
                return list.reduce(function (before, p) {
                    var name = p.channel + '-' + p.at;
                    return before.then(function () {
                        if (it.compared[name]) return;
                        return shelf.get(p.key).then(function (kept) { return kept && add(name, kept.prints[0], (p.at - it.start) / 1000); });
                    });
                }, it.compared.itself ? Promise.resolve() : add('itself', it.prints[0], 0));
            }).then(function () { return work({ hits: it.hits, stop: (it.stop - it.start) / 1000 }); }).then(function (x) { return x.result; });
        }

        // One more programme of the station. Resolves with false when there is none left.
        function learn(it, what, wanted) {
            var began = Date.now(), spent = { load: 0, decode: 0, work: 0, bytes: 0, broken: 0 };
            return shelf.list().then(function (all) {
                var known = all.filter(function (p) { return p.channel === String(what.channel); }).map(function (p) { return p.at; });
                return o.api('sound', { channel: what.channel, start: it.start, stop: it.stop, epg: what.epg, known: known });
            }).then(function (r) {
                if (r.none) return false;
                if (r.missing) return true;
                var p = { prints: [new Uint32Array(0), new Uint32Array(0)], read: 0 };
                function done() { return o.api('soundDone').catch(function () {}); }
                return listen(p, r, wanted, spent).then(done, function (e) { return done().then(function () { throw e; }); }).then(function () {
                    return shelf.put(what.group, what.channel, r.start, p);
                }).then(function () {
                    report('another programme', r.length, began, spent);
                    return true;
                });
            });
        }

        function report(text, length, began, spent) {
            function s(ms) { return Math.round(ms / 1000); }
            o.note('sound of ' + text + ', ' + s(length * 1000 / 60) + ' min in ' + s(Date.now() - began) + ' s: ' +
                Math.round(spent.bytes / 1e6) + ' MB, load ' + s(spent.load) + ', decode ' + s(spent.decode) + ', prints ' + s(spent.work));
        }

        function step(what, wanted) {
            if (silent > 2) return Promise.resolve({ ads: [], more: false });
            var name = what.channel + '-' + what.start;
            var names = Object.keys(items);
            if (!items[name] && names.length >= 8) delete items[names[0]];
            var it = items[name] = items[name] || { name: name, prints: [new Uint32Array(0), new Uint32Array(0)], read: 0, start: what.start, stop: 0, tries: 0 };
            var began = Date.now(), spent = { load: 0, decode: 0, work: 0, bytes: 0, broken: 0 }, more = true, length = 0;
            return Promise.resolve(it.whole && it.wants ? learn(it, what, wanted) : true).then(function (left) {
                more = left && ++it.tries < 12;
                return o.api('sound', { channel: what.channel, start: what.start, own: true });
            }).then(function (r) {
                if (r.none) return { ads: [], more: false };
                it.start = r.start;
                it.stop = r.stop;
                length = r.length;
                var before = it.read;
                return (it.read ? Promise.resolve([]) : shelf.list()).then(function (all) {
                    var known = all.filter(function (p) { return p.channel === String(what.channel) && p.at === r.start; })[0];
                    return known && shelf.get(known.key);
                }).then(function (kept) {
                    if (kept && kept.read <= r.pieces.length) {
                        it.prints = kept.prints;
                        before = it.read = kept.read;
                    }
                    return listen(it, r, wanted, spent);
                }).then(function () {
                    it.whole = true;
                    if (it.read === before) return;
                    report('the recording', r.length, began, spent);
                    return shelf.put(what.group, what.channel, r.start, { prints: it.prints, read: it.read });
                }).then(function () {
                    spent.work = 0;
                    return compare(it, what, spent);
                }).then(function (breaks) {
                    if (!more || !it.wants) o.note('breaks by sound: ' + breaks.length + ', known programmes: ' + (Object.keys(it.compared).length - 1) + ', compared in ' + spent.work + ' ms');
                    return {
                        ads: breaks.map(function (a) { return [r.start + a[0] * 1000, r.start + a[1] * 1000]; }),
                        until: length > 0 ? r.start + length * 1000 : 0,
                        stop: r.stop,
                        more: more && it.wants
                    };
                });
            }).catch(function (e) {
                if (/^decoding/.test(e.message)) silent++;
                if (e.message !== 'left') o.note('sound: ' + e.message);
                throw e;
            });
        }

        return {
            // One step of the search, the same as api('ads'): each answer is better than the one before, more: ask again.
            // wanted: false once the viewer is elsewhere.
            ask: function (what, wanted) {
                var mine = turn.then(function () { return step(what, wanted); });
                turn = mine.catch(function () {});
                return mine;
            },
            track: track, decode: decode // for tests
        };
    };
})();
