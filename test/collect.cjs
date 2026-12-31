// The collector and the reading of its files, against the made-up platform. The finder is a stand-in; FULL=1 uses the real ads.py.
const { mock, sounds, BREAK } = require('./mock.cjs'), { Collector, plain, group } = require('../ads/collect.js');
const { Platform } = require('../app/service/platform'), { Ads } = require('../app/service/ads'), { Shared } = require('../app/service/shared');
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), zlib = require('zlib'), { spawn } = require('child_process');
const P = 9950; let failed = 0;
// On Windows an antivirus may hold a new file for a moment.
const rename = fs.renameSync; fs.renameSync = (a, b) => { for (let i = 0; ; i++) try { return rename(a, b); } catch (e) { if (i > 40) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); } };
const test = async (name, f) => { try { console.log('OK  ', name, await f() || ''); } catch (e) { failed++; console.log('FAIL', name, e.message.split('\n').slice(0, 3).join(' ')); } };
(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collect-')), pub = path.join(dir, 'breaks'); fs.mkdirSync(pub);
    const m = mock(P + 1), base = `http://127.0.0.1:${P + 1}`, HOUR = 3600e3;
    const platform = new Platform({ base, allowed: ['127.0.0.1', 'localhost'], insecure: true, model: 'x' });
    await platform.login('divak@example.com', 'heslo&1', 's');
    let finder, ask, asked = [], known = 0, broken = 0;
    if (process.env.FULL) {
        fs.mkdirSync(path.join(__dirname, 'hls'), { recursive: true }); m.sound = true; await sounds();
        // The made-up server speaks plain http; nothing else about ads.py is changed.
        const start = `import sys,runpy,urllib.parse as u;sys.dont_write_bytecode=True;src=open(sys.argv[1],encoding='utf-8').read().replace("u.scheme != 'https' or u.hostname not in HOSTS or u.port not in (None, 443)","u.hostname != '127.0.0.1'");sys.argv=sys.argv[1:];exec(compile(src,sys.argv[0],'exec'),{'__name__':'__main__'})`;
        fs.mkdirSync(path.join(dir, 'prints'));
        finder = spawn('python', ['-c', start, path.join(__dirname, '../ads/ads.py')], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ADS_BIND: '127.0.0.1', ADS_PORT: String(P + 2), ADS_KEEP: '9', STATE_DIRECTORY: path.join(dir, 'prints'), FFMPEG: 'C:/ffmpeg/bin/ffmpeg.exe' } });
        const ads = new Ads({ host: '127.0.0.1', port: P + 2 }, platform); ask = (p, b) => ads.ask(p, b);
        await new Promise(r => setTimeout(r, 2500));
    } else ask = async (p, b) => {
        asked.push(p); if (broken-- > 0) throw new Error('ads 502');
        assert.ok(p === '/again' || /^http/.test(b.url)); if (p === '/ads' && !b.quick) known++;
        return { ads: [[150, 270.5], [590, 640]], want: Math.max(0, 4 - known), partial: false };
    };
    const make = o => new Collector({ platform, ask, dir: pub, state: path.join(dir, 'state.json'), stations: ['Kanál 1 JOJ', 'Kanál 4', 'Nie je'], depth: 2 * HOUR, pause: 0, wait: 0, log: () => {}, ...o });
    const files = () => Object.assign({}, ...fs.readdirSync(pub).map(f => JSON.parse(fs.readFileSync(path.join(pub, f), 'utf8')).channels).map(c => c)); 
    const all = () => fs.readdirSync(pub).flatMap(f => JSON.parse(fs.readFileSync(path.join(pub, f), 'utf8')).channels[1000] || []);
    let c = make();
    await test('names of stations', () => { assert.equal(plain('Markíza HD'), 'markiza'); assert.notEqual(plain('Prima Cool SK HD'), plain('Prima SK')); assert.equal(plain('JOJPlus HD'), plain('JOJPlus')); assert.deepEqual(['JOJ HD', 'Doma HD', 'Prima SK HD', 'Nova International HD'].map(group), ['joj', 'markiza', 'prima', 'nova']); });
    await test('reads what has ended, gives every recording back', async () => {
        const r = await c.round(); assert.ok(r.read >= 9, JSON.stringify(r)); assert.equal(r.left, 0); assert.equal(m.sessions.size, 0); assert.equal(m.most, 1);
        assert.ok(all().length >= 9, 'published ' + all().length); return r.read + ' programmes';
    });
    await test('the times are right, nothing but times is published', () => {
        for (const [start, stop, ads] of all()) {
            assert.equal(stop - start, 600e3);
            if (process.env.FULL) { const n = ((start - m.shift) / 600e3 % 4 + 4) % 4; assert.equal(ads.length, 2, new Date(start).toISOString() + JSON.stringify(ads)); BREAK.forEach(([a, b], i) => assert.ok(Math.abs(ads[i][0] - a - n * 7) < 8 && Math.abs(ads[i][1] - b - n * 7) < 8, JSON.stringify(ads))); }
            else assert.deepEqual(ads, [[150, 270.5], [590, 600]]);
        }
        const raw = fs.readdirSync(pub).map(f => fs.readFileSync(path.join(pub, f), 'utf8')).join(''); assert.doesNotMatch(raw, /token|http|divak|Rel/);
    });
    await test('nothing is read twice, not even after a restart', async () => { const n = m.created; c = make(); c.publish(); assert.equal((await c.round()).read, 0); assert.equal(m.created, n); });
    if (!process.env.FULL) {
        await test('too little known: not published yet', async () => { known = -100; const d = make({ state: path.join(dir, 's2.json'), dir: fs.mkdtempSync(path.join(dir, 'p')) }); await d.round(); assert.equal(fs.readdirSync(d.dir).length, 0); known = 100; });
        await test('later programmes make the earlier ones more exact', () => assert.ok(asked.includes('/again')));
        await test('a failure is tried again later, the recording is given back', async () => { broken = 1; const d = make({ state: path.join(dir, 's3.json') }); const k = (await d.todo())[0].key; await d.round(); assert.equal(m.sessions.size, 0); assert.equal(d.data.programmes[k].tries, 1); assert.ok(!(await d.todo()).some(p => p.key === k)); d.data.programmes[k].again = 1; assert.ok((await d.todo()).some(p => p.key === k)); });
        await test('a better finder looks at everything once more, without reading it again', async () => { const f = path.join(dir, 's10.json'), s = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); s.finder = 1; fs.writeFileSync(f, JSON.stringify(s)); const n = asked.length, k = m.created, d = make({ state: f }); await d.refine(); assert.ok(asked.length - n >= 9 && asked.slice(n).every(x => x === '/again')); assert.equal(m.created, k); });
        await test('missing in the archive: gives up after four tries', async () => { m.noArchive = true; const d = make({ state: path.join(dir, 's4.json'), dir: fs.mkdtempSync(path.join(dir, 'p')) }); for (let i = 0; i < 4; i++) { assert.ok((await d.round()).read > 0); Object.values(d.data.programmes).forEach(p => { if (p.again) p.again = 1; }); } assert.equal((await d.round()).read, 0); m.noArchive = false; });
        await test('no more than the hours allowed a day', async () => { const d = make({ state: path.join(dir, 's5.json'), hours: 0.4, dir: fs.mkdtempSync(path.join(dir, 'p')) }); assert.equal((await d.round()).read, 3); });
        await test('platform down: the round fails, nothing stays open', async () => { m.api = 'down'; await assert.rejects(make({ state: path.join(dir, 's6.json') }).round()); m.api = 'ok'; assert.equal(m.sessions.size, 0); });
        await test('a broken state file does not stop it', () => { fs.writeFileSync(path.join(dir, 's7.json'), '{"progr'); assert.deepEqual(make({ state: path.join(dir, 's7.json') }).data.programmes, {}); });
        await test('the whole archive: newest first, each once, the older lists are asked for only once', async () => {
            const d = make({ state: path.join(dir, 's9.json'), dir: fs.mkdtempSync(path.join(dir, 'p')), depth: 100 * HOUR, fresh: 2 * HOUR, stations: ['Kanál 1 JOJ'] }), n = () => m.calls.getProgramsForTimeInterval;
            const a = n(), l = await d.todo(), b = n(); await d.todo(); assert.equal(b - a, 4); assert.equal(n() - b, 1);
            assert.ok(l.length > 480, String(l.length)); assert.equal(new Set(l.map(p => p.key)).size, l.length); assert.ok(l.every((p, i) => !i || p.start < l[i - 1].start)); assert.ok(Date.now() - l[l.length - 1].start > 98 * HOUR);
            const hours = Date.prototype.getHours; try { for (const [h, ms] of [[12, 60000], [2, 0]]) { Date.prototype.getHours = () => h; assert.equal(d.rest(l[l.length - 1]), ms); assert.equal(d.rest(l[0]), 0); } } finally { Date.prototype.getHours = hours; }
        });
        await test('times are kept as long as the archive', () => { const d = make({ state: path.join(dir, 's8.json'), dir: fs.mkdtempSync(path.join(dir, 'p')) }), D = 24 * HOUR, p = n => ({ channel: 1000, start: Date.now() - n * D, stop: Date.now() - n * D + HOUR, ads: [], good: true, steps: 2 }); d.data.programmes = { a: p(13.9), b: p(15.1) }; d.save(); assert.deepEqual(Object.keys(d.data.programmes), ['a']); });
        await test('old days are put away', () => { fs.writeFileSync(path.join(pub, '2020-01-01.js'), '{}'); c.publish(); assert.ok(!fs.existsSync(path.join(pub, '2020-01-01.js'))); });
        // the reading in the app
        let hits = 0, mode = 'ok', names = [];
        const web = http.createServer((q, r) => { hits++; names.push(q.url); if (mode === 'hang') return; if (mode === 'junk') return r.end('<html>'); const f = path.join(pub, path.basename(q.url)); if (!/^\/breaks\/[\d-]+\.js$/.test(q.url) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } if (mode === 'bad') return r.end(JSON.stringify({ v: 1, channels: { 1000: all().map(p => [p[0], p[1], [[5, 1e9]]]) } })); assert.equal(q.headers['accept-encoding'], 'gzip'); r.writeHead(200, { 'content-encoding': 'gzip' }); r.end(zlib.gzipSync(fs.readFileSync(f))); }).listen(P + 3, '127.0.0.1');
        const fresh = () => new Shared({ base: `http://127.0.0.1:${P + 3}`, insecure: true }), at = all()[2];
        await test('the app reads it: one small file for all stations', async () => { const s = fresh(); const r = await s.find(1000, at[0] + 1000); assert.deepEqual(r, { known: true, ads: [[at[0] + 150e3, at[0] + 270.5e3], [at[0] + 590e3, at[1]]], until: at[1], stop: at[1], more: false }); for (let i = 0; i < 20; i++) await s.find(1000 + i, at[0]); assert.equal(hits, 1); assert.doesNotMatch(names[0], /1000/); });
        await test('unknown station or programme', async () => { const s = fresh(); assert.deepEqual(await s.find(1007, at[0]), { known: false }); assert.deepEqual(await s.find('__proto__', at[0]), { known: false }); assert.deepEqual(await s.find(1000, at[0] + 200e3), { known: false }); assert.deepEqual(await s.find(1000, NaN), { known: false }); assert.deepEqual(await new Shared({}).find(1000, at[0]), { known: false }); });
        for (const x of ['junk', 'bad', 'hang']) await test('server answers ' + x + ': the TV looks by itself', async () => { mode = x; const t = Date.now(); assert.deepEqual(await fresh().find(1000, at[0]), { known: false }); assert.ok(Date.now() - t < 7000); });
        web.close();
    }
    if (finder) finder.kill();
    setTimeout(() => { fs.rmSync(dir, { recursive: true, force: true }); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); }, 500);
})();
