// Reports of faults: the receiving side, its limits, and what the service of the app sends.
const assert = require('assert'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const { Notes } = require('../ads/notes.js'), { Shared } = require('../app/service/shared.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')); let now = Date.UTC(2027, 0, 1, 12);
const n = new Notes({ dir, now: () => now, file: 3000, day: 9000, tvs: 4 }), good = (tv, lines = ['20:15:01 one']) => JSON.stringify({ v: 1, tv, app: '1.9.0', model: 'QE65Q90R', lines });
const read = tv => { try { return fs.readFileSync(path.join(dir, new Date(now).toISOString().slice(0, 10), tv + '.txt'), 'utf8'); } catch { return ''; } };
let bad = 0; const test = async (name, f) => { try { await f(); console.log('OK  ', name); } catch (e) { bad++; console.log('FAIL', name, e.message.split('\n').slice(0, 6).join(' ')); } };
(async () => {
    const s = n.server(); await new Promise(r => s.listen(0, '127.0.0.1', r)); const at = 'http://127.0.0.1:' + s.address().port;
    const post = (body, headers = {}, p = '/notes', method = 'POST') => fetch(at + p, { method, headers, body: method === 'GET' ? undefined : body }).then(r => r.status, () => 'cut');
    await test('a report is kept, with the address it came from', async () => { assert.equal(await post(good('482193'), { 'x-real-ip': '198.51.100.7' }), 200); assert.equal(read('482193'), '1.9.0 QE65Q90R 198.51.100.7 | 20:15:01 one\n'); });
    await test('an address that is none', async () => { await post(good('482194'), { 'x-real-ip': '../../x' }); assert.match(read('482194'), /^1\.9\.0 QE65Q90R \? \|/); });
    await test('what is not a report is refused', async () => { for (const b of ['', '{', 'null', '[]', '{"v":1}', good('../../a'), good('12345'), good(482193), good('482193', []), good('482193', Array(60).fill('x')), JSON.stringify({ v: 1, tv: ['482193'], lines: ['x'] })]) assert.equal(await post(b), 400, b); assert.equal(read('482193').split('\n').length, 2); });
    await test('nothing can be read, nothing else is there', async () => { assert.equal(await post('', {}, '/notes', 'GET'), 404); assert.equal(await post(good('482193'), {}, '/notes/482193'), 404); assert.equal(await post('', {}, '/', 'GET'), 404); });
    await test('too long is cut off', async () => { assert.ok([413, 'cut'].includes(await post('x'.repeat(200000)))); });
    await test('no colours of a terminal, new lines, mails, addresses or keys', async () => { await post(good('482195', ['a\u001b[31mred\nb jan@firma.sk https://x.sk/a?token=1 0123456789abcdef0123456789abcdef PLAYER_ERROR_CONNECTION_FAILED \u202e', { a: 1 }])); assert.equal(read('482195').split(' | ')[1], 'a [31mred b (mail) (address) (key) PLAYER_ERROR_CONNECTION_FAILED\n'); });
    await test('one TV cannot fill the disk, others still get through', async () => { for (let i = 0; i < 40; i++) assert.equal(await post(good('482193', ['x '.repeat(140)])), 200); assert.ok(read('482193').length <= 3000); await post(good('482194')); assert.equal(read('482194').split('\n').length, 3); });
    await test('only so many TVs a day', async () => { await post(good('100001')); await post(good('100002')); assert.ok(read('100001') && !read('100002')); });
    await test('a name for a TV, in the list and only there', () => { n.call('482194', 'Jano, chata\u001b'); assert.match(n.list().join('\n'), /482194 {2}Jano, chata {2}2027-01-01 {2}1\.9\.0 QE65Q90R/); assert.match(n.one('482194'), /^--- 2027-01-01\n/); n.call('482194', '-'); assert.match(n.list().join('\n'), /482194 {2}\(no name\)/); });
    await test('a sign of life: in the list without a line, until two weeks later; made-up TVs cannot fill it', () => {
        const d2 = path.join(dir, 'hello'); let t = Date.UTC(2027, 0, 1, 12); const m = new Notes({ dir: d2, now: () => t, tvs: 3 });
        const hello = (tv, o = {}, ip = '198.51.100.9') => m.add(JSON.stringify({ v: 1, tv, app: '1.9.8', model: 'UE55TU7092', lines: [], hello: true, ...o }), ip), file = x => fs.existsSync(path.join(d2, '2027-01-01', x + '.txt'));
        assert.equal(hello('700001'), 200); assert.equal(hello('700001'), 200); assert.ok(!file('700001'));
        assert.deepEqual(m.seen()['700001'], { at: t, app: '1.9.8', model: 'UE55TU7092', ip: '198.51.100.9', days: ['2027-01-01'] });
        assert.match(m.list().join('\n'), /^700001 {2}\(no name\) {2}2027-01-01 {2}1\.9\.8 UE55TU7092 198\.51\.100\.9 {2}lines 0, faults 0$/);
        for (const o of [{ hello: 1 }, { hello: undefined }, { tv: '__prot' }, { tv: 700001 }]) assert.equal(hello('700002', o), 400);
        for (let i = 0; i < 30; i++) hello(String(800000 + i)); assert.equal(Object.keys(m.seen()).length, 3);
        t += 13 * 86400e3; assert.equal(hello('700001', { app: '1.9.9' }), 200); assert.deepEqual([m.seen()['700001'].app, m.seen()['700001'].days], ['1.9.9', ['2027-01-01', '2027-01-14']]);
        t += 86400e3; hello('700005'); assert.deepEqual(Object.keys(m.seen()).sort(), ['700001', '700005']); assert.deepEqual(m.seen()['700001'].days, ['2027-01-14']);
    });
    await test('after two weeks it is gone', async () => { now += 13 * 86400e3; await post(good('100003')); assert.ok(fs.existsSync(path.join(dir, '2027-01-01'))); now += 86400e3; await post(good('100003')); assert.ok(!fs.existsSync(path.join(dir, '2027-01-01'))); assert.ok(read('100003')); });
    const a = new Shared({ base: at, insecure: true });
    await test('the app: without a number nothing is sent', async () => { let asked = 0; s.on('request', () => asked++); for (const x of [undefined, '', '12345', '48219x']) assert.deepEqual(await a.note(x, ['x'], '1.9.0'), { off: true }); assert.equal(asked, 0); assert.deepEqual(await new Shared({}).note('482193', ['x'], '1'), { off: true }); });
    await test('the app: with one it arrives', async () => { assert.deepEqual(await a.note('555555', ['20:00:00 čierny obraz'], '1.9.0'), {}); assert.match(read('555555'), /\| 20:00:00 čierny obraz\n$/); });
    await test('the app: a server that is down or busy is tried later', async () => { const b = http.createServer((q, r) => { r.statusCode = 503; r.end(); }); await new Promise(r => b.listen(0, '127.0.0.1', r)); await assert.rejects(new Shared({ base: 'http://127.0.0.1:' + b.address().port, insecure: true }).note('555555', ['x'], '1'), { code: 'NET' }); });
    fs.rmSync(dir, { recursive: true }); console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
})();
