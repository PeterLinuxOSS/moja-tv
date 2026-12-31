// The log alone, with a clock of its own.
const Log = require('../app/js/log.js'), assert = require('assert');
const settle = async () => { for (let i = 0; i < 10; i++) await null; };
function world() {
    const w = { now: 1e12, timers: [], got: [], up: true, off: false };
    w.log = new Log({ now: () => w.now, setTimeout: (f, ms) => w.timers.push({ f, at: w.now + ms }), send: l => w.up ? (w.got.push(...l), Promise.resolve({ off: w.off })) : Promise.reject(new Error('down')) });
    w.run = async ms => { for (const end = w.now + ms; w.now < end;) { w.now += 500; const due = w.timers.filter(t => t.at <= w.now); w.timers = w.timers.filter(t => t.at > w.now); due.forEach(t => t.f()); await settle(); } };
    return w;
}
const tests = {
    'lines arrive in order, with the time': async () => { const w = world(); w.log.write('one'); w.log.write('two'); await w.run(5000); assert.deepEqual(w.got.map(l => l.slice(9)), ['one', 'two']); assert.match(w.got[0], /^\d\d:\d\d:\d\d one$/); },
    'an outage at home loses nothing': async () => { const w = world(); w.up = false; for (let i = 0; i < 50; i++) w.log.write('line ' + i); await w.run(120e3); assert.equal(w.got.length, 0); w.up = true; await w.run(60e3); assert.deepEqual(w.got.map(l => l.slice(9)), Array.from({ length: 50 }, (_, i) => 'line ' + i)); },
    'a long outage keeps the newest and says how many are gone': async () => { const w = world(); w.up = false; for (let i = 0; i < 350; i++) { w.log.write('line ' + i); await w.run(1000); } w.up = true; await w.run(120e3); assert.match(w.got[w.got.length - 1], /line 349$/); const gone = w.got.map(l => /^\((\d+) older/.exec(l)).filter(Boolean).reduce((s, m) => s + Number(m[1]), 0); assert.equal(w.got.filter(l => /line/.test(l) && !/older/.test(l)).length + gone, 350); },
    'the same again and again is only counted': async () => { const w = world(); for (let i = 0; i < 90; i++) { w.log.write('same'); await w.run(1000); } assert.equal(w.got.length, 2); assert.match(w.got[1], /\+59 before/); },
    'no addresses, mails or keys': async () => { const w = world(); w.log.write('bad https://cdn.x.sk/a.m3u8?token=abc and jan@firma.sk and 0123456789abcdef0123456789abcdef PLAYER_ERROR_CONNECTION_FAILED'); await w.run(5000); assert.equal(w.got[0].slice(9), 'bad (address) and (mail) and (key) PLAYER_ERROR_CONNECTION_FAILED'); },
    'without a computer at home nothing is kept': async () => { const w = world(); w.off = true; w.log.write('one'); await w.run(5000); w.log.write('two'); w.log.step('OK'); assert.equal(w.log.lines.length, 0); assert.equal(w.log.steps(), ''); },
    'failed calls in a row make one line': async () => { const w = world(); for (let i = 0; i < 9; i++) w.log.write('api day NET after ' + i + ' ms'); await w.run(5000); assert.equal(w.got.length, 1); },
    'the last steps': async () => { const w = world(); for (let i = 0; i < 12; i++) w.log.step('LEFT'); w.now += 3000; w.log.step('OK'); assert.equal(w.log.steps(), 'LEFT x12 3s, OK 0s'); }
};
(async () => { let bad = 0; for (const n in tests) try { await tests[n](); console.log('OK  ', n); } catch (e) { bad++; console.log('FAIL', n, e.message.split('\n').slice(0, 6).join(' ')); } console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0); })();
