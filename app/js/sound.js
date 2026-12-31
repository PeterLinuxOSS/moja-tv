'use strict';
// Finds commercial breaks by sound: commercials, trailers and jingles are heard again elsewhere, a film is not.
// The same method as in ads/ads.py. It runs in a worker, so it must not use anything from outside of this function.
(function (root) {
    function soundWork(self) {
        var RATE = 8000, HOP = 256, SIZE = 2048, HALF = SIZE / 2;
        var FPS = RATE / HOP; // 31.25 prints a second
        var BLOCK = 96, STEP = BLOCK / 2; // three seconds
        var LONGEST = 720; // no commercial break takes longer
        var RERUN = 240; // commercials are not repeated in the same order for so long
        var GAP = 15, TITLES = 70; // seconds without a gap: the opening or the closing titles of a series

        // ---- one 32-bit number for every 32 ms of sound (Haitsma and Kalker)

        var hann = new Float32Array(SIZE), cos = new Float32Array(HALF), sin = new Float32Array(HALF), order = new Uint16Array(HALF);
        var re = new Float32Array(HALF), im = new Float32Array(HALF);
        var edges = [];
        var i;
        for (i = 0; i < SIZE; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SIZE - 1));
        for (i = 0; i < HALF; i++) {
            cos[i] = Math.cos(2 * Math.PI * i / SIZE);
            sin[i] = Math.sin(2 * Math.PI * i / SIZE);
            for (var b = 0, r = 0; b < 10; b++) if (i & 1 << b) r |= 512 >> b;
            order[i] = r;
        }
        for (i = 0; i < 34; i++) edges.push(Math.round(300 * Math.pow(10, i / 33) / RATE * SIZE));

        // Differences between neighbouring bands of one window. Even samples are the real part, odd ones the imaginary.
        function bands(pcm, at, out) {
            var n, k, half, step, a, b, c, s, tr, ti;
            for (n = 0; n < HALF; n++) {
                k = order[n];
                re[k] = pcm[at + 2 * n] * hann[2 * n];
                im[k] = pcm[at + 2 * n + 1] * hann[2 * n + 1];
            }
            for (half = 1; half < HALF; half *= 2) {
                step = HALF / half; // in the table for SIZE
                for (k = 0; k < half; k++) {
                    c = cos[k * step];
                    s = sin[k * step];
                    for (a = k; a < HALF; a += 2 * half) {
                        b = a + half;
                        tr = re[b] * c + im[b] * s;
                        ti = im[b] * c - re[b] * s;
                        re[b] = re[a] - tr;
                        im[b] = im[a] - ti;
                        re[a] += tr;
                        im[a] += ti;
                    }
                }
            }
            var before = 0;
            for (var e = 0; e < 33; e++) {
                var sum = 0;
                for (k = edges[e] + 1; k <= edges[e + 1]; k++) {
                    var m = HALF - k;
                    var er = (re[k] + re[m]) / 2, ei = (im[k] - im[m]) / 2, or = (im[k] + im[m]) / 2, oi = (re[m] - re[k]) / 2;
                    tr = er + or * cos[k] + oi * sin[k];
                    ti = ei + oi * cos[k] - or * sin[k];
                    sum += tr * tr + ti * ti;
                }
                var level = Math.log(sum + 1e3);
                if (e) out[e - 1] = before - level;
                before = level;
            }
        }

        // pcm: samples in the range of 16 bits
        function prints(pcm) {
            var count = pcm.length < SIZE ? 0 : Math.floor((pcm.length - SIZE) / HOP) + 1;
            var out = new Uint32Array(count), now = new Float64Array(32), last = new Float64Array(32), t;
            for (var n = 0; n < count; n++) {
                bands(pcm, n * HOP, now);
                var bits = 0;
                if (n) for (var j = 0; j < 32; j++) bits = bits << 1 | (now[j] > last[j] ? 1 : 0);
                out[n] = bits;
                t = last;
                last = now;
                now = t;
            }
            return out;
        }

        // ---- where else it is heard

        function ones(x) {
            x -= x >>> 1 & 0x55555555;
            x = (x & 0x33333333) + (x >>> 2 & 0x33333333);
            return Math.imul(x + (x >>> 4) & 0x0f0f0f0f, 0x01010101) >>> 24;
        }

        // Places of every number: at[from[bucket]..from[bucket + 1]] have the same upper bits.
        function index(r) {
            var from = new Uint32Array(65538), at = new Uint32Array(r.length), n;
            for (n = 0; n < r.length; n++) from[(r[n] >>> 16) + 2]++;
            for (n = 2; n < 65538; n++) from[n] += from[n - 1];
            for (n = 0; n < r.length; n++) at[from[(r[n] >>> 16) + 1]++] = n;
            return { from: from, at: at };
        }

        // Marks in hits every print of a recording whose three seconds are somewhere in r at another time: 1, in titles plus 2.
        // rows: the prints, and those half a step later. The same commercial seldom starts at the same fraction of a step.
        // later: by how many seconds r starts after it; recordings overlap and the same moment says nothing.
        function heard(rows, r, later, hits) {
            var ix = index(r), away = later * FPS, found = new Uint32Array(61), places = [], long = {};
            rows.forEach(function (q) {
                for (var x = 0; x < q.length; x += STEP) {
                    var seen = {}, likely = [], n, k, d;
                    for (n = x; n < Math.min(q.length, x + STEP); n++) {
                        var v = q[n];
                        if (v === 0 || v === 0xffffffff) continue;
                        var many = 0;
                        for (k = ix.from[v >>> 16]; k < ix.from[(v >>> 16) + 1] && many <= 60; k++) if (r[ix.at[k]] === v) found[many++] = ix.at[k];
                        if (many > 60) continue;
                        for (k = 0; k < many; k++) {
                            d = found[k] - n;
                            if (Math.abs(d + away) <= 30 * FPS) continue;
                            seen[d] = (seen[d] || 0) + 1;
                            if (seen[d] === 3) likely.push(d);
                        }
                    }
                    var a = Math.max(0, x - BLOCK / 4), z = Math.min(q.length, x + BLOCK * 3 / 4);
                    for (k = 0; k < likely.length; k++) {
                        d = likely[k];
                        if (a + d < 0 || z + d > r.length || z - a < STEP) continue;
                        var wrong = 0;
                        for (n = a; n < z; n++) wrong += ones(q[n] ^ r[n + d]);
                        if (wrong < 10.5 * (z - a)) { // of 32 bits; chance gives 16
                            places.push([a, z, d]);
                            long[d >> 5] = (long[d >> 5] || 0) + STEP;
                        }
                    }
                }
            });
            // A long piece in the same order is the programme shown again, not commercials: nothing there counts.
            var again = new Uint8Array(hits.length), runs = {};
            var rest = places.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).filter(function (p) {
                var y = p[2] >> 5;
                if ((long[y - 1] || 0) + (long[y] || 0) + (long[y + 1] || 0) >= RERUN * FPS) {
                    again.fill(1, p[0], p[1]);
                    return false;
                }
                // The same for shorter pieces, but only those without a gap. An offset at the edge of two boxes belongs to both.
                [y, y + 1].forEach(function (box) {
                    var run = runs[box] = runs[box] || [], last = run[run.length - 1];
                    if (last && p[0] - last[1] <= GAP * FPS) last[1] = Math.max(last[1], p[1]);
                    else run.push([p[0], p[1]]);
                });
                return true;
            });
            function mark(from, to, what) { for (var i = from; i < to; i++) hits[i] |= what; }
            Object.keys(runs).forEach(function (box) {
                runs[box].forEach(function (r) {
                    if (r[1] - r[0] < TITLES * FPS) return;
                    again.fill(1, r[0], r[1]);
                    mark(r[0], r[1], 2);
                });
            });
            rest.forEach(function (p) {
                if (!again[p[0] + p[1] >> 1]) mark(p[0], p[1], 1);
            });
        }

        // ---- breaks, in seconds, from places that were heard elsewhere too

        // stop: where the recording ends. It goes on for 10 or 15 minutes after the programme, by the station.
        // The next programme began on time: its jingles do not belong to the commercials before it.
        function loud(hits, stop) {
            function over(a, b) { return stop > 0 && b - a > 30 && (Math.abs(a - stop + 900) < 30 || Math.abs(a - stop + 600) < 30); }
            var out = [], last = null;
            for (var a = 0, b; a < hits.length; a = b) {
                for (b = a; b < hits.length && (hits[b] & 1) === (hits[a] & 1);) b++;
                if (!(hits[a] & 1) || b - a < 2 * FPS) continue;
                var from = a / FPS, to = b / FPS;
                if (last && from - last.to < 100 && !over(last.to, from)) {
                    last.to = to;
                    last.sure += to - from;
                    last.parts++;
                } else out.push(last = { from: from, to: to, sure: to - from, parts: 1 });
            }
            // Titles are heard at both ends of one episode as well. Whole breaks may be repeated too, but those are longer.
            function titles(x) {
                var a = Math.floor(x.from * FPS), z = Math.floor(x.to * FPS), n = 0;
                for (var i = a; i < z; i++) n += hits[i] >> 1;
                return x.to - x.from < 180 && n > 0.8 * (z - a);
            }
            out = out.filter(function (x) { return x.to - x.from >= 75 && x.parts > 1 && x.sure >= 0.2 * (x.to - x.from) && !titles(x); });
            return out.reduce(function (all, x) {
                var before = all[all.length - 1];
                if (before && x.from - before[1] < 45) before[1] = x.to;
                else all.push([x.from, x.to]);
                return all;
            }, []).filter(function (x) { return x[1] - x[0] <= LONGEST * 1.5; });
        }

        if (!self) return { prints: prints, heard: heard, loud: loud };
        self.onmessage = function (e) {
            var m = e.data;
            var began = Date.now();
            var r;
            if (m.pcm) r = [prints(m.pcm), prints(m.pcm.subarray(HOP / 2))];
            else if (m.mine) heard(m.mine, m.other, m.later, r = m.hits);
            else r = loud(m.hits, m.stop);
            self.postMessage({ id: m.id, result: r, took: Date.now() - began });
        };
        return null;
    }

    if (typeof module !== 'undefined') module.exports = soundWork;
    else root.soundWork = soundWork;
})(this);
