// A stand-in for the TV platform: sign-in pages, DWR calls and a live stream, with faults on demand.
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const HLS = path.join(__dirname, 'hls');
function mock(port, second) {
    const m = { dead: 1005, born: Date.now(), shift: (Date.now() - 300e3) % 600e3, cdn: 'ok', api: 'ok', signedIn: new Set(), logins: 0, serials: new Set(), sessions: new Map(), created: 0, max: 0, calls: {}, account: 'divak@example.com/heslo&1' };
    const a = `http://127.0.0.1:${port}`, b = `http://localhost:${port}`;
    const cookie = (r, n) => ((r.headers.cookie || '').match(new RegExp('(?:^|; )' + n + '=([^;]*)')) || [])[1];
    const js = v => JSON.stringify(v).replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).replace(/"(\w+)":/g, '$1:').replace(/"@D(\d+)"/g, 'new Date($1)');
    const chans = Array.from({ length: 60 }, (_, i) => ({ EPGId: String(i + 1), categories: [i % 20 === 19 ? 1201 : i % 2 ? 1204 : 1205], hidden: false, catchupStatus: i === 3 ? 'DISABLED' : 'BLACKLIST', catchupDays: 14, id: 1000 + i, logo: 'x.png', name: 'Kanál ' + (i + 1) + (i ? '' : ' JOJ'), number: 10 + i }));
    const server = http.createServer((req, res) => {
        let body = ''; req.on('data', d => body += d); req.on('end', () => {
            const u = new URL(req.url, a);
            const html = (t, h) => { res.writeHead(200, { 'Content-Type': 'text/html', ...h }); res.end(t); };
            const go = (to, h) => { res.writeHead(302, { Location: to, ...h }); res.end(); };
            if (u.pathname.startsWith('/cdn/')) {
                if (m.cdn === 'down') { res.writeHead(503); return res.end(); }
                if (m.cdn === 'hang') return;
                const token = u.searchParams.get('token');
                const f = path.join(HLS, path.basename(u.pathname).replace('poor-', ''));
                if (f.endsWith('.m3u8') && !m.sessions.has(token)) { res.writeHead(403); return res.end(); }
                const list = t => { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Access-Control-Allow-Origin': '*' }); res.end(t); };
                if (u.pathname.includes('/poor-')) m.poor = (m.poor || 0) + 1;
                if (/top\.m3u8$/.test(f)) { const name = f.endsWith('livetop.m3u8') ? 'live' : 'arch'; return list(`#EXTM3U\n${m.sound && name === 'arch' ? `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="x",URI="sound.m3u8?token=${token}"\n` : ''}#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=160x90\npoor-${name}.m3u8?token=${token}\n#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=320x180\n${name}.m3u8?token=${token}\n`); }
                if (/sound\d*\.(m3u8|ts)$/.test(f) && m.noSound) { res.writeHead(403); return res.end(); }
                if (f.endsWith('sound.m3u8')) { const at = m.starts[token], n = ((at - m.shift) / 600e3 % 4 + 4) % 4, l = fs.readFileSync(path.join(HLS, `sound${n}.m3u8`), 'utf8'); (m.heard = m.heard || []).push(at); return list(l); }
                const age = Date.now() - m.archived;
                if (f.endsWith('arch.m3u8') && age < 600e3) { const l = fs.readFileSync(f, 'utf8').replace('#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-PLAYLIST-TYPE:EVENT').split('#EXTINF'); return list(l.slice(0, 1 + Math.floor(age / 6000)).join('#EXTINF')); }
                if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
                res.writeHead(200, { 'Content-Type': f.endsWith('.ts') ? 'video/MP2T' : 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
                // The live list is replaced every two seconds: open it as briefly as possible, or Windows refuses the new one.
                return f.endsWith('.m3u8') ? res.end(fs.readFileSync(f)) : fs.createReadStream(f).pipe(res);
            }
            if (m.api === 'hang') return;
            if (m.api === 'down') return req.socket.destroy();
            if (u.pathname === '/pctv/' ) return html(`<form id="hauth-login-form" action="${a}/hauth/auth" method="post"><input type="hidden" name="client_id" value="x"><input type="hidden" name="state" value="a&amp;b"><input type="submit" value="Go"></form>`);
            if (u.pathname === '/hauth/auth') return go(`${b}/oauth2/authorize?state=${encodeURIComponent(new URLSearchParams(body).get('state'))}`);
            if (u.pathname === '/oauth2/authorize') return u.searchParams.get('state') === 'a&b' ? go('/oauth2/account', { 'Set-Cookie': 'PHPSESSID=p1; path=/' }) : html('bad state');
            if (u.pathname === '/oauth2/account') return html('<form method="post" action="/oauth2/account/login"><input type="email" name="username" value=""/><input type="password" name="current_password"/></form>');
            if (u.pathname === '/oauth2/account/login') {
                m.logins++; const q = new URLSearchParams(body);
                if (cookie(req, 'PHPSESSID') !== 'p1') return html('no session');
                if (q.get('username') + '/' + q.get('current_password') !== m.account) return go('/oauth2/account');
                return go(`${a}/pctv/Login?code=1`);
            }
            if (u.pathname === '/pctv/Login' && req.method === 'GET') return html(`<base href="//127.0.0.1:${port}/pctv/" /><form id="hauth-continue-form" name="login" action="Login" method="post"><input type="hidden" name="code" value="${u.searchParams.get('code')}"></form>`);
            if (u.pathname === '/pctv/Login') { const q = new URLSearchParams(body); if (q.get('code') !== '1' || !q.get('serial') || !q.get('model')) return html('<form id="hauth-login-form"></form>'); m.serials.add(q.get('serial')); const id = 'J' + Math.random(); m.signedIn.add(id); return go('/pctv/home', { 'Set-Cookie': `JSESSIONID=${id}; path=/pctv; HttpOnly` }); }
            if (u.pathname === '/pctv/home') return html('<html>home</html>');
            const call = /CentreServer\.(\w+)\.dwr|__System\.(generateId)\.dwr/.exec(u.pathname);
            if (!call) { res.writeHead(404); return res.end(); }
            const name = call[1] || call[2]; m.calls[name] = (m.calls[name] || 0) + 1;
            const p = {}; body.split('\n').forEach(l => { const i = l.indexOf('='); p[l.slice(0, i)] = l.slice(i + 1); });
            const val = k => { const [, t, v] = /^(\w+):([\s\S]*)$/.exec(p[k]) || []; return t === 'number' ? +v : t === 'null' ? null : t === 'array' ? v.slice(1, -1).split(',').map(r => val(r.split(':')[1])) : v && decodeURIComponent(v); };
            const ok = v => res.end(`throw 'x';\n//#DWR-REPLY\n(function(){\r\nif(!window.dwr)return;\r\nvar dwr=window.dwr._[0];\nvar s0=[];\r\ndwr.engine.remote.handleCallback("${p.batchId}","0",${js(v)});\n})();\n//#DWR-END#\n`);
            const bad = (c, t) => res.end(`throw 'x';\n//#DWR-REPLY\n(function(){\r\nvar dwr=window.dwr._[0];\ndwr.engine.remote.handleException("${p.batchId}","0",{javaClassName:"${c}",message:"${t}"});\n})();`);
            if (name === 'generateId') return ok('dwr1');
            if (cookie(req, 'DWRSESSIONID') !== 'dwr1' || !p.scriptSessionId.startsWith('dwr1/')) return res.end("//#DWR-REPLY\ndwr.engine.remote.handleBatchException({ name:'java.lang.SecurityException', message:'CSRF Security Error' }, '0');");
            if (!m.signedIn.has(cookie(req, 'JSESSIONID'))) return bad('fi.NoAuthenticatedClientException', 'Session timed out');
            if (name === 'getChannels') return ok(chans);
            if (name === 'getChannelCategories') return ok([{ id: 1204, name: 'Slovenské', orderIndex: 5 }, { id: 1205, name: 'České', orderIndex: 6 }, { id: 1201, name: 'Erotické', orderIndex: 100 }]);
            if (name === 'getProgramsForOffsetInterval') { const n = Date.now(); return ok(val('c0-param0').flatMap(id => [{ EPGChannelId: id, title: 'Film „' + id + '“', start: n - 1800e3, stop: n + 1800e3, description: 'Opis <b>' + id }, { EPGChannelId: id, title: 'Správy', start: n + 1800e3, stop: n + 3600e3, description: null }])); }
            if (name === 'createTVSession') { const id = val('c0-param0'); if (id === m.dead) return ok(null); const s = 's' + (++m.created); m.sessions.set(s, id); m.max = Math.max(m.max, m.sessions.size); return ok({ id: s, playbackUrl: `${a}/cdn/livetop.m3u8?token=${s}`, end: '@D' + (Date.now() + (m.short || 902000)) }); }
            const T = 600e3, slot = x => Math.floor((x - m.shift) / T); // the current programme began 5 minutes before the start
            if (name === 'getProgramsForTimeInterval') { const o = []; for (let t = slot(val('c0-param1')) * T + m.shift; t < val('c0-param2'); t += m.half ? T / 2 : T) o.push({ EPGChannelId: val('c0-param0')[0], title: 'Relácia ' + new Date(t).toISOString().slice(5, 16), start: t, stop: t + (m.half ? T / 2 : T), description: 'Opis', catchupAllowed: !m.half && (slot(m.born) - slot(t)) % 7 === 4 ? false : null }); return ok(o); }
            // half: programmes of five minutes, each recording goes on over the next one
            if (name === 'getRecordingOnChannelAtTime' && m.half) { const t = Math.floor((val('c0-param1') - m.shift) / T * 2) * T / 2 + m.shift, id = 5e9 + Math.round(t / 1000) % 1e9; (m.recs = m.recs || {})[id] = t; return ok({ id, startTime: '@D' + t, stopTime: '@D' + (t + T) }); }
            if (name === 'getRecordingOnChannelAtTime') { const t = slot(val('c0-param1')) * T + m.shift; return ok(val('c0-param0') === 1003 || m.noArchive ? null : { id: val('c0-param0') * 1e6 + slot(t) % 1e6, startTime: '@D' + t, stopTime: '@D' + (t + T) }); }
            if (name === 'createRecordingSession') { const id = val('c0-param0'), hi = Math.floor(slot(Date.now()) / 1e6) * 1e6, t = m.recs && m.recs[id] || (hi + id % 1e6) * T + m.shift; const s = 'a' + (++m.created); m.sessions.set(s, id); m.most = Math.max(m.most || 0, m.sessions.size); m.archived = t; (m.starts = m.starts || {})[s] = t; return ok({ id: s, playbackUrl: `${a}/cdn/top.m3u8?token=${s}`, end: '@D' + (Date.now() + 902000), recordingStart: '@D' + t, recordingEnd: '@D' + (t + T), skipForwardAllowed: m.forbid ? false : id < 1002e6 && id >= 1001e6 ? false : true, skipForwardGracePeriodSeconds: 1, maxPauseDuration: m.pause || 300, bookmark: (m.places || {})[id] || 0 }); }
            if (name === 'extendSession') return m.sessions.has(val('c0-param0')) ? ok('@D' + (Date.now() + val('c0-param1'))) : bad('x', 'gone');
            if (name === 'expireSession') { const id = m.sessions.get(val('c0-param0')), pl = val('c0-param1'); if (id && pl >= 0) (m.places = m.places || {})[id] = pl; m.sessions.delete(val('c0-param0')); return ok(null); }
            return bad('x', 'unknown');
        });
    });
    server.listen(port);
    m.close = () => server.close();
    return m;
}
// The sound of four programmes: each has the same opening titles and its own music, and breaks with the same commercials in another order (really: never more than a minute in the same one),
// with something new in the middle, as in real ones.
const BREAK = [[150, 270], [390, 510]];
function sounds() {
    const R = 16000, rnd = s => () => (s = Math.imul(s ^ s >>> 15, 2246822519) + 0x9e3779b9 | 0, ((s ^ s >>> 13) >>> 0) / 4294967296);
    // Noise with a hill somewhere else every quarter of a second: as full of detail as speech or music.
    const music = (seed, seconds) => { const r = rnd(seed), o = new Int16Array(seconds * R); let c = 0, y1 = 0, y2 = 0; for (let i = 0; i < o.length; i++) { if (i % 4000 === 0) c = 1.9 * Math.cos(2 * Math.PI * (300 + 2700 * r()) / R); const y = 1500 * (r() - .5) + c * y1 - .9025 * y2; y2 = y1; y1 = y; o[i] = y; } return o; };
    const ads = Array.from({ length: 16 }, (_, i) => music(1000 + i, 15));
    const titles = music(999, 90);
    return Promise.all([0, 1, 2, 3].map(n => new Promise(done => {
        const pcm = music(77 + n, 600); pcm.set(titles, 25 * R);
        BREAK.forEach(([a], k) => { for (let i = 0; i < 8; i++) pcm.set(ads[k * 8 + (i * [1, 3, 5, 7][n] + n) % 8], (a + n * 7 + i * 15) * R); pcm.set(music(500 + n * 2 + k, 8), (a + n * 7 + 56) * R); });
        const f = spawn(process.env.FFMPEG || 'C:/ffmpeg/bin/ffmpeg.exe', ['-loglevel', 'error', '-y', '-f', 's16le', '-ar', String(R), '-ac', '1', '-i', 'pipe:0', '-ac', '2', '-ar', '48000', '-c:a', 'aac', '-b:a', '128k', '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', path.join(HLS, `sound${n}.m3u8`)]);
        f.on('close', done); f.stdin.end(Buffer.from(pcm.buffer));
    })));
}
function stream() {
    fs.rmSync(HLS, { recursive: true, force: true }); fs.mkdirSync(HLS);
    require('child_process').execFileSync(process.env.FFMPEG || 'C:/ffmpeg/bin/ffmpeg.exe', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=600', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '20', '-b:v', '200k', '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', path.join(HLS, 'arch.m3u8')]);
    return spawn(process.env.FFMPEG || 'C:/ffmpeg/bin/ffmpeg.exe', ['-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=300', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '50', '-b:v', '400k', '-c:a', 'aac', '-ar', '48000', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '6', '-hls_flags', 'delete_segments', path.join(HLS, 'live.m3u8')], { stdio: 'inherit' });
}
module.exports = { mock, stream, sounds, BREAK };
