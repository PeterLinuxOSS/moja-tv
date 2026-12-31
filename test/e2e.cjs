const PW = process.env.PW; const { chromium } = require(PW);
const PART = process.argv[2]; const P = { A: 9800, B: 9810, C: 9820, D: 9830, E: 9840, F: 9850 }[PART];
const { mock, stream } = require('./mock.cjs'); const dev = require('../dev.cjs');
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const SHOT = path.join(__dirname, 'shots'); fs.mkdirSync(SHOT, { recursive: true });
(async () => {
    const m = mock(P + 1); let browser, failed = 0;
    require('http').createServer((q, r) => {
        let t = '';
        q.on('data', d => t += d);
        q.on('end', () => { const b = JSON.parse(t); if (q.url === '/note') { m.notes = (m.notes || []).concat(b.lines); return r.end('{}'); } (m.ads = m.ads || []).push(Object.assign({ path: q.url }, b)); const learnt = m.ads.filter(x => x.path === '/learn').length; r.end(JSON.stringify(q.url === '/learn' ? {} : { length: 600, ads: [[120, b.quick ? 240 : 300]], want: b.quick ? 1 : Math.max(0, 2 - learnt) })); });
    }).listen(P + 3, '127.0.0.1');
    dev(P, { base: 'http://127.0.0.1:' + (P + 1), allowed: ['127.0.0.1', 'localhost'], streams: ['127.0.0.1'], insecure: true, ads: /[DF]/.test(PART) && { host: '127.0.0.1', port: P + 3, shortest: 60e3 }, port: P + 2 });
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    try {
        browser = await chromium.launch({ executablePath: process.env.BROWSER_EXE, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
        const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
        const errors = []; page.on('pageerror', e => errors.push(e.stack));
        const text = id => page.locator('#' + id).innerText();
        const vis = id => page.locator('#' + id).isVisible();
        const t = () => page.evaluate(() => document.getElementById('video').currentTime);
        const runs = async (ms = 1500) => { const a = await t(); await sleep(ms); const b = await t(); return b > a && a > 0; };
        const until = async (f, ms, what) => { const s = Date.now(); while (Date.now() - s < ms) { if (await f().catch(() => false)) return ((Date.now() - s) / 1000).toFixed(1) + ' s'; await sleep(200); } await page.screenshot({ path: path.join(SHOT, PART + '-fail.png') }); throw new Error('timeout: ' + what); };
        const plays = (ms, what) => until(async () => !(await vis('notice')) && await runs(700), ms, what);
        const test = async (name, f) => { try { console.log('OK  ', name, await f() || ''); } catch (e) { failed++; console.log('FAIL', name, e.message.split('\n')[0]); } };
        await page.goto(`http://127.0.0.1:${P}/`);
        await test('asks to sign in', () => until(() => vis('signin'), 5000, 'form'));
        await page.screenshot({ path: path.join(SHOT, '1-signin.png') });
        if (PART === 'A') await test('wrong password is told', async () => { await page.fill('#user', 'divak@example.com'); await page.fill('#pass', 'zle'); await page.keyboard.press('Enter'); await until(async () => /Nesprávny/.test(await text('signin-error')), 8000, 'error'); assert.equal(m.logins, 1); });
        await test('signs in and plays by itself', async () => { await page.fill('#user', 'divak@example.com'); await page.fill('#pass', 'heslo&1'); await page.keyboard.press('Enter'); return plays(15000, 'first picture'); });
        await page.screenshot({ path: path.join(SHOT, '2-bar.png') });
        if (PART === 'A') await test('list with programme, adult channels left out', async () => { await page.keyboard.press('Enter'); await until(async () => /Film/.test(await text('d-title')), 5000, 'programme'); assert.match(await text('d-about'), /Opis <b>/); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.screenshot({ path: path.join(SHOT, '3-menu.png') }); assert.ok(!/Erotick/.test(await text('cats'))); const n = await page.evaluate(() => document.querySelectorAll('.row').length); assert.ok(n <= 11); });
        if (PART === 'A') await test('only the best picture, unless the line is too slow', async () => { assert.ok(!m.poor); const ask = async all => { const r = await (await page.request.post(`http://127.0.0.1:${P}/api/session`, { headers: { 'x-moja-tv': '1' }, data: { channel: 1000, all } })).json(); return (await (await page.request.get(new URL(r.url, `http://127.0.0.1:${P}`).href)).text()).split('STREAM-INF').length - 1; }; assert.equal(await ask(false), 1); assert.equal(await ask(true), 2); });
        if (PART === 'A') await test('switches channel, old session ended', async () => { await page.keyboard.press('Enter'); const s = await plays(10000, 'second channel'); assert.match(await text('bar-name'), /Kanál 3/); assert.equal(m.sessions.size, 1); return s; });
        if (PART === 'B') await test('a running session is extended, the picture goes on', async () => { m.short = 101000; await page.keyboard.press('PageUp'); await plays(8000, 'channel'); const n = m.created; await until(async () => m.calls.extendSession > 0, 14000, 'extension'); assert.ok(await runs()); assert.equal(m.created, n); m.short = 0; });
        if (PART === 'B') await test('stream server down 12 s: comes back alone', async () => { m.cdn = 'down'; await until(() => vis('notice'), 40000, 'notice'); await page.screenshot({ path: path.join(SHOT, '4-retry.png') }); await sleep(12000); assert.ok(await vis('notice')); m.cdn = 'ok'; return plays(25000, 'recovery'); });
        if (PART === 'B') await test('stream hangs: comes back alone', async () => { m.cdn = 'hang'; await until(() => vis('notice'), 40000, 'notice'); m.cdn = 'ok'; return plays(25000, 'recovery'); });
        if (PART === 'C') await test('no internet at all 25 s: comes back alone', async () => { m.cdn = 'hang'; m.api = 'down'; await until(async () => /Nejde internet/.test(await text('notice-text')), 60000, 'reason'); await sleep(25000); m.cdn = m.api = 'ok'; return plays(30000, 'recovery'); });
        if (PART === 'A') await test('sign-in expired on the server: renewed silently', async () => { const n = m.logins; m.signedIn.clear(); await page.keyboard.press('PageUp'); const s = await plays(15000, 'after renewal'); assert.equal(m.logins, n + 1); assert.ok(!(await vis('signin'))); return s; });
        if (PART === 'A') await test('service lost the account: signed in again', async () => { await page.request.post(`http://127.0.0.1:${P}/api/logout`, { headers: { 'x-moja-tv': '1' }, data: {} }); await page.keyboard.press('PageUp'); return plays(15000, 'after restart'); });
        if (PART === 'A') await test('unavailable channel does not block others', async () => { await page.keyboard.type('15'); await until(async () => /nie je dostupný/.test(await text('notice-text')), 8000, 'reason'); await page.keyboard.type('12'); return plays(15000, 'other channel'); });
        if (PART === 'A') await test('favourites', async () => { await page.keyboard.press('Enter'); await page.keyboard.press('F4'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowDown'); assert.match(await text('cats'), /Obľúbené/); assert.match(await text('rows'), /Kanál 3/); assert.doesNotMatch(await text('rows'), /Kanál 4/); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); });
        if (PART === 'A') await test('back leads to the list, leaving is offered only from there', async () => { const key = k => page.keyboard.press(k); await until(async () => { if (!(await vis('bar'))) return true; await key('Escape'); }, 3000, 'bar'); await key('Escape'); assert.ok(await vis('menu') && !(await vis('leave'))); await key('Escape'); assert.match(await text('leave'), /Peter TV/); await page.screenshot({ path: path.join(SHOT, '13-leave.png') }); await key('Escape'); assert.ok(!(await vis('menu')) && !(await vis('leave'))); assert.ok(await runs()); });
        if (PART === 'A') await test('pause and resume', async () => { await page.evaluate(() => { const e = new Event('keydown'); e.keyCode = 10252; document.dispatchEvent(e); }); await sleep(500); assert.ok(await vis('paused')); const a = await t(); await sleep(1500); assert.equal(await t(), a); await page.evaluate(() => { const e = new Event('keydown'); e.keyCode = 10252; document.dispatchEvent(e); }); return plays(20000, 'resume'); });
        if (PART === 'A') await test('reload: plays the last channel without signing in', async () => { await page.reload(); const s = await plays(15000, 'start'); assert.match(await text('bar-name'), /Kanál 3/); return s; });
        if (PART === 'A') await test('web pages cannot use the service', async () => { const r = await page.request.post(`http://127.0.0.1:${P + 2}/api/channels`, { data: {} }); assert.equal(r.status(), 403); const o = await page.request.fetch(`http://127.0.0.1:${P + 2}/api/channels`, { method: 'OPTIONS', headers: { origin: 'https://evil.test' } }); assert.equal(o.status(), 403); assert.ok(!o.headers()['access-control-allow-origin']); });
        if (PART === 'A') await test('nothing covers the picture of the TV player', async () => {
            const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
            await tv.addInitScript(() => { const n = () => {}; window.webapis = { avplay: { open: n, setListener(l) { window.L = l; }, setDisplayRect: n, setDisplayMethod: n, prepareAsync(ok) { setTimeout(ok, 50); }, seekTo: n, play() { let t = 0; setInterval(() => window.L.oncurrentplaytime(t += 500), 500); }, stop: n, close: n, pause: n, getState: () => 'PLAYING' } }; });
            await tv.goto(`http://127.0.0.1:${P}/`); // the service is signed in already
            await tv.waitForFunction(() => window.L && document.getElementById('signin').classList.contains('hidden'), null, { timeout: 15000 }); await tv.waitForTimeout(1500);
            const over = await tv.evaluate(() => document.elementsFromPoint(960, 300).filter(e => e.id !== 'tv' && (e.tagName === 'VIDEO' || getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)')).map(e => e.tagName + '#' + e.id));
            await tv.close(); assert.deepEqual(over, []); await page.keyboard.press('PageUp'); await plays(15000, 'the first page again');
        });
        const press = async (k, n = 1) => { for (let i = 0; i < n; i++) await page.keyboard.press(k); };
        // One press at a time, or the steps get bigger.
        const intoBreak = () => until(async () => { await page.waitForTimeout(100); await press('ArrowRight'); return /Reklama do/.test(await text('bar-ad')); }, 15000, 'into the break');
        const choose = name => until(async () => { if ((await page.evaluate(() => document.querySelector('#bar-buttons .on').textContent)) === name) return true; await press('ArrowRight'); }, 4000, name);
        const near = async (want, tol = 6) => { const x = await t(); assert.ok(Math.abs(x - want) < tol, `at ${x.toFixed(1)}, wanted ${want}`); };
        if (PART === 'D') {
            await test('programmes of the channel, older days load on the way', async () => { await press('Enter'); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programme'); assert.match(await text('d-time'), /Dnes/); await press('PageUp'); await until(async () => { if (/Včera/.test(await text('d-time'))) return true; await press('PageUp'); }, 6000, 'yesterday'); await page.screenshot({ path: path.join(SHOT, '5-past.png') }); });
            let title;
            await test('plays an old programme from its start', async () => { while (!/^\s*$/.test(await text('d-next'))) await press('ArrowUp'); title = await text('d-title'); await press('Enter'); await plays(12000, 'archive'); await near(1.5); assert.equal(await text('bar-title'), title); assert.match(await text('bar-when'), /Včera/); await page.screenshot({ path: path.join(SHOT, '6-archive.png') }); });
            await test('breaks are marked on the time line', async () => {
                await until(async () => (await page.$$('#bar-ads i')).length === 1, 5000, 'mark');
                const w = await page.evaluate(() => { const s = document.querySelector('#bar-ads i').style; return [parseFloat(s.left), parseFloat(s.width)]; });
                assert.ok(Math.abs(w[0] - 20) < 1 && w[1] > 19 && w[1] < 31, String(w));
                await until(async () => m.ads.length >= 6, 8000, 'steps'); await sleep(300);
                assert.deepEqual(m.ads.map(x => x.path + (x.quick ? ' quick' : '')), ['/ads quick', '/ads', '/learn', '/ads', '/learn', '/ads']);
                assert.ok(m.ads.every(x => /token=/.test(x.url) && x.group === 'joj')); assert.equal(new Set(m.ads.map(x => x.id)).size, 3);
                assert.equal(m.sessions.size, 1);
                await intoBreak();
                await page.screenshot({ path: path.join(SHOT, '10-ads.png') });
                await press('Escape'); assert.ok(!(await vis('bar')));
            });
            await test('the corner button skips the break', async () => {
                await intoBreak(); await press('Enter'); await until(() => vis('skip'), 4000, 'button');
                assert.match(await text('skip-text'), /Pretočiť reklamu/); await page.screenshot({ path: path.join(SHOT, '11-skip.png') });
                await press('Escape'); assert.ok(await vis('skip')); await page.screenshot({ path: path.join(SHOT, '12-skip.png') });
                await press('Enter'); await sleep(1500); await near(302, 3); assert.ok(!(await vis('skip')) && !(await vis('paused')));
                await press('ArrowDown'); await choose('Od začiatku'); await press('Enter'); await sleep(1200); await near(2, 3);
            });
            await test('a programme goes on where the viewer left it', async () => {
                await intoBreak(); await press('Enter'); await sleep(1500); const x = await t();
                await press('Escape'); if (!(await vis('menu'))) await press('Escape'); await until(async () => /Včera/.test(await text('d-time')), 5000, 'list');
                assert.equal(await text('d-title'), title); const c = m.created; await press('Enter'); await sleep(300); assert.ok(!(await vis('menu'))); assert.equal(m.created, c, 'playing already');
                await press('Escape'); if (!(await vis('menu'))) await press('Escape'); await until(async () => (await text('d-title')) === title, 5000, 'list');
                let n = 0; do { await press('ArrowUp'); n++; } while (!/^\s*$/.test(await text('d-next'))); await press('Enter'); await until(async () => !(await vis('menu')) && (await text('bar-title')) !== title, 5000, 'another'); await plays(12000, 'another');
                await press('Escape'); if (!(await vis('menu'))) await press('Escape'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'list'); await press('ArrowDown', n); assert.equal(await text('d-title'), title); await press('Enter'); await plays(12000, 'again');
                const left = Math.max(...Object.values(m.places)) / 1000; assert.ok(left > x - 1 && left < x + 30, left + ' ' + x); await near(left + 2, 5); assert.match(await text('toast'), /Pokračujem od/);
                await press('ArrowDown'); await choose('Od začiatku'); await press('Enter'); await sleep(1200); await near(2, 3);
            });
            await test('skips forward and back', async () => { let x = await t(); await press('ArrowRight', 4); await sleep(2200); await near(x + 41); await press('ArrowLeft', 2); await sleep(2200); await near(x + 23); assert.equal(m.sessions.size, 1); });
            await test('never before the start', async () => { await press('ArrowLeft', 7); await sleep(2200); await near(1.5); });
            await test('an outage in the archive goes on at the same place', async () => { await press('ArrowRight', 6); await sleep(2200); const x = await t(); m.cdn = 'down'; m.sessions.clear(); await page.evaluate(() => document.getElementById('video').dispatchEvent(new Event('ended'))); await until(() => vis('notice'), 8000, 'notice'); await sleep(2500); m.cdn = 'ok'; const s = await plays(20000, 'recovery'); await near(x + 3, 8); return s; });
            await test('pause keeps the place', async () => { await page.evaluate(() => { const e = new Event('keydown'); e.keyCode = 10252; document.dispatchEvent(e); }); await sleep(300); const x = await t(); assert.ok(await vis('paused')); await sleep(1200); await page.evaluate(() => { const e = new Event('keydown'); e.keyCode = 10252; document.dispatchEvent(e); }); await plays(8000, 'resume'); await near(x + 2); });
            await test('OK jumps at once, back calls the jump off', async () => { let x = await t(); await press('ArrowRight', 5); await press('Enter'); await sleep(500); await near(x + 51); x = await t(); await press('ArrowRight', 5); await press('Escape'); assert.ok(!(await vis('bar'))); await sleep(1500); await near(x + 2); assert.ok(!(await vis('menu'))); await press('ArrowDown'); assert.ok(await vis('bar-buttons')); await press('Escape'); assert.ok(!(await vis('bar')) && !(await vis('menu'))); });
            await test('OK pauses the archive, the bar stays, OK goes on', async () => { await press('Enter'); await sleep(400); assert.ok(await vis('paused')); const x = await t(); await sleep(6000); assert.ok(await vis('bar')); await page.screenshot({ path: path.join(SHOT, '7-paused.png') }); await press('Enter'); await plays(5000, 'resume'); await near(x + 2, 4); });
            await test('buttons: from the start', async () => { await press('ArrowDown'); assert.match(await text('bar-buttons'), /Naživo/); await page.screenshot({ path: path.join(SHOT, '8-buttons.png') }); await press('ArrowLeft'); await press('Enter'); await sleep(1500); await near(2, 3); assert.ok(!(await vis('bar-buttons'))); });
            await test('holding the key gets faster', async () => { const x = await t(); await page.keyboard.down('ArrowRight'); for (let i = 0; i < 24; i++) { await sleep(90); await page.keyboard.down('ArrowRight'); } await page.keyboard.up('ArrowRight'); await page.screenshot({ path: path.join(SHOT, '9-seek.png') }); await sleep(2000); assert.ok(await t() > x + 260, 'only at ' + await t()); });
            await test('the next programme follows by itself', async () => { const title = await text('bar-title'), was = m.archived; await page.evaluate(() => { for (let i = 0; i < 12; i++) { const e = new Event('keydown'); e.keyCode = 417; document.dispatchEvent(e); } }); await until(async () => m.archived === was + 600e3, 20000, 'the next one'); await plays(8000, 'next'); await near(1, 5); assert.notEqual(await text('bar-title'), title); });
            await test('back opens the programmes, green returns to live', async () => { await press('Escape'); if (!(await vis('menu'))) await press('Escape'); assert.ok(await vis('menu')); await until(async () => /Včera|Dnes/.test(await text('d-time')), 5000, 'list'); await press('Escape', 3); assert.ok(!(await vis('menu')) && !(await vis('leave'))); await press('F3'); await plays(8000, 'live'); await press('ArrowRight'); assert.match(await text('bar-when'), /Naživo/); assert.match(await text('bar-buttons'), /Od začiatku/); await press('Escape'); });
        }
        if (PART === 'F') {
            await test('a break can be skipped where other skipping is not allowed', async () => {
                m.forbid = true; m.places = new Proxy({}, { get: () => 130000 });
                await press('Enter'); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes');
                await press('ArrowUp', 3); await sleep(300); await press('Enter'); await plays(12000, 'archive'); await sleep(1500);
                await press('ArrowRight', 3); await sleep(300); assert.match(await text('toast'), /dopredu/); await press('Escape');
                await until(async () => (await vis('skip')) && /2:\d\d/.test(await text('skip-text')), 8000, 'button'); assert.ok((await t()) < 150); await press('Enter'); await sleep(1500); await near(302, 4);
                await press('ArrowRight', 2); await sleep(1700); assert.ok((await t()) < 312, String(await t()));
                m.forbid = false; m.places = {}; await press('Escape'); await press('F3'); await plays(8000, 'live'); await press('Escape');
            });
            await test('OK in the row of buttons skips the break, never jumps to the start', async () => {
                const on = () => page.evaluate(() => document.querySelector('#bar-buttons .on').textContent);
                await press('Enter'); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 6); await sleep(300); await press('Enter'); await plays(12000, 'archive');
                await intoBreak(); await press('Enter'); await until(() => vis('skip'), 6000, 'corner'); await press('ArrowDown'); await sleep(200);
                assert.equal(await on(), 'Pretočiť reklamu'); assert.ok(!(await vis('skip')), 'two meanings of OK'); await page.screenshot({ path: path.join(SHOT, '11-break-buttons.png') });
                await press('Enter'); await sleep(1500); await near(302, 4);
                await press('ArrowLeft'); await sleep(1700); await press('ArrowDown'); await sleep(200); assert.equal(await on(), 'Pretočiť reklamu'); await until(async () => (await on()) === 'Pauza', 9000, 'the break ended');
                await press('ArrowLeft'); assert.equal(await on(), 'Od začiatku'); await press('Escape'); await press('F3'); await plays(8000, 'live'); await press('Escape');
            });
            await test('another channel, a restart: the programme still goes on where it was left', async () => {
                m.places = new Proxy({}, { set: () => true }); // the platform remembers nothing
                const open = async () => { await press('Enter'); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 5); await sleep(300); const n = await text('d-title'); await press('Enter'); await plays(12000, 'archive'); return n; };
                const name = await open(); await near(1.5); await intoBreak(); await press('Enter'); await sleep(7000); const x = await t(); assert.ok(x > 120);
                await press('PageDown'); await plays(10000, 'another'); await press('PageUp'); await plays(10000, 'back'); assert.match(await text('bar-when'), /Naživo/);
                assert.equal(await open(), name); await near(x + 1, 5); await sleep(6000); const y = await t();
                await page.reload(); await plays(15000, 'start'); await until(async () => !(await vis('bar')), 12000, 'bar gone');
                assert.equal(await open(), name); await near(y + 1, 6);
            });
            await test('breaks of the next programme are known while the recording before still plays', async () => {
                m.half = true; m.ads = []; m.most = 0; await page.reload(); await plays(15000, 'start'); await until(async () => !(await vis('bar')), 12000, 'bar gone');
                await press('Enter'); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 9); await sleep(300);
                const first = await text('d-title'); await press('Enter'); await plays(12000, 'archive'); await until(async () => m.ads.length > 0, 5000, 'first question'); const start = m.ads[0].at;
                await intoBreak(); await press('Enter'); await until(async () => (await vis('skip')) && /[12]:\d\d/.test(await text('skip-text')), 8000, 'button'); await sleep(3000);
                await press('Enter'); await sleep(1500); await near(302, 4); await press('ArrowDown'); await until(async () => (await text('bar-title')) !== first, 5000, 'the next one');
                await until(async () => { const w = await page.evaluate(() => [...document.querySelectorAll('#bar-ads i')].map(x => parseFloat(x.style.left))); return w.length === 1 && Math.abs(w[0] - 40) < 1; }, 12000, 'its mark');
                assert.ok(m.ads.some(x => x.path === '/ads' && x.at === start + 300e3), 'asked'); assert.ok((await t()) < 330); assert.ok(m.most <= 2, 'sessions ' + m.most);
                m.start = start;
            });
            await test('its beginning and the programme after it', async () => {
                const at = () => page.evaluate(() => document.getElementById('bar-start').textContent), hm = x => new Date(x).toLocaleTimeString('sk').slice(0, -3);
                await press('ArrowLeft'); await press('Enter'); await until(async () => m.archived === m.start + 300e3, 5000, 'opened'); await plays(8000, 'from its start'); await near(3, 5);
                await until(async () => (await at()) === hm(m.start + 300e3), 3000, 'its bar');
                await press('ArrowDown'); await press('ArrowRight'); await press('Enter'); await until(async () => m.archived === m.start + 600e3, 5000, 'opened the next'); await plays(8000, 'the next'); await near(3, 5);
                await press('Escape'); m.half = false;
            });
        }
        if (PART === 'E') {
            await test('live goes back in time and returns to live', async () => { await press('ArrowLeft', 2); await sleep(400); assert.match(await text('bar-when'), /Dnes/); assert.match(await text('bar-time'), /−1 min/); await plays(10000, 'rewound'); await near((Date.now() - 80e3 - m.archived) / 1000 + 1, 8); await press('ArrowRight', 3); await sleep(1700); await plays(5000, 'forward'); await near((Date.now() - 50e3 - m.archived) / 1000 + 1, 9); const n = m.created; const x = await t(), b = Date.now(); await until(async () => m.created > n, 75000, 'the end of the copy'); await plays(6000, 'going on'); assert.equal(m.created, n + 1); assert.match(await text('bar-when'), /Dnes/); await near((Date.now() - 50e3 - m.archived) / 1000 + 1, 12); await press('ArrowRight', 4); await sleep(1500); await plays(10000, 'live again'); assert.match(await text('bar-when'), /Naživo/); });
            await test('a station that forbids skipping forward', async () => { await press('ArrowUp'); await plays(8000, 'Kanál 2'); await press('Enter'); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programme'); await until(async () => { await press('ArrowUp'); return /^\s*$/.test(await text('d-next')) && await page.evaluate(() => !document.querySelector('.row.on .line').offsetHeight); }, 5000, 'an older one'); await press('Enter'); await plays(10000, 'archive'); assert.match(await text('toast'), /Prvých/); await sleep(1500); const x = await t(); await press('ArrowRight', 5); await sleep(2000); assert.match(await text('toast'), /dopredu/); await near(x + 2.5, 5); });
            await test('a programme missing in the archive is told', async () => { m.noArchive = true; await press('Escape'); if (!(await vis('menu'))) await press('Escape'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programme'); do await press('ArrowUp'); while (!/^\s*$/.test(await text('d-next'))); await press('Enter'); await until(async () => /nie je v archíve/.test(await text('toast')), 5000, 'message'); assert.ok(await vis('menu')); m.noArchive = false; });
            await test('a channel without an archive', async () => { await press('Escape', 3); await page.keyboard.type('13'); await until(async () => /Kanál 4/.test(await text('bar-name')), 5000, 'channel'); await plays(8000, 'live'); const n = m.calls.getRecordingOnChannelAtTime; await press('ArrowLeft'); assert.match(await text('toast'), /nemá archív/); assert.equal(m.calls.getRecordingOnChannelAtTime, n); });
        }
        await test('never more than 2 sessions, none left behind', async () => { await sleep(500); assert.ok(m.max <= 2, 'max ' + m.max); assert.equal(m.sessions.size, 1); assert.equal(m.serials.size, 1); return `max ${m.max}, open ${m.sessions.size}, created ${m.created}`; });
        await test('no script errors', async () => assert.deepEqual(errors, []));
        console.log('calls', JSON.stringify(m.calls));
    } catch (e) { failed++; console.log('CRASH', e.message); }
    if (browser) await browser.close(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
})();
