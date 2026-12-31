// The page for signing in from a phone: what it takes and what it refuses.
const { Phone } = require('../app/service/phone.js'), http = require('http'), crypto = require('crypto'), assert = require('assert');
const PORT = 9899, sha = t => crypto.createHash('sha256').update(t, 'utf8').digest();
const ask = (method, path, body, headers) => new Promise((r, j) => { const q = http.request({ host: '127.0.0.1', port: PORT, method, path, headers, agent: false }, a => { let t = ''; a.on('data', d => t += d); a.on('end', () => r({ status: a.statusCode, text: t, headers: a.headers })); }); q.on('error', j); q.end(body); });
const seal = (key, account, n = crypto.randomBytes(16).toString('hex')) => {
    const c = Buffer.from(typeof account === 'string' ? account : JSON.stringify(account)); for (let i = 0; i < c.length; i++) c[i] ^= sha(key + '|e|' + n + '|' + (i >> 5))[i % 32];
    const s = key + '|m|'; return { n, c: c.toString('hex'), m: sha(s + sha(s + n + '|' + c.toString('hex')).toString('hex')).toString('hex') };
};
const send = b => ask('POST', '/send', typeof b === 'string' ? b : JSON.stringify(b)).then(r => r.status);
const me = { username: 'divak@example.com', password: 'žluťoučký & "kôň" 🐴 '.repeat(4) };
const tests = {
    'not offered where it is not wanted': async () => assert.deepEqual(await new Phone(false).ask(), {}),
    'an account gets through once, whatever is in the password': async p => { const k = (await p.ask()).url.split('#')[1]; assert.equal(await send(seal(k, me)), 200); assert.deepEqual((await p.ask()).account, me); assert.equal((await p.ask()).account, undefined); },
    'a wrong key, a changed or repeated message, nonsense': async p => {
        const k = (await p.ask()).url.split('#')[1], good = seal(k, me);
        assert.equal(await send(seal('0'.repeat(32), me)), 400); assert.equal(await send({ ...good, c: good.c.slice(0, -2) + '00' }), 400); assert.equal(await send({ ...good, c: good.c + '00' }), 400); assert.equal(await send({ ...good, n: '0'.repeat(32) }), 400);
        for (const x of ['', 'null', '[]', '{', '{"n":1}', '{"__proto__":{"n":"x"}}']) assert.equal(await send(x), 400);
        assert.equal(await send(seal(k, 'x')), 400); assert.equal(await send(seal(k, { username: 'a' })), 400); assert.equal((await p.ask()).account, undefined);
        assert.equal(await send(good), 200); assert.equal(await send(good), 400);
    },
    'guessing closes the page, then there is another key': async p => { const a = (await p.ask()).url; for (let i = 0; i < 20; i++) await send('{}').catch(() => {}); await assert.rejects(ask('GET', '/')); assert.notEqual((await p.ask()).url, a); },
    'other addresses, names and a flood are refused': async p => {
        await p.ask(); assert.equal((await ask('GET', '/', null, { Host: 'evil.example' })).status, 403); assert.equal((await ask('GET', '/../index.js')).status, 404); assert.equal((await ask('GET', '/api/channels')).status, 404); assert.equal((await ask('POST', '/api/login', '{}', { 'X-Moja-TV': '1' })).status, 404);
        await assert.rejects(send('x'.repeat(1e6))); const r = await ask('GET', '/'); assert.equal(r.status, 200); assert.ok(!r.headers['access-control-allow-origin']); assert.ok(!r.text.includes((await p.ask()).url.split('#')[1]));
    },
    'closed with the sign-in screen': async p => { await p.ask(); p.stop(); await assert.rejects(ask('GET', '/')); },
};
(async () => { let bad = 0; for (const n in tests) { const p = new Phone({ host: '127.0.0.1', port: PORT }); try { await tests[n](p); console.log('OK  ', n); } catch (e) { bad++; console.log('FAIL', n, e.message.split('\n')[0]); } p.stop(); await new Promise(r => setTimeout(r, 50)); } console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0); })();
