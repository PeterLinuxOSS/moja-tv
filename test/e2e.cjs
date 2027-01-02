const PW = process.env.PW; const { chromium } = require(PW);
const PART = process.argv[2]; const P = { A: 9800, B: 9810, C: 9820, D: 9830, E: 9840, F: 9850, G: 9860, H: 9870, I: 9880, J: 9890, K: 9900, L: 9910, M: 9920, N: 9930, O: 9940 }[PART];
const { mock, stream, BREAK } = require('./mock.cjs'); const dev = require('../dev.cjs');
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const SHOT = path.join(__dirname, 'shots'); fs.mkdirSync(SHOT, { recursive: true });
(async () => {
    const m = mock(P + 1); let browser, failed = 0;
    require('http').createServer((q, r) => {
        let t = '';
        q.on('data', d => t += d);
        q.on('end', () => { const b = JSON.parse(t); if (q.url === '/note') { m.notes = (m.notes || []).concat(b.lines); return r.end('{}'); } (m.ads = m.ads || []).push(Object.assign({ path: q.url }, b)); const learnt = m.ads.filter(x => x.path === '/learn').length; r.end(JSON.stringify(q.url === '/learn' ? {} : m.onAir ? { length: (Date.now() - b.at) / 1000 - 15, ads: [[(m.onAir - b.at) / 1000, m.breakEnd ? (m.breakEnd - b.at) / 1000 : (Date.now() - b.at) / 1000 - 15]], want: 0 } : { length: 600, ads: [[120, b.quick ? 240 : 300]], want: b.quick ? 1 : Math.max(0, 2 - learnt) })); });
    }).listen(P + 3, '127.0.0.1');
    dev(P, { base: 'http://127.0.0.1:' + (P + 1), allowed: ['127.0.0.1', 'localhost'], streams: ['127.0.0.1'], insecure: true, shared: /[MN]/.test(PART) && 'http://127.0.0.1:' + (P + 5), ads: /[DFGHIKM]/.test(PART) && { host: '127.0.0.1', port: P + 3, shortest: 60e3 }, shortest: 60e3, remote: PART === 'K' && { host: '127.0.0.1', port: P + 4 }, phone: PART === 'J' && { host: '127.0.0.1', port: P + 4 }, port: P + 2 });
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
        // Opened again long after: live.
        const anew = async () => { await page.evaluate(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k !== 'where') set.call(this, k, v); }; localStorage.removeItem('where'); }); await page.reload(); };
        const plays = (ms, what) => until(async () => !(await vis('notice')) && await runs(700), ms, what);
        const test = async (name, f) => { try { console.log('OK  ', name, await f() || ''); } catch (e) { failed++; console.log('FAIL', name, e.message.split('\n')[0]); } };
        // Back leads to the list, first it puts away the bar.
        const list = () => until(async () => { if (await vis('menu')) return true; await page.keyboard.press('Escape'); }, 4000, 'the list');
        await page.goto(`http://127.0.0.1:${P}/`);
        await test('asks to sign in', () => until(() => vis('signin'), 5000, 'form'));
        await page.screenshot({ path: path.join(SHOT, '1-signin.png') });
        if (PART === 'J') {
            const ask = () => new Promise(r => { const q = require('http').request({ host: '127.0.0.1', port: P + 2, path: '/api/phone', method: 'POST', headers: { 'X-Moja-TV': '1' } }, a => { let t = ''; a.on('data', d => t += d); a.on('end', () => r(JSON.parse(t))); }); q.end('{}'); });
            const phone = await browser.newPage({ viewport: { width: 390, height: 780 } }); phone.on('pageerror', e => errors.push(e.stack));
            const send = async (u, p) => { await phone.fill('#u', u); await phone.fill('#p', p); await phone.click('#b'); };
            await test('a QR code, and the keyboard stays away', async () => { await until(() => vis('phone'), 4000, 'code'); assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BODY'); await page.screenshot({ path: path.join(SHOT, '17-phone.png') }); });
            await test('a wrong password from the phone is told on the TV', async () => { const u = (await ask()).url; assert.match(u, /^http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{32}$/); await phone.goto(u); await phone.screenshot({ path: path.join(SHOT, '18-phone-page.png') }); await send('divak@example.com', 'zlé'); await until(async () => /Odoslané/.test(await phone.innerText('#say')), 4000, 'sent'); await until(async () => /Nesprávny/.test(await text('signin-error')), 8000, 'told'); assert.ok(await vis('phone')); });
            await test('the right one signs in, the page is gone', async () => { await send('divak@example.com', 'heslo&1'); await plays(15000, 'picture'); assert.ok(!(await vis('signin'))); await assert.rejects(fetch(`http://127.0.0.1:${P + 4}/`)); });
            await test('no script errors', () => assert.deepEqual(errors, []));
            await browser.close(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
        }
        if (PART === 'A') await test('wrong password is told', async () => { await page.fill('#user', 'divak@example.com'); await page.fill('#pass', 'zle'); await page.keyboard.press('Enter'); await until(async () => /Nesprávny/.test(await text('signin-error')), 8000, 'error'); assert.equal(m.logins, 1); });
        await test('signs in and plays by itself', async () => { await page.fill('#user', 'divak@example.com'); await page.fill('#pass', 'heslo&1'); await page.keyboard.press('Enter'); return plays(15000, 'first picture'); });
        await page.screenshot({ path: path.join(SHOT, '2-bar.png') });
        if (PART === 'A') await test('list with programme, adult channels left out', async () => { await list(); await until(async () => /Film/.test(await text('d-title')), 5000, 'programme'); assert.match(await text('d-about'), /Opis <b>/); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.screenshot({ path: path.join(SHOT, '3-menu.png') }); assert.ok(!/Erotick/.test(await text('cats'))); const n = await page.evaluate(() => document.querySelectorAll('.row').length); assert.ok(n <= 11); });
        if (PART === 'A') await test('only the best picture, unless the line is too slow', async () => { assert.ok(!m.poor); const ask = async all => { const r = await (await page.request.post(`http://127.0.0.1:${P}/api/session`, { headers: { 'x-moja-tv': '1' }, data: { channel: 1000, all } })).json(); return (await (await page.request.get(new URL(r.url, `http://127.0.0.1:${P}`).href)).text()).split('STREAM-INF').length - 1; }; assert.equal(await ask(false), 1); assert.equal(await ask(true), 2); });
        if (PART === 'A') await test('switches channel, old session ended', async () => { await page.keyboard.press('Enter'); const s = await plays(10000, 'second channel'); assert.match(await text('bar-name'), /Kanál 3/); assert.equal(m.sessions.size, 1); return s; });
        if (PART === 'B') await test('a running session is extended, the picture goes on', async () => { m.short = 101000; await page.keyboard.press('PageUp'); await plays(8000, 'channel'); const n = m.created; await until(async () => m.calls.extendSession > 0, 14000, 'extension'); assert.ok(await runs()); assert.equal(m.created, n); m.short = 0; });
        if (PART === 'B') await test('stream server down 12 s: comes back alone', async () => { m.cdn = 'down'; await until(() => vis('notice'), 40000, 'notice'); await page.screenshot({ path: path.join(SHOT, '4-retry.png') }); await sleep(12000); assert.ok(await vis('notice')); m.cdn = 'ok'; return plays(25000, 'recovery'); });
        if (PART === 'B') await test('stream hangs: comes back alone', async () => { m.cdn = 'hang'; await until(() => vis('notice'), 40000, 'notice'); m.cdn = 'ok'; return plays(25000, 'recovery'); });
        if (PART === 'C') await test('no internet at all 25 s: comes back alone', async () => { m.cdn = 'hang'; m.api = 'down'; await until(async () => /Nejde internet/.test(await text('notice-text')), 60000, 'reason'); await sleep(25000); m.cdn = m.api = 'ok'; return plays(30000, 'recovery'); });
        if (PART === 'A') await test('sign-in expired on the server: renewed silently', async () => { const n = m.logins; m.signedIn.clear(); await page.keyboard.press('PageUp'); const s = await plays(15000, 'after renewal'); assert.equal(m.logins, n + 1); assert.ok(!(await vis('signin'))); return s; });
        if (PART === 'A') await test('service lost the account: signed in again', async () => { await page.request.post(`http://127.0.0.1:${P}/api/logout`, { headers: { 'x-moja-tv': '1' }, data: {} }); await page.keyboard.press('PageUp'); return plays(15000, 'after restart'); });
        if (PART === 'A') await test('unavailable channel does not block others', async () => { await page.keyboard.type('15'); await until(async () => /nie je dostupný/.test(await text('notice-text')), 8000, 'reason'); await page.keyboard.type('12'); return plays(15000, 'other channel'); });
        if (PART === 'A') await test('favourites', async () => { await list(); await page.keyboard.press('F4'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowDown'); assert.match(await text('cats'), /Obľúbené/); assert.match(await text('rows'), /Kanál 3/); assert.doesNotMatch(await text('rows'), /Kanál 4/); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); });
        if (PART === 'A') await test('back leads to the list, leaving is offered only from there', async () => { const key = k => page.keyboard.press(k); await until(async () => { if (!(await vis('bar'))) return true; await key('Escape'); }, 3000, 'bar'); await key('Escape'); assert.ok(await vis('menu') && !(await vis('leave'))); await key('Escape'); assert.match(await text('leave'), /Moja TV/); await page.screenshot({ path: path.join(SHOT, '13-leave.png') }); await key('Escape'); assert.ok(!(await vis('menu')) && !(await vis('leave'))); assert.ok(await runs()); });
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
        if (PART === 'A') await test('leaving: two buttons, arrows pick, OK does it', async () => {
            const key = k => page.keyboard.press(k), lit = () => page.locator('#leave .on').innerText(), ask = async () => { await list(); await key('Escape'); await until(() => vis('leave'), 2000, 'question'); };
            await ask(); assert.deepEqual(await page.locator('#leave-buttons b').allInnerTexts(), ['Ukončiť', 'Pozerať ďalej']); assert.equal(await lit(), 'Ukončiť');
            await key('ArrowRight'); assert.equal(await lit(), 'Pozerať ďalej'); await key('ArrowRight'); assert.equal(await lit(), 'Pozerať ďalej'); await page.screenshot({ path: path.join(SHOT, '13-leave.png') });
            await key('Enter'); assert.ok(!(await vis('leave')) && !(await vis('menu'))); assert.ok(await runs());
            await ask(); await key('ArrowRight'); await key('ArrowLeft'); assert.equal(await lit(), 'Ukončiť'); await key('Enter'); await until(async () => m.sessions.size === 0, 5000, 'the stream ended');
            await anew(); return plays(15000, 'start');
        });
        const press = async (k, n = 1) => { for (let i = 0; i < n; i++) await page.keyboard.press(k); };
        // One press at a time, or the steps get bigger.
        const intoBreak = () => until(async () => { await page.waitForTimeout(100); await press('ArrowRight'); return /Reklama do/.test(await text('bar-ad')); }, 15000, 'into the break');
        const choose = name => until(async () => { if ((await page.evaluate(() => document.querySelector('#bar-buttons .on').textContent)) === name) return true; await press('ArrowRight'); }, 4000, name);
        const near = async (want, tol = 6) => { const x = await t(); assert.ok(Math.abs(x - want) < tol, `at ${x.toFixed(1)}, wanted ${want}`); };
        if (PART === 'K') {
            const C = require('crypto'), hmac = (k, t) => C.createHmac('sha256', k).update(t).digest('hex'), pad = h => h.padStart(512, '0'); let who, boot, n = 0, rev = -1;
            const web = async (path, body, h) => { const r = await fetch(`http://127.0.0.1:${P + 4}${path}`, { method: body ? 'POST' : 'GET', body, headers: h }); return { status: r.status, body: await r.json() }; };
            const ask = async (path, b) => { const t = JSON.stringify(b); const r = await web(path, t, { 'X-Id': who.id, 'X-N': String(++n), 'X-Mac': hmac(who.key, [boot, n, path, t].join('|')) }); assert.equal(r.status, 200, r.body.error); return r.body; };
            const act = async (name, value) => { const r = await ask('/do', { do: name, value }); return r.ok ? '' : r.message; };
            const now = async f => { let s; await until(async () => { const r = await ask('/wait', { rev }); rev = r.rev; s = r.state; return f(s); }, 25000, 'state ' + f); rev = -1; return s; };
            await test('closed until it is turned on', async () => { await assert.rejects(web('/hello')); });
            await test('settings are one ◀ from the groups, the code is on the screen', async () => {
                await list(); await press('ArrowLeft'); await press('ArrowDown'); await page.screenshot({ path: path.join(SHOT, '19-groups.png') }); await press('ArrowLeft'); assert.equal(await page.evaluate(() => document.querySelector('#pages .on').textContent), 'Nastavenia');
                await press('ArrowLeft'); assert.equal(await page.evaluate(() => document.querySelector('#cats .on').textContent), 'Obľúbené'); await press('ArrowLeft'); await press('Enter');
                await until(async () => { if (/Home Assistant/.test(await text('d-title'))) return true; await press('ArrowDown'); }, 4000, 'row'); assert.ok(!(await vis('d-code'))); await press('Enter'); await until(() => vis('d-code'), 6000, 'code'); await page.screenshot({ path: path.join(SHOT, '20-remote.png') }); assert.equal(await text('d-address'), '127.0.0.1');
            });
            await test('the same code after coming back, a wrong one is told, the right one pairs', async () => {
                const first = await text('d-number'); await press('ArrowUp'); assert.ok(!(await vis('d-code'))); await press('ArrowDown'); await press('ArrowUp'); await press('ArrowDown'); await until(() => vis('d-code'), 6000, 'code'); assert.equal(await text('d-number'), first); await web('/pair', JSON.stringify({ public: '7'.repeat(512), proof: '' })); await until(async () => /zlý kód/.test(await text('toast')), 4000, 'told'); const h = (await web('/hello')).body; assert.ok(h.pairing); boot = h.boot;
                const code = (await text('d-number')).replace(/\D/g, ''), dh = C.getDiffieHellman('modp14'); dh.generateKeys(); const mine = pad(dh.getPublicKey('hex')), k = C.createHash('sha256').update(Buffer.from(pad(dh.computeSecret(h.public, 'hex', 'hex')), 'hex')).digest();
                const r = await web('/pair', JSON.stringify({ public: mine, proof: hmac(k, 'ha|' + code + '|' + mine + '|' + h.public) })); assert.equal(r.status, 200); who = { id: r.body.client, key: hmac(k, 'key') };
                await until(async () => /je spojený s/.test(await text('d-about')), 4000, 'told'); assert.ok(!(await vis('d-code'))); await page.screenshot({ path: path.join(SHOT, '21-paired.png') });
            });
            await test('tells what is on', async () => { const s = await now(s => s && s.state === 'playing' && s.title); assert.ok(s.live && s.height && s.stop > s.start); assert.equal(s.channel, 1000); const l = (await ask('/channels', {})).channels; assert.ok(l.length > 40 && l[0].name && !JSON.stringify(l).includes('heslo')); });
            await test('channel, pause and play', async () => { assert.equal(await act('channel', 1002), ''); await now(s => s.channel === 1002 && s.state === 'playing'); assert.match(await text('bar-name'), /Kanál 3/); assert.ok(!(await vis('menu'))); assert.equal(await act('pause'), ''); await now(s => s.state === 'paused'); assert.ok(await vis('paused')); assert.equal(await act('play'), ''); await now(s => s.state === 'playing'); assert.match(await act('channel', 5), /nie je/); assert.match(await act('skip'), /nejde reklama/); assert.match(await act('next'), /naživo/); });
            await test('from the start, a jump, the limit, live', async () => {
                assert.equal(await act('channel', 1000), ''); await now(s => s.channel === 1000 && s.state === 'playing'); const from = (await now(s => s.start)).start; assert.equal(await act('start'), ''); const a = await now(s => !s.live && s.state === 'playing'); assert.ok(Math.abs(a.at - from) < 8000);
                assert.equal(await act('live'), ''); await now(s => s.live && s.state === 'playing'); assert.equal(await act('up'), ''); await now(s => s.channel === 1001 && s.state === 'playing'); assert.equal(await act('down'), ''); await now(s => s.channel === 1000 && s.state === 'playing');
            });
            await test('a break is known and can be skipped', async () => {
                assert.equal(await act('start'), ''); const t0 = (await now(s => !s.live && s.state === 'playing' && s.start)).start; assert.equal(await act('seek', t0 + 10e3), ''); await now(s => s.state === 'playing' && s.ad === false && Math.abs(s.at - t0 - 10e3) < 9e3);
                await until(async () => (await act('seek', t0 + 130e3)) === '', 8000, 'jump'); await now(s => s.ad === true && s.state === 'playing'); await page.keyboard.press('Escape'); await until(async () => (await act('skip')) === '', 8000, 'skip'); await now(s => s.ad === false && s.at >= t0 + 235e3);
            });
            await test('a quiet picture sends nothing', async () => { const a = await now(s => s.state === 'playing'); await sleep(3000); const r1 = (await ask('/wait', { rev: -1 })).rev; await sleep(4000); assert.equal((await ask('/wait', { rev: -1 })).rev, r1); });
            await test('kept over a restart of the app', async () => { await anew(); await plays(15000, 'start'); await until(async () => { const b = (await web('/hello')).body.boot; const other = b !== boot; boot = b; return other; }, 9000, 'open again'); await now(s => s && s.state === 'playing'); });
            await test('turned off: asks, then everything is closed and forgotten', async () => {
                await list(); await press('ArrowLeft'); await press('ArrowLeft'); await press('Enter'); await until(async () => { if (/Home Assistant/.test(await text('d-title'))) return true; await press('ArrowDown'); }, 4000, 'row'); await press('Enter'); assert.match(await text('leave'), /Odpojiť/); await press('Enter'); assert.equal((await web('/hello')).status, 200); await press('Enter'); await press('ArrowLeft'); await press('Enter');
                await until(async () => { try { await web('/hello'); } catch (e) { return true; } }, 4000, 'closed'); assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('remote')).keys), []);
            });
            await test('nothing secret in the log', () => { const l = (m.notes || []).join('\n'); assert.ok(!l.includes(who.key) && !/heslo/.test(l)); });
        }
        if (PART === 'O') {
            const press = async (k, n = 1) => { for (let i = 0; i < n; i++) await page.keyboard.press(k); }; const near = async (x, d = 4) => { const a = await t(); assert.ok(Math.abs(a - x) < d, a + ' not near ' + x); };
            await until(async () => !(await vis('bar')), 12000, 'bar gone'); await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 5); await sleep(300); await press('Enter'); await plays(12000, 'archive'); await press('ArrowRight', 6); await sleep(2200);
            await test('opened again soon after: the same programme at the same place, also out of a pause', async () => {
                const key = () => page.evaluate(() => { const e = new Event('keydown'); e.keyCode = 10252; document.dispatchEvent(e); });
                for (const paused of [false, true]) { await sleep(3500); if (paused) { await key(); await sleep(3500); } const x = await t(), title = await text('bar-title'); await page.reload(); await plays(15000, 'start'); await until(async () => /Pokračujem tam/.test(await text('toast')), 3000, 'told'); await near(x + 2, 7); assert.equal(await page.evaluate(() => document.getElementById('bar-title').textContent), title); assert.equal(m.sessions.size, 1); }
            });
            await test('a place that is old, broken or gone: live', async () => {
                const open = async w => { await page.evaluate(w => { Storage.prototype.setItem.call(localStorage, 'where', w); const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k !== 'where') set.call(this, k, v); }; }, w); await page.reload(); await plays(15000, 'start'); await until(async () => /Naživo/.test(await text('bar-when')), 5000, 'live ' + w); };
                const now = Date.now(), last = await page.evaluate(() => Number(localStorage.getItem('last'))); const ok = { channel: last, at: now - 1800e3, when: now };
                for (const w of ['{', '5', JSON.stringify({ ...ok, when: now - 1000e3 }), JSON.stringify({ ...ok, channel: 7 }), JSON.stringify({ ...ok, at: now - 5000 })]) await open(w);
                await page.evaluate(w => { Storage.prototype.setItem.call(localStorage, 'where', w); const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k !== 'where') set.call(this, k, v); }; }, JSON.stringify({ ...ok, when: Date.now() })); await page.reload(); await plays(15000, 'start'); await until(async () => /Pokračujem tam/.test(await text('toast')), 3000, 'the good one');
            });
        }
        if (PART === 'D') {
            await test('programmes of the channel, older days load on the way', async () => { await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programme'); assert.match(await text('d-time'), /Dnes/); await press('PageUp'); await until(async () => { if (/Včera/.test(await text('d-time'))) return true; await press('PageUp'); }, 6000, 'yesterday'); await page.screenshot({ path: path.join(SHOT, '5-past.png') }); });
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
            await test('an outage in the archive goes on at the same place', async () => { m.pause = 20; await press('ArrowRight', 6); await sleep(2200); const x = await t(); m.cdn = 'down'; m.sessions.clear(); await page.evaluate(() => document.getElementById('video').dispatchEvent(new Event('ended'))); await until(() => vis('notice'), 8000, 'notice'); await sleep(2500); m.cdn = 'ok'; const s = await plays(20000, 'recovery'); await near(x + 3, 8); return s; });
            await test('pause keeps the place', async () => { await page.evaluate(() => { const e = new Event('keydown'); e.keyCode = 10252; document.dispatchEvent(e); }); await sleep(300); const x = await t(); assert.ok(await vis('paused')); await sleep(1200); await page.evaluate(() => { const e = new Event('keydown'); e.keyCode = 10252; document.dispatchEvent(e); }); await plays(8000, 'resume'); await near(x + 2); });
            await test('a long pause gives the stream back, the picture stays', async () => {
                const key = () => page.evaluate(() => { const e = new Event('keydown'); e.keyCode = 10252; document.dispatchEvent(e); }); const shot = () => page.evaluate(() => { const v = document.getElementById('video'), c = document.createElement('canvas'); c.width = 64; c.height = 36; c.getContext('2d').drawImage(v, 0, 0, 64, 36); return v.getAttribute('src') && v.readyState > 1 ? c.toDataURL() : ''; });
                await key(); await sleep(500); const x = await t(), a = await shot(); assert.ok(a.length > 500); assert.equal(m.sessions.size, 1); await until(async () => m.sessions.size === 0, 15000, 'given back'); await sleep(3000); assert.equal(await shot(), a); assert.equal(await t(), x); assert.ok(await vis('paused')); await page.screenshot({ path: path.join(SHOT, '25-long-pause.png') });
                await key(); await plays(12000, 'resume'); await near(x + 3, 5); assert.equal(m.sessions.size, 1); m.pause = 0;
            });
            await test('OK jumps at once, back calls the jump off', async () => { let x = await t(); await press('ArrowRight', 5); await press('Enter'); await sleep(500); await near(x + 51); x = await t(); await press('ArrowRight', 5); await press('Escape'); assert.ok(!(await vis('bar'))); await sleep(1500); await near(x + 2); assert.ok(!(await vis('menu'))); await press('ArrowDown'); assert.ok(await vis('bar-buttons')); await press('Escape'); assert.ok(!(await vis('bar')) && !(await vis('menu'))); });
            await test('OK shows the buttons, the second one pauses, the third goes on', async () => { await press('Enter'); await sleep(200); assert.ok(!(await vis('paused'))); assert.equal(await page.evaluate(() => document.querySelector('#bar-buttons .on').textContent), 'Pauza'); await press('Enter'); await sleep(400); assert.ok(await vis('paused')); const x = await t(); await sleep(6000); assert.ok(await vis('bar')); await page.screenshot({ path: path.join(SHOT, '7-paused.png') }); await press('Enter'); await plays(5000, 'resume'); await near(x + 2, 4); });
            await test('buttons: from the start', async () => { await press('ArrowDown'); assert.match(await text('bar-buttons'), /Naživo/); await page.screenshot({ path: path.join(SHOT, '8-buttons.png') }); await press('ArrowLeft'); await press('Enter'); await sleep(1500); await near(2, 3); assert.ok(!(await vis('bar-buttons'))); });
            await test('holding the key gets faster', async () => { const x = await t(); await page.keyboard.down('ArrowRight'); for (let i = 0; i < 24; i++) { await sleep(90); await page.keyboard.down('ArrowRight'); } await page.keyboard.up('ArrowRight'); await page.screenshot({ path: path.join(SHOT, '9-seek.png') }); await sleep(2000); assert.ok(await t() > x + 260, 'only at ' + await t()); });
            await test('the next programme follows by itself', async () => { const title = await text('bar-title'), was = m.archived; await page.evaluate(() => { for (let i = 0; i < 12; i++) { const e = new Event('keydown'); e.keyCode = 417; document.dispatchEvent(e); } }); await until(async () => m.archived === was + 600e3, 20000, 'the next one'); await plays(8000, 'next'); await near(1, 5); assert.notEqual(await text('bar-title'), title); });
            await test('back opens the programmes, green returns to live', async () => { await press('Escape'); if (!(await vis('menu'))) await press('Escape'); assert.ok(await vis('menu')); await until(async () => /Včera|Dnes/.test(await text('d-time')), 5000, 'list'); await press('Escape', 3); assert.ok(!(await vis('menu')) && !(await vis('leave'))); await press('F3'); await plays(8000, 'live'); await press('ArrowRight'); assert.match(await text('bar-when'), /Naživo/); assert.match(await text('bar-buttons'), /Od začiatku/); await press('Escape'); });
        }
        if (PART === 'L') {
            // Without a computer at home: the TV looks for the breaks by itself, from the sound only.
            m.sound = true; const marks = () => page.evaluate(() => [...document.querySelectorAll('#bar-ads i')].map(x => [parseFloat(x.style.left), parseFloat(x.style.width)])); const press = async k => { await page.keyboard.press(k); await sleep(150); };
            const lines = []; page.on('response', async r => { if (/api\/(sound|soundDone)/.test(r.url())) lines.push(r.url().split('/').pop() + ' ' + (await r.text().catch(() => '')).slice(0, 60)); }); await page.evaluate(() => { const w = XMLHttpRequest.prototype.open; window.asked = []; XMLHttpRequest.prototype.open = function (a, u) { asked.push(u); return w.apply(this, arguments); }; });
            const older = async n => { await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programme'); await until(async () => { const w = await text('d-time'); if (/Včera/.test(w)) return true; await press(/Dnes|Zajtra/.test(w) ? 'PageUp' : 'PageDown'); await sleep(200); }, 8000, 'yesterday'); for (let i = 0; i < n; i++) await press('ArrowUp'); while (/v archíve/i.test(await text('d-next'))) await press('ArrowUp'); await press('Enter'); await plays(12000, 'archive'); };
            await test('finds both breaks from the sound, comparing with other programmes', async () => {
                await older(2); await until(async () => { if (!(await vis('bar'))) await press('ArrowUp'); return (await marks()).length === 2; }, 45000, 'marks').catch(async e => { console.log(JSON.stringify(await marks()), lines.join(' / '), m.heard, await text('bar-title')); throw e; });
                const at = m.heard[0], n = ((at - m.shift) / 600e3 % 4 + 4) % 4, w = await marks();
                BREAK.forEach(([a, b], i) => { assert.ok(Math.abs(w[i][0] * 6 - a - n * 7) < 8, 'start ' + w[i]); assert.ok(Math.abs(w[i][1] * 6 - (b - a)) < 12, 'length ' + w[i]); });
                await page.screenshot({ path: path.join(SHOT, '21-by-sound.png') });
            });
            await test('at most one more is borrowed at a time, all are given back', async () => { await until(async () => m.sessions.size === 1 && new Set(m.heard).size >= 6, 30000, 'given back'); await sleep(1500); assert.ok(m.most <= 2, 'sessions ' + m.most); assert.ok(new Set(m.heard).size <= 6, 'programmes ' + new Set(m.heard).size); });
            await test('the picture was not opened for it, only the sound', async () => { const u = await page.evaluate(() => asked.filter(x => /\.ts/.test(x))); assert.ok(u.length > 100 && u.every(x => /sound\d/.test(x)), String(u.length)); });
            await test('what was heard is kept over a restart', async () => {
                const before = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('sound', 1); q.onsuccess = () => { const g = q.result.transaction('programmes').objectStore('programmes').getAll(); g.onsuccess = () => r(g.result.map(p => p.prints[0].length)); }; })); assert.ok(before.length >= 3 && before.every(x => x > 18000), String(before));
                await anew(); await page.evaluate(() => { const w = XMLHttpRequest.prototype.open; window.asked = []; XMLHttpRequest.prototype.open = function (a, u) { asked.push(u); return w.apply(this, arguments); }; }); await plays(15000, 'start');
                await older(2); await until(async () => { if (!(await vis('bar'))) await press('ArrowUp'); return (await marks()).length === 2; }, 12000, 'marks again'); assert.equal((await page.evaluate(() => asked.filter(x => /\.ts/.test(x)))).length, 0);
            });
            await test('leaving in the middle gives everything back', async () => { await older(9); await sleep(700); await list(); await press('ArrowDown'); await press('Enter'); await plays(12000, 'live'); await until(async () => m.sessions.size === 1, 15000, 'one session'); });
            await test('sound that cannot be opened does no harm', async () => { m.noSound = true; await page.keyboard.press('ArrowUp'); await older(14); await sleep(3000); assert.ok(await runs()); assert.equal((await marks()).length, 0); m.noSound = false; });
        }
        if (PART === 'N') {
            // Reports of faults: nothing before the viewer has been told, nothing after a no.
            const got = []; let up = true; const server = require('http').createServer((q, r) => { let t = ''; q.on('data', d => t += d); q.on('end', () => { if (q.url !== '/notes') { r.statusCode = 404; return r.end(); } if (!up) return q.socket.destroy(); got.push(JSON.parse(t)); r.end('{}'); }); }).listen(P + 5, '127.0.0.1');
            const settings = async () => { await list(); await page.keyboard.press('ArrowLeft'); await sleep(150); await page.keyboard.press('ArrowLeft'); await sleep(150); await page.keyboard.press('Enter'); for (let i = 0; i < 12 && await text('d-title') !== 'Hlásenie chýb'; i++) { await page.keyboard.press('ArrowDown'); await sleep(120); } assert.equal(await text('d-title'), 'Hlásenie chýb'); };
            const lines = () => got.flatMap(x => x.lines).join('\n'), digits = async () => (await text('d-tv')).replace(/\D/g, '');
            const fault = t => page.evaluate(x => { setTimeout(() => { throw new Error(x); }); }, t), asked = () => until(() => vis('leave'), 15000, 'the notice');
            await test('before the viewer is told nothing leaves the TV', async () => { await fault('early'); await asked(); assert.match(await text('leave'), /sa hlási autorovi.*Raz za deň.*IP adresu.*Nastaveniach/s); await sleep(3500); assert.equal(got.length, 0); await page.screenshot({ path: path.join(SHOT, '24-notice.png') }); });
            await test('told: the fault goes, with a number that is in the settings', async () => { await page.keyboard.press('Enter'); await until(async () => /SCRIPT .*early/.test(lines()), 8000, 'the fault'); assert.ok(!(await vis('leave'))); await until(async () => got.some(x => x.hello === true && !x.lines.length), 8000, 'the sign of life'); await settings(); assert.match(await digits(), /^\d{6}$/); const shownAs = await digits(); assert.ok(got.every(x => x.tv === shownAs)); assert.match(await text('d-next'), /Odoslané/); assert.doesNotMatch(await text('rows'), /Denník/); await page.screenshot({ path: path.join(SHOT, '23-report.png') }); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); });
            await test('a fault is told with the last keys, without the account', async () => { await fault('bang divak@example.com'); await until(async () => /SCRIPT .*bang/.test(lines()), 8000, 'the fault'); assert.match(lines(), /before it: .*(OK|LEFT|BACK)/); assert.doesNotMatch(JSON.stringify(got), /example\.com|heslo/); });
            await test('a server that is down loses nothing, the picture goes on', async () => { up = false; await fault('later'); await sleep(4000); assert.ok(await runs()); up = true; await until(async () => /SCRIPT .*later/.test(lines()), 40000, 'later'); });
            await test('after a restart the same number, not asked again', async () => { const n = got[0].tv; await anew(); await plays(15000, 'start'); await sleep(10000); assert.ok(!(await vis('leave'))); await fault('again'); await until(async () => /app started[^]*SCRIPT .*again/.test(lines()), 8000, 'again'); assert.ok(got.every(x => x.tv === n)); });
            await test('once a day is enough; who agreed to less is told once more first', async () => { const c = got.filter(x => x.hello).length; assert.equal(c, 1); await page.evaluate(() => { localStorage.setItem('told', 'true'); localStorage.removeItem('hello'); }); await anew(); await plays(15000, 'start'); await asked(); assert.equal(got.filter(x => x.hello).length, 1); await page.keyboard.press('Enter'); await until(async () => got.filter(x => x.hello).length === 2, 8000, 'the sign of life'); });
            await test('switched off: nothing more, and another number next time', async () => { const n = got[0].tv; await settings(); await page.keyboard.press('Enter'); await sleep(2500); const c = got.length; await fault('after'); await sleep(4000); assert.equal(got.length, c); assert.ok(!(await vis('d-tv'))); await page.keyboard.press('Enter'); await until(async () => /reports switched on/.test(lines()), 8000, 'on'); assert.notEqual(await digits(), n); assert.doesNotMatch(lines(), /SCRIPT .*after/); });
            await test('refused in the notice: off for good', async () => { await page.evaluate(() => { for (const k of ['told', 'tv', 'settings']) localStorage.removeItem(k); }); const c = got.length; await anew(); await plays(15000, 'start'); await fault('refused'); await asked(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter'); await sleep(4000); await fault('refused too'); await sleep(3500); assert.equal(got.length, c); await settings(); assert.ok(!(await vis('d-tv'))); errors.length = 0; });
            server.close();
        }
        if (PART === 'M') {
            // Breaks from the shared server; what is missing there is found at home.
            const marks = () => page.evaluate(() => [...document.querySelectorAll('#bar-ads i')].map(x => [parseFloat(x.style.left), parseFloat(x.style.width)])); const press = async (k, n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await sleep(120); } };
            const T = 600e3, slot = Math.floor((Date.now() - m.shift) / T), all = [], reads = []; for (let i = slot - 200; i < slot; i++) all.push([i * T + m.shift, (i + 1) * T + m.shift, [[60, 180], [300, 420]]]);
            let mode = 'ok'; const sent = []; const shared = require('http').createServer((q, r) => { if (q.url === '/notes') { let t = ''; q.on('data', d => t += d); return q.on('end', () => { sent.push(JSON.parse(t)); r.end('{}'); }); } reads.push(q.url); if (mode === 'down') return q.socket.destroy(); const day = q.url.slice(8, 18); r.end(JSON.stringify({ v: 1, updated: 1, channels: { 1000: mode === 'empty' ? [] : all.filter(p => new Date(p[0]).toISOString().slice(0, 10) === day) } })); }).listen(P + 5, '127.0.0.1');
            const older = async n => { await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', n); while (/v archíve/i.test(await text('d-next'))) await press('ArrowUp'); await press('Enter'); await plays(12000, 'archive'); };
            const seen = async f => until(async () => { if (!(await vis('bar'))) await press('ArrowUp'); return f(await marks()); }, 15000, 'marks');
            await test('the marks come from the shared server, nothing is looked for at home', async () => { await older(3); await seen(w => w.length === 2 && Math.abs(w[0][0] - 10) < .2 && Math.abs(w[1][1] - 20) < .2); await sleep(1500); assert.equal((m.ads || []).length, 0); assert.ok(reads.length <= 2 && reads.every(u => /^\/breaks\/\d{4}-\d\d-\d\d\.js$/.test(u)), String(reads)); await page.screenshot({ path: path.join(SHOT, '22-shared.png') }); });
            await test('another programme of the day needs no more reading', async () => { const n = reads.length; await older(5); await seen(w => w.length === 2); assert.ok(reads.length <= n + 1, String(reads)); assert.equal((m.ads || []).length, 0); });
            await test('the choice is in the settings', async () => { const s = await page.evaluate(() => { const x = createSettings((k, d) => d, () => {}); x.only('finder', ['shared', 'tv']); const a = x.finder; x.next('finder'); const b = x.finder; x.next('finder'); return [a, b, x.finder]; }); assert.deepEqual(s, ['shared', 'tv', 'shared']); });
            for (const x of ['empty', 'down']) await test('server ' + x + ': found at home', async () => { mode = x; m.ads = []; await anew(); await page.request.post(`http://127.0.0.1:${P}/api/ping`, { headers: { 'x-moja-tv': '1' }, data: {} }); await plays(15000, 'start'); const now = Date.now() + 6 * 60e3; const old = Date.now; Date.now = () => old() + (x === 'empty' ? 6 : 12) * 60e3; try { await older(x === 'empty' ? 9 : 10); await seen(w => w.length > 0); assert.ok(m.ads.length > 0); } finally { Date.now = old; } });
            await test('at home: a sign of life and the faults go to the list of TVs, the rest stays at home', async () => { mode = 'ok'; await page.evaluate(() => { setTimeout(() => { throw new Error('at home'); }); }); await until(async () => sent.some(x => /SCRIPT .*at home/.test(x.lines.join('\n'))), 15000, 'the fault'); await until(async () => sent.some(x => x.hello), 70000, 'the sign of life'); assert.ok(sent.every(x => /^\d{6}$/.test(x.tv) && (x.hello || x.lines.some(l => /SCRIPT|ERROR|piece|api |try/.test(l)))), JSON.stringify(sent)); assert.ok(m.notes.length > sent.flatMap(x => x.lines).length); errors.length = 0; });
            shared.close();
        }
        if (PART === 'F') {
            await test('a break and then more can be skipped although the server sends that skipping is not allowed', async () => {
                m.forbid = true; m.places = new Proxy({}, { get: () => 130000 });
                await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes');
                await press('ArrowUp', 3); await sleep(300); await press('Enter'); await plays(12000, 'archive'); await sleep(1500);
                await until(async () => (await vis('skip')) && /2:\d\d/.test(await text('skip-text')), 8000, 'button'); assert.ok((await t()) < 150); await press('Enter'); await sleep(1500); await near(302, 4);
                const x = await t(); await press('ArrowRight', 2); await sleep(1700); await near(x + 21.5, 4);
                m.forbid = false; m.places = {}; await press('Escape'); await press('F3'); await plays(8000, 'live'); await press('Escape');
            });
            await test('OK in the row of buttons skips the break, never jumps to the start', async () => {
                const on = () => page.evaluate(() => document.querySelector('#bar-buttons .on').textContent);
                await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 6); await sleep(300); await press('Enter'); await plays(12000, 'archive');
                await intoBreak(); await press('Enter'); await until(() => vis('skip'), 6000, 'corner'); await press('ArrowDown'); await sleep(200);
                assert.equal(await on(), 'Pretočiť reklamu'); assert.ok(!(await vis('skip')), 'two meanings of OK'); await page.screenshot({ path: path.join(SHOT, '11-break-buttons.png') });
                await press('Enter'); await sleep(1500); await near(302, 4);
                await press('ArrowLeft'); await sleep(1700); await press('ArrowDown'); await sleep(200); assert.equal(await on(), 'Pretočiť reklamu'); await until(async () => (await on()) === 'Pauza', 9000, 'the break ended');
                await press('ArrowLeft'); assert.equal(await on(), 'Od začiatku'); await press('Escape'); await press('F3'); await plays(8000, 'live'); await press('Escape');
            });
        }
        if (PART === 'H') {
            await test('another channel, a restart: the programme still goes on where it was left', async () => {
                m.places = new Proxy({}, { set: () => true }); // the platform remembers nothing
                const open = async () => { await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 5); await sleep(300); const n = await text('d-title'); await press('Enter'); await plays(12000, 'archive'); return n; };
                const name = await open(); await near(1.5); await intoBreak(); await press('Enter'); await sleep(7000); const x = await t(); assert.ok(x > 120);
                await press('PageDown'); await plays(10000, 'another'); await press('PageUp'); await plays(10000, 'back'); assert.match(await text('bar-when'), /Naživo/);
                assert.equal(await open(), name); await near(x + 1, 5); await sleep(6000); const y = await t();
                await anew(); await plays(15000, 'start'); await until(async () => !(await vis('bar')), 12000, 'bar gone');
                assert.equal(await open(), name); await near(y + 1, 6);
            });
            await test('breaks of the next programme are known while the recording before still plays', async () => {
                m.half = true; m.ads = []; m.most = 0; await anew(); await plays(15000, 'start'); await until(async () => !(await vis('bar')), 12000, 'bar gone');
                await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 9); await sleep(300);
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
                await press('Escape');
            });
            await test('the next recording is taken over without a word', async () => {
                await anew(); await plays(15000, 'start'); await until(async () => !(await vis('bar')), 12000, 'bar gone'); await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 12); await sleep(300); await press('Enter'); await plays(12000, 'archive'); const first = m.archived; m.most = 0;
                await page.evaluate(() => { const v = document.getElementById('video'); v.currentTime = 330; setTimeout(() => { v.currentTime = 414; }, 5000); window.gone = []; const n = document.getElementById('notice'); setInterval(() => { if (n.offsetParent) gone.push(n.textContent); }, 50); });
                await until(async () => (await t()) < 200, 45000, 'taken over'); assert.equal(m.archived, first + 300e3); await plays(8000, 'goes on'); await near(127, 6); await sleep(1000);
                assert.equal(m.most, 2, 'the old one plays until the next is ready'); assert.equal(m.sessions.size, 1); assert.deepEqual(await page.evaluate(() => gone), []); assert.ok(!(await vis('bar')), 'the bar came up');
                m.half = false;
            });
        }
        if (PART === 'G') {
            const lit = sel => page.evaluate(s => { const e = document.querySelector(s); return e && e.textContent; }, sel);
            const chosen = name => page.evaluate(n => { const r = [...document.querySelectorAll('.set')].find(x => x.querySelector('b').textContent === n); return r && r.querySelector('.yes').textContent; }, name);
            await test('OK means the same live: buttons first, then what is lit', async () => { await press('Escape'); await press('Enter'); assert.equal(await lit('#bar-buttons .on'), 'Kanály'); assert.ok(!(await vis('menu'))); await press('Enter'); assert.ok(await vis('menu')); });
            await test('up and down show the bar, only CH changes the channel', async () => { await press('Escape'); await press('Escape'); if (await vis('bar')) await press('Escape'); const n = m.created; await press('ArrowUp'); assert.equal(await lit('#bar-buttons .on'), 'Kanály'); await press('Escape'); await press('ArrowDown'); assert.equal(await lit('#bar-buttons .on'), 'Kanály'); await sleep(900); assert.equal(m.created, n); await press('Enter'); assert.ok(await vis('menu')); });
            await test('the picture goes on in the window of the menu', async () => { const r = await page.evaluate(() => { const a = document.getElementById('video').getBoundingClientRect(), b = document.getElementById('window').getBoundingClientRect(); return [a.left - b.left, a.top - b.top, a.width - b.width, a.height - b.height, a.width]; }); assert.deepEqual(r, [0, 0, 0, 0, 624]); assert.ok(await runs()); });
            await test('settings change at once and are kept', async () => {
                await press('ArrowLeft'); await press('ArrowUp'); assert.equal(await lit('#pages .on'), 'O appke'); assert.match(await text('rows'), /PeterLinuxOSS/); assert.match(await text('rows'), /Počítač doma/);
                await press('ArrowUp'); assert.equal(await lit('#pages .on'), 'Nastavenia'); await press('Enter'); assert.equal(await text('d-title'), 'Kvalita obrazu');
                const n = m.created; await press('Enter'); assert.equal(await chosen('Kvalita obrazu'), 'Podľa internetu'); await until(async () => m.created === n + 1, 5000, 'opened with every quality'); await plays(10000, 'picture');
                await press('ArrowDown'); await press('Enter'); assert.equal(await chosen('Krok pretáčania'), '30 s'); await press('ArrowDown'); await press('ArrowDown'); await press('Enter'); assert.equal(await chosen('Reklamy hľadá'), 'Televízor'); await press('Enter'); assert.equal(await chosen('Reklamy hľadá'), 'Počítač doma'); await press('ArrowDown'); await press('Enter'); assert.equal(await chosen('Vypnúť, keď nikto nepozerá'), '2 h');
                await page.screenshot({ path: path.join(SHOT, '14-settings.png') }); assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('settings'))), { quality: 'auto', step: 30, finder: 'home', idle: 2 });
            });
            await test('signing out asks first', async () => { await until(async () => { if ((await text('d-title')) === 'Odhlásiť sa') return true; await press('ArrowDown'); }, 4000, 'row'); await press('Enter'); assert.match(await text('leave'), /Odhlásiť sa/); await press('Escape'); assert.ok(await vis('menu') && !(await vis('signin')) && !(await vis('leave'))); });
            await test('back from the settings step by step', async () => { await press('Escape'); assert.equal(await lit('#pages .on'), 'Nastavenia'); await press('ArrowUp'); assert.ok(await vis('remote')); await page.screenshot({ path: path.join(SHOT, '15-keys.png') }); await press('Escape'); assert.match(await text('leave'), /Ukončiť/); await press('Escape'); assert.ok(!(await vis('menu')) && !(await vis('leave'))); assert.equal(await page.evaluate(() => document.getElementById('video').getBoundingClientRect().width), 1920); });
            await test('the step of the jumps', async () => { await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programmes'); await press('ArrowUp', 3); await press('Enter'); await plays(12000, 'archive'); const x = await t(); await press('ArrowRight'); await sleep(1700); await near(x + 32, 4); });
            await test('nobody watching: asks, then stops; any key goes on at the same place', async () => { const x = await t(); await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 2.1 * 3600e3; }); await until(() => vis('leave'), 34000, 'question'); assert.match(await text('leave'), /Ešte pozeráš/); assert.ok(await runs()); await until(async () => m.sessions.size === 0, 65000, 'stopped'); assert.match(await text('notice'), /zastavené/); await press('ArrowUp'); await plays(12000, 'going on'); assert.ok(await t() > x); await press('Escape'); });
        }
        if (PART === 'I') {
            const back = async n => { for (let i = 0; i < n; i++) await page.keyboard.press('ArrowLeft'); };
            m.onAir = Date.now() - 100e3;
            await test('a break still on air: the corner offers live and says so', async () => { await press('Escape'); await back(3); await sleep(1500); await plays(12000, 'behind'); assert.match(await text('bar-when'), /za živým/); await until(async () => /prejsť naživo/.test(await text('skip-text')), 9000, 'the corner'); await page.screenshot({ path: path.join(SHOT, '16-onair.png') }); await press('Enter'); await until(async () => /Naživo/.test(await text('bar-when')), 9000, 'live'); await until(async () => /Si naživo, reklama/.test(await text('toast')), 5000, 'said'); });
            await test('▶ leads up to live, the bar says it before', async () => { await press('Escape'); await back(1); await sleep(1500); await plays(12000, 'behind'); await press('ArrowRight', 4); assert.equal(await text('bar-when'), 'Naživo'); await until(async () => m.sessions.size === 1 && [...m.sessions.keys()][0][0] === 's' && !(await vis('notice')), 9000, 'live'); await until(async () => /Si naživo/.test(await text('toast')), 5000, 'said'); });
        }
        if (PART === 'E') {
            await test('live goes back in time, and on past the place where the recording ended at opening', async () => { const opened = Date.now(); await page.evaluate(() => { window.saw = []; setInterval(() => saw.push(document.getElementById('bar-when').textContent + ' ' + document.getElementById('bar-time').textContent), 50); }); await press('ArrowLeft', 2); await sleep(400); await until(() => page.evaluate(() => saw.some(x => /Dnes/.test(x) && /−1 min/.test(x))), 3000, 'the time of the jump'); await plays(10000, 'rewound'); await near((Date.now() - 80e3 - m.archived) / 1000 + 1, 8); await press('ArrowRight', 3); await sleep(1700); await plays(5000, 'forward'); await near((Date.now() - 50e3 - m.archived) / 1000 + 1, 9); const n = m.created, edge = (opened - m.archived) / 1000; await page.evaluate(() => { const v = document.getElementById('video'); let last = v.currentTime, since = Date.now(); window.stood = 0; setInterval(() => { if (v.currentTime !== last) { last = v.currentTime; since = Date.now(); } window.stood = Math.max(stood, Date.now() - since); }, 100); }); await until(async () => (await t()) > edge + 14, 90000, 'past it'); assert.ok(await runs()); assert.equal(m.created, n); assert.ok(!(await vis('notice'))); const stood = await page.evaluate(() => stood); assert.ok(stood < 1000, 'stood ' + stood); await page.keyboard.press('PageDown'); await plays(8000, 'live'); await page.keyboard.press('PageUp'); await plays(8000, 'live'); return `picture stood ${stood} ms at most`; });
            await test('a new recording, where the server sends that skipping is not allowed: forward and back at any time', async () => { await press('PageUp'); await plays(8000, 'Kanál 2'); await list(); await press('ArrowRight'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programme'); await until(async () => { await press('ArrowUp'); return /^\s*$/.test(await text('d-next')) && await page.evaluate(() => !document.querySelector('.row.on .line').offsetHeight); }, 5000, 'an older one'); await press('Enter'); await plays(10000, 'archive'); assert.doesNotMatch(await text('toast'), /Prvých/); await sleep(2500); let x = await t(); await press('ArrowRight', 4); await sleep(2200); assert.doesNotMatch(await text('toast'), /dopredu/i); await near(x + 41); await press('ArrowLeft', 2); await sleep(2200); await near(x + 23); x = await t(); await press('ArrowRight', 3); await sleep(2200); await near(x + 32); });
            await test('a programme missing in the archive is told', async () => { m.noArchive = true; await press('Escape'); if (!(await vis('menu'))) await press('Escape'); await until(async () => /Relácia/.test(await text('d-title')), 5000, 'programme'); do await press('ArrowUp'); while (!/^\s*$/.test(await text('d-next'))); await press('Enter'); await until(async () => /nie je v archíve/.test(await text('toast')), 5000, 'message'); assert.ok(await vis('menu')); m.noArchive = false; });
            await test('a channel without an archive', async () => { await press('Escape', 3); await page.keyboard.type('13'); await until(async () => /Kanál 4/.test(await text('bar-name')), 5000, 'channel'); await plays(8000, 'live'); const n = m.calls.getRecordingOnChannelAtTime; await press('ArrowLeft'); assert.match(await text('toast'), /nemá archív/); assert.equal(m.calls.getRecordingOnChannelAtTime, n); });
        }
        await test('never more than 2 sessions, none left behind', async () => { await sleep(500); await until(async () => m.sessions.size === 1, 4000, 'one session').catch(() => {}); assert.ok(m.max <= 2, 'max ' + m.max); assert.equal(m.sessions.size, 1); assert.equal(m.serials.size, 1); return `max ${m.max}, open ${m.sessions.size}, created ${m.created}`; });
        await test('no script errors', async () => assert.deepEqual(errors, []));
        console.log('calls', JSON.stringify(m.calls));
    } catch (e) { failed++; console.log('CRASH', e.message); }
    if (browser) await browser.close(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
})();
