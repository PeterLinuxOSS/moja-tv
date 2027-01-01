// The keeper alone, with a clock of its own: hours pass in no time.
const Keeper = require('../app/js/keeper.js'), assert = require('assert');
const HOUR = 3600e3, MIN = 60e3, T0 = Date.UTC(2026, 11, 31, 12);
function world(options) {
    const w = { now: T0, timers: [], log: [], states: [], open: new Set(), n: 0, skip: true, pos: 0, on: false, end: Infinity, stop: 3 * HOUR, ...options };
    const player = w.player = { patient: true, open(u, at) { w.pos = at || 0; w.on = true; w.black = false; w.last = w.air && w.k.archive ? w.now - 15e3 - w.k.archive.start : Infinity; w.log.push('open'); }, close() { w.on = false; w.black = true; }, pause() { w.on = false; }, resume() { w.on = true; }, seek(ms) { w.pos = ms; w.on = true; w.log.push('seek'); }, position: () => w.pos };
    const api = (name, b) => {
        if (name === 'why') return Promise.resolve({ text: 'x' });
        w.log.push(name);
        if (name === 'expire') { w.open.delete(b.id); return Promise.resolve({}); }
        if (name === 'extend') return Promise.resolve({ end: w.now + 900e3 });
        const id = 's' + ++w.n; w.open.add(id);
        const s = { id, url: 'x', now: w.now, end: w.now + 900e3 };
        if (name === 'archive' && w.fail && b.aside) { w.open.delete(id); return Promise.reject(Object.assign(new Error('x'), { code: 'NOARCHIVE' })); }
        w.most = Math.max(w.most || 0, w.open.size);
        if (name === 'archive') { const start = Math.floor((b.at - T0) / (2 * HOUR)) * 2 * HOUR + T0; Object.assign(s, { whole: !!b.whole && w.whole, start, stop: start + 2 * HOUR + 15 * MIN, skip: w.skip, grace: 60, pause: 300 }); }
        return Promise.resolve(s);
    };
    w.k = new Keeper({ api, player, crossAt: w.crossAt, now: () => w.now, onState: s => w.states.push(s.name), setTimeout: (f, ms) => { const t = { f, at: w.now + ms }; w.timers.push(t); return t; }, clearTimeout: t => { w.timers = w.timers.filter(x => x !== t); } });
    w.settle = async () => { for (let i = 0; i < 12; i++) await null; };
    w.run = async ms => { // half a second at a time
        for (const until = w.now + ms; w.now < until;) {
            w.now += 500; await w.settle();
            if (w.on) { if (w.pos >= Math.min(w.end, w.last || Infinity)) { w.on = false; player.onEnded(); } else { w.pos += 500; player.onProgress(); } }
            w.timers.filter(t => t.at <= w.now).forEach(t => { if (w.timers.includes(t)) { w.timers = w.timers.filter(x => x !== t); t.f(); } });
            await w.settle();
        }
    };
    return w;
}
const ch = { id: 1, days: 14 }, tests = {
    'a jump back during an outage counts, one forward waits': async () => { const w = world({ skip: false }); w.k.play(ch, T0 - 4 * HOUR); await w.run(5 * MIN); const t = w.k.time(); w.player.onProblem('x'); w.k.seek(t + 10 * MIN); assert.ok(Math.abs(w.k.at - t) < 1000); w.k.seek(t - 2 * MIN); await w.run(3000); assert.ok(w.on); assert.ok(Math.abs(w.k.time() - t + 2 * MIN) < 5000); assert.equal(w.k.reach(t + MIN).limit, 'forward'); },
    'a programme watched to its end starts over, one left in the middle goes on': async () => { const kept = {}; const w = world(); w.k.programmeEnd = (c, start) => start + 2 * HOUR; w.k.places = { get: k => kept[k], set: (k, v) => { kept[k] = v; } }; w.k.play(ch, T0 - 4 * HOUR); await w.run(119 * MIN); w.k.play(ch); await w.run(5000); w.k.play(ch, T0 - 4 * HOUR, null, true); await w.run(3000); assert.ok(w.k.time() < T0 - 4 * HOUR + MIN); await w.run(40 * MIN); w.k.play(ch); await w.run(3000); w.k.play(ch, T0 - 4 * HOUR, null, true); await w.run(3000); assert.ok(w.k.time() > T0 - 4 * HOUR + 39 * MIN); },
    'a slow jump is given time': async () => { const w = world(); w.k.play(ch, T0 - 4 * HOUR); await w.run(5 * MIN); w.k.seek(w.k.time() - MIN); w.on = false; await w.run(18e3); assert.equal(w.n, 1); w.on = true; await w.run(3000); assert.equal(w.n, 1); assert.equal(w.k.current, 'playing'); },
    'a jump out of a pause keeps playing': async () => { const w = world(); w.k.play(ch, T0 - 4 * HOUR); await w.run(5 * MIN); w.k.pause(); await w.run(10e3); w.k.seek(w.k.time() + 60e3); const a = w.k.time(); await w.run(20 * MIN); assert.ok(w.on); assert.ok(Math.abs(w.k.time() - a - 20 * MIN) < 5000); assert.equal(w.open.size, 1); },
    'a jump after a long pause goes where it should': async () => { const w = world(); w.k.play(ch, T0 - 4 * HOUR); await w.run(5 * MIN); w.k.pause(); await w.run(30 * MIN); assert.equal(w.open.size, 0); const p = w.k.time(); w.k.seek(p + 120e3); await w.run(5000); assert.ok(w.on); assert.ok(Math.abs(w.k.time() - p - 125e3) < 3000); },
    'the limit holds after a long pause': async () => { const w = world({ skip: false }); w.k.play(ch, T0 - 4 * HOUR); await w.run(5 * MIN); w.k.pause(); await w.run(30 * MIN); const p = w.k.time(); assert.equal(w.k.reach(p + 60e3).limit, 'forward'); w.k.resume(); await w.run(5000); assert.equal(w.k.reach(w.k.time() + 60e3).limit, 'forward'); },
    'a second jump while opening does not lift the limit': async () => { const w = world({ skip: false }); w.k.play(ch, T0 - 4 * HOUR); await w.run(5 * MIN); const t = w.k.time(); w.k.seek(t - 100e3); w.k.seek(t - 120e3); await w.run(3000); assert.equal(w.k.reach(t + 60e3).limit, 'forward'); assert.equal(w.k.reach(t - 10e3).limit, null); },
    'live paused: a jump counts from the picture on screen': async () => { const w = world(); w.k.play(ch); await w.run(MIN); w.k.pause(); const p = w.k.time(); await w.run(3 * MIN); assert.equal(w.k.time(), p); w.k.seek(w.k.time() - 30e3); await w.run(3000); assert.ok(Math.abs(w.k.time() - p + 30e3) < 5000); },
    'the picture stays standing through a long pause, without a viewer at the platform': async () => {
        for (const at of [T0 - 4 * HOUR, T0 - 30 * MIN, undefined]) { const w = world(); w.k.play(ch, at); await w.run(5 * MIN); w.k.pause(); const p = w.k.time(); await w.run(40 * MIN); assert.equal(w.open.size, 0); assert.equal(w.black, false); assert.equal(w.k.time(), p);
            w.k.player.onEnded(); w.k.player.onProblem('PLAYER_ERROR_CONNECTION_FAILED'); w.k.player.onBuffering(); w.k.player.onProgress(); await w.run(MIN); assert.equal(w.open.size, 0); assert.ok(w.k.paused); assert.equal(w.k.time(), p);
            w.k.resume(); await w.run(5000); assert.ok(w.on); assert.equal(w.open.size, 1); assert.ok(Math.abs(w.k.time() - p) < 6000); w.k.pause(); await w.run(20 * MIN); w.k.stop(); assert.equal(w.black, true); assert.equal(w.open.size, 0); }
    },
    'live paused for long goes on where it stood': async () => { const w = world(); w.k.play(ch); await w.run(MIN); w.k.pause(); const p = w.k.time(); await w.run(40 * MIN); w.k.resume(); await w.run(3000); assert.ok(Math.abs(w.k.time() - p) < 5000); },
    'a recording shorter than it says moves on': async () => { const w = world({ end: 60 * MIN }); w.k.play(ch, T0 - 4 * HOUR); await w.run(62 * MIN); assert.ok(w.states.includes('ended')); assert.ok(w.log.filter(x => x === 'archive').length < 5); },
    'a programme on air: a jump past the copy opens a new one': async () => { const w = world(); w.now = T0 + HOUR; w.k.play(ch, T0 + 30 * MIN); await w.run(12 * MIN); const n = w.n; w.k.seek(T0 + 65 * MIN); await w.run(3000); assert.equal(w.n, n + 1); assert.ok(Math.abs(w.k.time() - T0 - 65 * MIN) < 5000); w.k.seek(T0 + 40 * MIN); await w.run(3000); assert.equal(w.n, n + 1); },
    'half a minute behind: ends live, not in one opening after another': async () => { const w = world({ air: true }); w.now = T0 + HOUR; w.k.play(ch); await w.run(MIN); w.k.seek(w.k.time() - 30e3); await w.run(3000); assert.ok(w.k.at); await w.run(3 * MIN); assert.ok(!w.k.at && w.k.current === 'playing'); assert.equal(w.n, 3); },
    'some minutes behind: opened again where it ended, nothing left out': async () => { const w = world({ air: true }); w.now = T0 + HOUR; w.k.play(ch, T0 + 55 * MIN); await w.run(30 * MIN); assert.ok(w.k.at); assert.ok(w.k.time() > T0 + 84 * MIN); assert.ok(w.n < 10, 'opened ' + w.n); },
    'gathering data is not taken for a dead stream': async () => { const w = world(); w.k.play(ch); await w.run(MIN); w.on = false; w.player.onBuffering(); await w.run(15e3); assert.equal(w.n, 1); assert.equal(w.k.current, 'gathering'); w.on = true; await w.run(5000); assert.equal(w.n, 1); assert.equal(w.k.current, 'playing'); },
    'gathering that leads nowhere opens it anew': async () => { const w = world(); w.k.play(ch); await w.run(MIN); w.on = false; w.player.onBuffering(); await w.run(24e3); assert.equal(w.n, 2); await w.run(3000); assert.equal(w.k.current, 'playing'); },
    'a dead stream without a word is opened anew soon': async () => { const w = world(); w.k.play(ch); await w.run(MIN); w.on = false; await w.run(10e3); assert.equal(w.n, 2); },
    'a jump or a switch while gathering': async () => { const w = world(); w.k.play(ch, T0 - 4 * HOUR); await w.run(MIN); w.on = false; w.player.onBuffering(); await w.run(2000); w.k.seek(w.k.time() - 30e3); await w.run(5000); assert.equal(w.k.current, 'playing'); w.on = false; w.player.onBuffering(); await w.run(1000); w.k.play(ch); await w.run(5000); assert.equal(w.k.current, 'playing'); assert.equal(w.open.size, 1); },
    'a line too weak for the best picture': async () => { const w = world(); w.k.play(ch); await w.run(MIN); for (let i = 0; i < 3; i++) { w.on = false; w.player.onBuffering(); await w.run(3000); w.on = true; await w.run(3000); } assert.ok(w.k.anyUntil > w.now); assert.equal(w.k.current, 'playing'); },
    'a recording on air goes on past the place where it ended at opening': async () => { const w = world({ whole: true }); w.now = T0 + HOUR; w.k.play(ch, T0 + 57 * MIN); await w.run(30 * MIN); assert.equal(w.n, 1); assert.ok(w.k.time() > T0 + 86 * MIN); w.k.seek(w.k.time() + MIN); await w.run(3000); assert.equal(w.n, 1); },
    'a TV that cannot do that gets the copy that ends': async () => { const w = world({ whole: true }); w.now = T0 + HOUR; w.k.play(ch, T0 + 57 * MIN); await w.run(2.5 * MIN); const t = w.k.at; w.player.onProblem('PLAYER_ERROR_CONNECTION_FAILED'); await w.run(5000); assert.equal(w.k.current, 'playing'); assert.ok(!w.k.archive.whole); assert.ok(Math.abs(w.k.at - t) < 8000); },
    'one fault after minutes past the opening: goes on the same way': async () => { const w = world({ whole: true }); w.now = T0 + HOUR; w.k.play(ch, T0 + 57 * MIN); await w.run(12 * MIN); const t = w.k.at; w.player.onProblem('PLAYER_ERROR_CONNECTION_FAILED'); await w.run(5000); assert.equal(w.k.current, 'playing'); assert.ok(w.k.archive.whole); assert.ok(Math.abs(w.k.at - t) < 8000); await w.run(20 * MIN); assert.equal(w.n, 2); },
    'faults again and again: in parts for ten minutes, then the good way': async () => { const w = world({ whole: true }); w.now = T0 + HOUR; w.k.play(ch, T0 + 57 * MIN); await w.run(12 * MIN); w.player.onProblem('x'); await w.run(MIN); w.k.at = w.k.archive.now; w.player.onProblem('x'); await w.run(5000); assert.ok(!w.k.archive.whole); await w.run(11 * MIN); w.k.play(ch, w.now - 3 * MIN); await w.run(5000); assert.ok(w.k.archive.whole); },
    'the next recording is taken over in the break, not in the middle of the film': async () => {
        const w = world({ crossAt: (c, a) => a.start + 2 * HOUR + 4 * MIN }); w.k.play(ch, T0 - 4 * HOUR + 115 * MIN); await w.run(8 * MIN); assert.equal(w.n, 1); const before = w.k.time(); await w.run(2 * MIN);
        assert.equal(w.n, 2); assert.equal(w.k.archive.start, T0 - 2 * HOUR); assert.ok(Math.abs(w.k.time() - before - 2 * MIN) < 5000); assert.equal(w.open.size, 1); assert.equal(w.most, 2); assert.ok(!w.states.includes('ended')); assert.equal(w.states.filter(s => s === 'opening').length, 1); assert.equal(w.k.current, 'playing');
        await w.run(3 * HOUR); assert.ok(w.open.size === 1 && w.k.current === 'playing');
    },
    'the next one is not there: this one plays to its end': async () => { const w = world({ fail: true, end: 135 * MIN, crossAt: (c, a) => a.start + 2 * HOUR }); w.k.play(ch, T0 - 4 * HOUR + 119 * MIN); await w.run(15 * MIN); assert.equal(w.log.filter(x => x === 'archive').length, 2); assert.equal(w.k.archive.start, T0 - 4 * HOUR); await w.run(2 * MIN); assert.ok(w.states.includes('ended')); },
    'a pause or a jump back while the next one is being opened': async () => {
        for (const what of ['pause', 'seek']) { const w = world({ crossAt: (c, a) => a.start + 2 * HOUR }); w.k.play(ch, T0 - 4 * HOUR + 119 * MIN); await w.run(50e3); const api = w.k.api; let go; w.k.api = (n, b) => b.aside ? new Promise(r => { go = () => api(n, b).then(r); }) : api(n, b); await w.run(20e3); assert.ok(go);
            if (what === 'pause') w.k.pause(); else w.k.seek(w.k.time() - 10 * MIN); w.k.api = api; go(); await w.settle(); assert.equal(w.open.size, 1, what); assert.equal(w.k.archive.start, T0 - 4 * HOUR); if (what === 'pause') w.k.resume(); await w.run(12 * MIN); assert.equal(w.k.archive.start, T0 - 2 * HOUR); assert.equal(w.open.size, 1); }
    },
    'the next one does not start: opened again at the same place': async () => { const w = world({ crossAt: (c, a) => a.start + 2 * HOUR }); w.k.play(ch, T0 - 4 * HOUR + 119 * MIN); await w.run(50e3); const open = w.player.open; let n = 0; w.player.open = (u, at) => { if (n++) open(u, at); }; await w.run(20e3); const t = w.k.at; await w.run(20e3); assert.equal(w.k.current, 'playing'); assert.ok(w.k.time() >= t && w.k.time() - t < 25e3); assert.equal(w.open.size, 1); },
    'a jump past the change goes straight into the next recording, with one wait': async () => {
        for (const paused of [false, true]) { const w = world({ crossAt: (c, a) => a.start + 2 * HOUR }); w.k.play(ch, T0 - 4 * HOUR + 110 * MIN); await w.run(MIN); if (paused) w.k.pause(); const to = T0 - 2 * HOUR + 3 * MIN; w.k.seek(to, true); assert.equal(w.k.time(), to); await w.run(2000);
            assert.equal(w.k.archive.start, T0 - 2 * HOUR); assert.ok(Math.abs(w.k.time() - to) < 3000); assert.equal(w.log.filter(x => x === 'open').length, 2); await w.run(5 * MIN); assert.equal(w.log.filter(x => x === 'open').length, 2); assert.equal(w.n, 2); assert.equal(w.open.size, 1); assert.equal(w.k.current, 'playing'); assert.ok(Math.abs(w.k.time() - to - 5 * MIN) < 5000); }
    },
    'the same without a next recording: a jump in this one': async () => { const w = world({ fail: true, crossAt: (c, a) => a.start + 2 * HOUR }); w.k.play(ch, T0 - 4 * HOUR + 110 * MIN); await w.run(MIN); const to = T0 - 2 * HOUR + 3 * MIN; w.k.seek(to, true); await w.run(3 * MIN); assert.equal(w.k.archive.start, T0 - 4 * HOUR); assert.ok(Math.abs(w.k.time() - to - 3 * MIN) < 5000); assert.equal(w.n, 2); assert.equal(w.open.size, 1); assert.equal(w.k.current, 'playing'); },
    'changing the mind while the next one is asked for': async () => {
        for (const what of ['back', 'further', 'stop', 'live', 'lost']) { const w = world({ crossAt: (c, a) => a.start + 2 * HOUR }); w.k.play(ch, T0 - 4 * HOUR + 110 * MIN); await w.run(MIN); const api = w.k.api, go = []; w.k.api = (n, b) => b.aside ? new Promise(r => go.push(() => api(n, b).then(r))) : api(n, b);
            w.k.seek(T0 - 2 * HOUR + 3 * MIN, true); await w.run(1000); const to = { back: T0 - 4 * HOUR + 30 * MIN, further: T0 - 2 * HOUR + 6 * MIN, lost: T0 - 2 * HOUR + 3 * MIN }[what]; if (to && what !== 'lost') w.k.seek(to, true); if (what === 'stop') w.k.stop(); if (what === 'live') w.k.play(ch); if (what === 'lost') await w.run(40e3); w.k.api = api; go.forEach(f => f()); await w.run(MIN);
            assert.equal(w.open.size, what === 'stop' ? 0 : 1, what); assert.equal(w.k.current, what === 'stop' ? 'stopped' : 'playing', what); if (what !== 'stop' && to) assert.ok(w.k.time() >= to && w.k.time() - to < 90e3, what + ' ' + (w.k.time() - to)); }
    },
    'a long evening keeps one stream': async () => { const w = world(); w.k.play(ch); await w.run(3 * HOUR); assert.equal(w.n, 1); assert.equal(w.open.size, 1); assert.ok(w.timers.length < 5); },
};
(async () => { let bad = 0; for (const n in tests) try { await tests[n](); console.log('OK  ', n); } catch (e) { bad++; console.log('FAIL', n, e.message.split('\n')[0]); } console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0); })();
