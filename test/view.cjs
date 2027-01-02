// The author's page: who gets in, what it shows, and that a stranger's text stays text.
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Notes } = require('../ads/notes.js'), { View, Access } = require('../ads/view.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'view-')); let now = Date.UTC(2027, 0, 1, 12), bad = 0;
const test = async (name, f) => { try { await f(); console.log('OK  ', name); } catch (e) { bad++; console.log('FAIL', name, e.message.split('\n').slice(0, 8).join(' ')); } };
const AUD = 'a'.repeat(64), TEAM = 'team.cloudflareaccess.com', pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }), other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const token = (claims = {}, head = {}, key = pair.privateKey) => { const t = b64({ alg: 'RS256', kid: 'k1', ...head }) + '.' + b64({ iss: 'https://' + TEAM, aud: [AUD], email: 'Me@example.com', exp: Date.now() / 1000 + 600, ...claims }); return t + '.' + crypto.sign('RSA-SHA256', Buffer.from(t), key).toString('base64url'); };
let fetched = 0; const keys = async () => { fetched++; return { json: async () => ({ keys: [{ ...pair.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }] }) }; };
(async () => {
    const access = new Access({ team: TEAM, aud: AUD, allow: ['me@example.com'], fetch: keys });
    await test('only the author with a valid sign-in gets in', async () => {
        assert.equal(await access.who(token()), 'Me@example.com');
        const none = b64({ alg: 'none', kid: 'k1' }) + '.' + token().split('.')[1] + '.', hs = (() => { const t = b64({ alg: 'HS256', kid: 'k1' }) + '.' + token().split('.')[1]; return t + '.' + crypto.createHmac('sha256', pair.publicKey.export({ type: 'spki', format: 'pem' })).update(t).digest('base64url'); })();
        for (const [why, t] of Object.entries({ nothing: undefined, empty: '', rubbish: 'a.b.c', none, hs, 'another key': token({}, {}, other.privateKey), 'another page': token({ aud: ['b'.repeat(64)] }), 'another team': token({ iss: 'https://evil.cloudflareaccess.com' }), 'too old': token({ exp: Date.now() / 1000 - 1 }), 'without an end': token({ exp: undefined }), 'not yet': token({ nbf: Date.now() / 1000 + 600 }), 'somebody else': token({ email: 'you@example.com' }), 'no mail': token({ email: undefined }), 'four parts': token() + '.x', changed: token().replace(/\.(.)/, '.A$1') })) assert.equal(await access.who(t), null, why);
    });
    await test('not set up: nobody', async () => { for (const o of [{ aud: '' }, { team: '' }, { allow: [] }, { aud: 'x' }]) assert.equal(await new Access({ team: TEAM, aud: AUD, allow: ['me@example.com'], fetch: keys, ...o }).who(token()), null); });
    await test('made-up keys do not keep the server asking', async () => { fetched = 0; for (let i = 0; i < 20; i++) await access.who(token({}, { kid: 'x' + i })); assert.ok(fetched <= 1, fetched); assert.ok(await access.who(token())); });

    const n = new Notes({ dir, now: () => now }), send = (tv, lines, app = '1.9.8', ip = '198.51.100.7') => assert.equal(n.add(JSON.stringify({ v: 1, tv, app, model: 'UE55TU7092', lines, hello: !lines.length }), ip), 200);
    send('100001', []); send('100002', ['20:15:01 JOJ live 720p: PLAYER_ERROR_CONNECTION_FAILED', '20:15:01 before it: OK 2s', '20:15:05 JOJ live 720p: picture after 4 s'], '1.9.7'); now += 86400e3; send('100002', []); send('100003', ['20:00:00 SCRIPT <img src=x onerror=alert(1)></script>']);
    fs.mkdirSync(path.join(dir, '2026-12-31')); fs.writeFileSync(path.join(dir, '2026-12-31', '100004.txt'), '1.9.1 QE65Q90R 198.51.100.8 | 19:00:00 SCRIPT old\n');
    const s = new View({ notes: n, now: () => now, newest: async () => '1.9.8', who: t => access.who(t) }).server(); await new Promise(r => s.listen(0, '127.0.0.1', r)); const at = 'http://127.0.0.1:' + s.address().port;
    const ask = (p, o = {}, t = token()) => fetch(at + p, { ...o, headers: { 'cf-access-jwt-assertion': t, ...o.headers } }), json = p => ask(p).then(r => r.json());
    await test('without a sign-in nothing at all', async () => { for (const p of ['/', '/api/tvs', '/api/tvs/100001', '/x']) { const r = await ask(p, {}, ''); assert.equal(r.status, 403); assert.ok((await r.text()).length < 40); } });
    await test('the list: every TV, its days and faults', async () => {
        const r = await json('/api/tvs'), by = Object.fromEntries(r.tvs.map(x => [x.tv, x])); assert.equal(r.tvs.length, 4); assert.equal(r.newest, '1.9.8');
        assert.deepEqual([by['100001'].days, by['100001'].faults], [['2027-01-01'], {}]); assert.deepEqual([by['100002'].days, by['100002'].faults, by['100002'].app], [['2027-01-01', '2027-01-02'], { '2027-01-01': 1 }, '1.9.8']);
        assert.deepEqual([by['100004'].app, by['100004'].model, by['100004'].ip, by['100004'].faults], ['1.9.1', 'QE65Q90R', '198.51.100.8', { '2026-12-31': 1 }]);
    });
    await test('one TV: its lines, faults marked', async () => { const r = await json('/api/tvs/100002'); assert.equal(r.days.length, 1); assert.deepEqual(r.days[0].lines.map(l => l.fault), [true, false, false]); assert.equal(r.days[0].lines[1].text, '20:15:01 before it: OK 2s'); assert.deepEqual(await json('/api/tvs/999999'), { days: [] }); });
    await test('a name is kept, taken away, and only from the page', async () => {
        const name = (b, h = { 'x-moja-tv': '1' }, tv = '100002') => ask('/api/tvs/' + tv + '/name', { method: 'POST', body: JSON.stringify(b), headers: h });
        assert.deepEqual(await (await name({ name: ' Jano\u001b, chata ' })).json(), { name: 'Jano , chata' }); assert.equal((await json('/api/tvs')).tvs.find(x => x.tv === '100002').name, 'Jano , chata');
        assert.equal((await name({ name: 'x' }, {})).status, 403); assert.equal((await name({ name: 5 })).status, 400); assert.equal((await name({ name: 'x'.repeat(5000) })).status, 413); assert.equal((await name({ name: 'x' }, undefined, '../../a')).status, 404);
        assert.deepEqual(await (await name({ name: '' })).json(), { name: '' });
    });
    await test('nothing else is there', async () => { for (const p of ['/seen.json', '/../names.json', '/api/tvs/100001/../..', '/api', '/api/tvs/1']) assert.ok([404, 200].includes((await ask(p)).status)); assert.equal((await ask('/seen.json')).status, 404); assert.equal((await ask('/', { method: 'DELETE' })).status, 404); });
    if (process.env.PW) await test('in a browser: as text, no script of a stranger, on a phone too', async () => {
        const b = await require(process.env.PW).chromium.launch({ executablePath: process.env.BROWSER_EXE, headless: true }), SHOT = path.join(__dirname, 'shots'); fs.mkdirSync(SHOT, { recursive: true });
        try {
            for (const [name, viewport] of [['desk', { width: 1280, height: 860 }], ['phone', { width: 390, height: 844 }]]) {
                const p = await (await b.newContext({ viewport, extraHTTPHeaders: { 'cf-access-jwt-assertion': token() } })).newPage(), wrong = []; p.on('dialog', d => { wrong.push('dialog'); d.dismiss(); }); p.on('pageerror', e => wrong.push(e.message)); p.on('console', m => m.type() === 'error' && wrong.push(m.text()));
                await p.goto(at); await p.waitForSelector('.tv'); assert.match(await p.textContent('#count'), /^4 televízory$/); await p.screenshot({ path: path.join(SHOT, `view-${name}.png`) });
                await p.click('.tv:has-text("100 003")'); await p.waitForSelector('.fault'); assert.match(await p.textContent('#one'), /<img src=x onerror=alert\(1\)>/); assert.equal(await p.locator('#one img').count(), 0);
                if (name === 'phone') await p.click('#back'); await p.click('.tv:has-text("100 002")'); await p.waitForSelector('.fault'); assert.match(await p.textContent('.fault'), /Obraz vypadol/); await p.fill('input', 'Jano'); await p.click('form button'); await p.waitForFunction(() => /uložené/.test(document.getElementById('said').textContent)); assert.equal(await p.textContent('#one h1'), 'Jano');
                await p.screenshot({ path: path.join(SHOT, `view-${name}-one.png`), fullPage: true }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.deepEqual(wrong, []); n.call('100002', '-');
            }
        } finally { await b.close(); }
    });
    fs.rmSync(dir, { recursive: true }); console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
})();
