// Playlists of a recording that is still being made, and pieces that are not there yet.
const assert = require('assert'), { Lists } = require('../app/service/lists.js');
let bad = 0; const test = async (n, f) => { try { await f(); console.log('OK  ', n); } catch (e) { bad++; console.log('FAIL', n, e.message.split('\n').slice(0, 9).join(' ')); } };
(async () => {
    let there = 10, loads = 0, over = false, down = false;
    const web = { open: async u => { loads++; if (down) throw new Error('down'); if (/top/.test(u)) return { status: 200, url: u, text: '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="s/a.m3u8?t=1"\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1920x1080\nv/v.m3u8?t=1\n' };
        return { status: 200, url: u, text: '#EXTM3U\n#EXT-X-TARGETDURATION:6\n' + Array.from({ length: there }, (_, i) => `#EXTINF:6.000,\np${i}.ts?t=1`).join('\n') + (over ? '\n#EXT-X-ENDLIST' : '') + '\n' }; } };
    const names = t => t.split('\n').filter(l => l && l[0] !== '#'), sum = t => (t.match(/#EXTINF:[\d.]+/g) || []).reduce((n, l) => n + Number(l.slice(8)), 0);
    const l = new Lists(web), a = await l.open('https://x/top.m3u8', { close: true, length: 120 }), base = a.path.replace('index.m3u8', '');
    await test('the copy is as long as the whole recording and ends', async () => { const t = await l.get(base + '1.m3u8'); assert.equal(sum(t), 120); assert.match(t, /#EXT-X-ENDLIST\n$/); assert.equal(names(t)[9], 'https://x/v/p9.ts?t=1'); assert.equal(names(t)[10], '1-10.ts'); });
    await test('sound the same', async () => { const t = await l.get(base + '0.m3u8'); assert.equal(sum(t), 120); assert.equal(names(t)[10], '0-10.ts'); });
    await test('a piece is given once it is there', async () => { setTimeout(() => { there = 11; }, 1500); const n = loads, t = Date.now(); assert.equal(await l.piece(base + '1-10.ts'), 'https://x/v/p10.ts?t=1'); assert.ok(Date.now() - t > 1400); assert.ok(loads - n < 4, 'loads ' + (loads - n)); });
    await test('many asked at once load the list once', async () => { there = 14; const n = loads; await new Promise(r => setTimeout(r, 2100)); const x = await Promise.all([11, 12, 13].map(i => l.piece(base + `1-${i}.ts`))); assert.equal(x[2], 'https://x/v/p13.ts?t=1'); assert.equal(loads - n, 1); });
    await test('a short fault does not matter', async () => { down = true; setTimeout(() => { down = false; there = 15; }, 1000); assert.equal(await l.piece(base + '1-14.ts'), 'https://x/v/p14.ts?t=1'); });
    await test('the next recording opened: the one playing goes on, an older one does not', async () => { there = 16; const b = await l.open('https://x/top.m3u8', { close: true, length: 120 }); assert.equal(await l.piece(base + '1-15.ts'), 'https://x/v/p15.ts?t=1'); assert.ok(await l.get(b.path)); await l.open('https://x/top.m3u8', { close: true }); assert.equal(l.piece(base + '1-15.ts'), null); assert.equal(l.get(a.path), null); });
    await test('without a length it ends where it ends now', async () => { const c = await l.open('https://x/top.m3u8', { close: true }); assert.equal(sum(await l.get(c.path.replace('index', '1'))), 96); });
    await test('the recording ended sooner: the piece is refused at once', async () => { const d = await l.open('https://x/top.m3u8', { close: true, length: 120 }); over = true; const t = Date.now(); assert.equal(await l.piece(d.path.replace('index.m3u8', '1-19.ts')), null); assert.ok(Date.now() - t < 500); });
    await test('other paths and keys are nothing', async () => { assert.equal(l.piece('/list/' + '0'.repeat(32) + '/1-1.ts'), null); assert.equal(l.piece('/list/x/1-1.ts'), null); assert.equal(l.get('/list/../1.m3u8'), null); });
    await test('says why a piece did not come', async () => { assert.match(l.trouble.text, /piece 19: the recording ended at 16/); });
    // Pieces through the app, from a server with faults.
    const http = require('http'), { Web } = require('../app/service/web.js'), body = Buffer.alloc(300000, 7); let plan = [], asked = 0;
    const cdn = http.createServer((q, r) => { asked++; const how = plan.shift(); if (how === 404) { r.writeHead(404); return r.end(); } if (how === 'reset') return q.socket.destroy(); if (how === 'cut') { r.writeHead(200, { 'Content-Length': body.length }); r.write(body.slice(0, 1000)); return setTimeout(() => q.socket.destroy(), 50); } r.writeHead(200, { 'Content-Length': body.length }); r.end(body); });
    await new Promise(r => cdn.listen(0, '127.0.0.1', r)); const from = `http://127.0.0.1:${cdn.address().port}/p.ts`, w = new Web({ allowed: ['127.0.0.1'], insecure: true }); let why = '';
    const app = http.createServer((q, r) => w.pipe(q.url === '/bad' ? 'http://example.com/' : from, r, x => { why = x; })); await new Promise(r => app.listen(0, '127.0.0.1', r));
    const get = (path = '/', leave) => new Promise((ok, no) => { const q = http.get({ port: app.address().port, host: '127.0.0.1', path, agent: false }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => ok({ code: r.statusCode, size: Buffer.concat(c).length })); }); q.on('error', no); if (leave) setTimeout(() => q.abort(), leave); });
    await test('a piece that fails comes at the next try', async () => { plan = [404, 'reset', 'cut']; asked = 0; const r = await get(); assert.deepEqual(r, { code: 200, size: body.length }); assert.equal(asked, 4); });
    await test('no fault: asked for once', async () => { asked = 0; assert.equal((await get()).size, body.length); assert.equal(asked, 1); });
    await test('the player left: nobody asks any more', async () => { plan = Array(9).fill(404); asked = 0; await get('/', 500).catch(() => {}); const n = asked; await new Promise(r => setTimeout(r, 1800)); assert.equal(asked, n); plan = []; });
    await test('it never comes: refused, with the reason', async () => { plan = Array(9).fill(404); const r = await get(); assert.equal(r.code, 502); assert.match(why, /404, tries 7/); });
    await test('another server is refused', async () => { assert.equal((await get('/bad')).code, 502); });
    console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
})();
