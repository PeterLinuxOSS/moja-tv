// Random keys and random outages; afterwards the app has to play again by itself. node fuzz.cjs <seeds>
const { mock, stream } = require('./mock.cjs'), fs = require('fs'), path = require('path'), http = require('http');
const SECONDS = +process.env.SECONDS || 55;
async function one(seed, slot, browser) {
    let x = seed * 7919 + 1; const rnd = n => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor(x / 65536) % n; }, pick = l => l[rnd(l.length)];
    const P = 9900 + slot * 5, m = mock(P + 1), bad = [], keys = []; m.half = rnd(2) === 0; m.forbid = rnd(2) === 0; m.ads = []; const ev = m.events = [], T0 = Date.now(), S = m.sessions, set = S.set.bind(S), del = S.delete.bind(S); S.set = (k, v) => { ev.push(`${Date.now() - T0} +${k}`); return set(k, v); }; S.delete = k => { if (S.has(k)) ev.push(`${Date.now() - T0} -${k}`); return del(k); };
    http.createServer((q, r) => { let t = ''; q.on('data', d => t += d); q.on('end', () => { const b = JSON.parse(t); if (q.url === '/note') { m.notes = (m.notes || []).concat(b.lines); return r.end('{}'); } m.ads.push(q.url); setTimeout(() => r.end(JSON.stringify(q.url === '/learn' ? {} : { length: 600, ads: [[120, b.quick ? 240 : 300]], want: b.quick ? 1 : 0 })), 300); }); }).listen(P + 3, '127.0.0.1');
    require('../dev.cjs')(P, { base: `http://127.0.0.1:${P + 1}`, allowed: ['127.0.0.1', 'localhost'], streams: ['127.0.0.1'], insecure: true, ads: { host: '127.0.0.1', port: P + 3, shortest: 60e3 }, port: P + 2 });
    const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(); page.on('pageerror', e => bad.push('script error: ' + e.stack.split('\n').slice(0, 2).join(' ')));
    if (process.env.TV) await page.addInitScript(require('./avplay.cjs'), seed); // as on the TV
    const sleep = ms => new Promise(r => setTimeout(r, ms)), start = Date.now();
    const see = () => page.evaluate(() => { const v = i => !document.getElementById(i).classList.contains('hidden'), t = i => document.getElementById(i).textContent, c = window.__v || document.getElementById('video'); return { menu: v('menu'), bar: v('bar'), leave: v('leave'), notice: v('notice') && t('notice'), paused: v('paused'), skip: v('skip'), signin: v('signin'), at: c.currentTime, title: t('bar-title'), from: t('bar-start'), to: t('bar-stop'), time: t('bar-time'), when: t('bar-when'), marks: [...document.querySelectorAll('#bar-ads i')].map(i => [parseFloat(i.style.left), parseFloat(i.style.width)]) }; });
    const press = async k => { keys.push(k); if (keys.length > 60) keys.shift(); await page.keyboard.press(k); };
    const fail = async w => { bad.push(`${w} | half ${m.half} forbid ${m.forbid} | ${JSON.stringify(await see())} | ${keys.slice(-25).join(' ')} | notes: ${(m.notes || []).slice(-6).join(' / ')} | ${ev.slice(-14).join(' ')} now ${Date.now() - T0}`); await page.screenshot({ path: path.join(__dirname, `shots/fuzz-${seed}.png`) }); };
    await page.goto(`http://127.0.0.1:${P}/`); await sleep(1200); await page.fill('#user', 'divak@example.com'); await page.fill('#pass', 'heslo&1'); await page.keyboard.press('Enter'); await sleep(3000);
    let rounds = 0; const K = ['ArrowLeft', 'ArrowLeft', 'ArrowRight', 'ArrowRight', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'Enter', 'Enter', 'Enter', 'Escape', 'Escape', 'PageUp', 'PageDown', 'F3', '1', '3'];
    while (Date.now() - start < SECONDS * 1000 && bad.length < 4) {
        rounds++; const fault = pick(['', '', 'cdn down', 'cdn hang', 'api down', 'api hang', 'signed out', 'hidden']); keys.push('[' + (fault || 'calm') + ']');
        for (let i = 0, n = 8 + rnd(14); i < n; i++) {
            if (i === 4 && fault) { if (fault === 'signed out') m.signedIn.clear(); else if (fault !== 'hidden') m[fault.split(' ')[0]] = fault.split(' ')[1]; else { await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(400); await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); } }
            const s = await see(); let k = pick(K); if (s.leave && k === 'Enter') k = 'Escape'; // leaving is not what is tested
            await press(k); if (k.startsWith('Arrow') && rnd(5) === 0) for (let j = 0; j < 6; j++) await press(k); await sleep(pick([20, 60, 150, 400, 900, 1600]));
        }
        m.cdn = 'ok'; m.api = 'ok'; m.max = 0;
        for (let i = 0; i < 8; i++) { const s = await see(); if (!s.menu && !s.bar && !s.leave) break; await press('Escape'); await sleep(120); }
        let s = await see(); if (s.menu || s.leave) { await fail('Back does not close what is open'); continue; }
        if (s.paused) { await press('Enter'); await sleep(300); }
        const t0 = Date.now(); let ok = false;
        while (Date.now() - t0 < (process.env.TV ? 40000 : 26000)) { const a = await see(); if (a.signin) break; if (a.paused) await press('Enter'); await sleep(700); const b = await see(); if (b.at > a.at && !b.notice) { ok = true; break; } }
        if (!ok && /nie je dostupný/.test((await see()).notice)) { await press('PageUp'); continue; } // the stand-in never gives this channel
        if (!ok) { await fail('does not play again'); continue; }
        await sleep(900); if (m.sessions.size !== 1) { for (let i = 0; i < 22 && m.sessions.size !== 1; i++) await sleep(1000); if (m.sessions.size !== 1) await fail(m.sessions.size + ' streams open'); }
        await press('F1'); s = await see(); if (!s.bar) { await press('ArrowDown'); await sleep(200); s = await see(); }
        if (/^\d+:\d+:\d+/.test(s.time)) { const n = t => t.split(':').reduce((a, b, i) => a + b * [3600, 60, 1][i], 0), a = n(s.from), late = x => x + (x < a - 43200 ? 86400 : 0), at = late(n(s.time)), b = late(n(s.to)); if (s.from && (at < a - 1 || at > b + 61)) await fail('the bar shows another programme'); if (Math.abs(at) && s.marks.some(q => q[0] < -.1 || q[0] + q[1] > 100.1)) await fail('a mark off the line'); }
        await press('Escape');
    }
    await sleep(3000); const notes = m.notes || [];
    if (!notes.some(l => /picture in \d+ ms/.test(l))) bad.push('the log is empty');
    for (const l of notes) if (/SCRIPT|PROMISE/.test(l) || /heslo|divak|token=|https?:/.test(l)) bad.push('in the log: ' + l);
    if (process.env.NOTES) console.log(notes.slice(0, +process.env.NOTES).join('\n'));
    const refused = await page.evaluate(() => window.__refused); if (refused && Object.keys(refused).length) console.log(`seed ${seed} refused calls: ${JSON.stringify(refused)}`);
    return { seed, rounds, bad };
}
(async () => {
    if (process.argv[3]) { // one run in a process of its own, the service keeps its state in the module
        const browser = await require(process.env.PW).chromium.launch({ executablePath: process.env.BROWSER_EXE, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
        const r = await one(+process.argv[2], +process.argv[3] - 1, browser).catch(e => ({ seed: process.argv[2], rounds: 0, bad: ['crash ' + e.message.split('\n')[0]] }));
        console.log(`seed ${r.seed}: ${r.rounds} rounds, ${r.bad.length ? r.bad.length + ' problems' : 'fine'}`); r.bad.forEach(b => console.log('   ' + b));
        await browser.close(); process.exit(r.bad.length ? 1 : 0);
    }
    const seeds = (process.argv[2] || '1,2,3,4,5').split(','), ff = stream(); while (!fs.existsSync(path.join(__dirname, 'hls/live.m3u8'))) await new Promise(r => setTimeout(r, 200)); await new Promise(r => setTimeout(r, 4000));
    const codes = await Promise.all(seeds.map((s, i) => new Promise(done => { const c = require('child_process').spawn(process.execPath, ['--no-deprecation', __filename, s, String(i + 1)], { stdio: 'inherit' }); c.on('close', done); })));
    ff.kill(); process.exit(codes.some(Boolean) ? 1 : 0);
})();
