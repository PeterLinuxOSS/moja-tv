// A strict stand-in for Samsung's AVPlay over a <video>: refuses calls in a wrong state, answers late,
// sends stray events after closing and pauses to gather data. Runs in the page (addInitScript).
module.exports = function (seed) {
    let x = seed * 31 + 7; const rnd = n => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor(x / 65536) % n; };
    let v; const fresh = () => { if (v) { v.removeAttribute('src'); v.load(); } const e = v = window.__v = document.createElement('video'); v.muted = true; v.crossOrigin = 'anonymous'; e.addEventListener('error', () => { if (e === v && state !== 'NONE' && v.getAttribute('src')) say('onerror', 'PLAYER_ERROR_CONNECTION_FAILED ' + (v.error && v.error.code + ' ' + v.error.message)); }); };
    const refused = window.__refused = {}; let state = 'NONE', L = {}, life = 0, seeking = false, gather = false, last = -1, waited = 0, sizes = null;
    const need = (what, ...ok) => { if (!ok.includes(state) || what === 'seekTo' && seeking) { const k = what + ' in ' + state + (seeking ? ' while seeking' : ''); refused[k] = (refused[k] || 0) + 1; const e = new Error(k); e.name = 'InvalidStateError'; throw e; } };
    const say = (name, ...a) => { const l = L, n = life; setTimeout(() => { if (l[name] && (n === life || rnd(2))) l[name](...a); }, rnd(120)); }; // sometimes too late
    setInterval(() => {
        if (state !== 'PLAYING' || seeking) return;
        const t = Math.round(v.currentTime * 1000);
        if (v.ended) { state = 'IDLE'; say('onstreamcompleted'); return; }
        if (gather) return;
        if (t !== last) { last = t; waited = 0; say('oncurrentplaytime', t); if (rnd(90) === 0) { gather = true; v.pause(); say('onbufferingstart'); setTimeout(() => { gather = false; say('onbufferingcomplete'); if (state === 'PLAYING') v.play().catch(() => {}); }, 300 + rnd(9000)); } }
        else if (++waited === 4) { say('onbufferingstart'); v.play().catch(() => {}); } else if (waited === 44) say('onbufferingcomplete');
    }, 500);
    fresh();
    window.webapis = { avplay: {
        getState: () => state,
        open(u) { need('open', 'NONE', 'IDLE'); state = 'IDLE'; life++; seeking = gather = false; last = -1; waited = 0; fresh(); v.src = u; v.play().catch(() => {}); /* Edge cannot read a live stream that starts playing later */ },
        setListener(l) { need('setListener', 'IDLE'); L = l; },
        setBufferingParam(o, u, n) { need('setBufferingParam', 'IDLE'); if (!/^PLAYER_BUFFER_FOR_(PLAY|RESUME)$/.test(o) || u !== 'PLAYER_BUFFER_SIZE_IN_SECOND' || n < 4) throw new Error('InvalidValuesError'); sizes = n; },
        setDisplayRect() { need('setDisplayRect', 'IDLE', 'READY', 'PLAYING', 'PAUSED'); }, setDisplayMethod() { need('setDisplayMethod', 'IDLE', 'READY', 'PLAYING', 'PAUSED'); },
        prepareAsync(ok, bad) { need('prepareAsync', 'IDLE'); const n = life, t0 = Date.now(); say('onbufferingstart'); const wait = () => { if (n !== life || state !== 'IDLE') { if (rnd(3) === 0) bad({ name: 'AbortError' }); return; } if (v.error || Date.now() - t0 > 20000) return bad({ name: 'PLAYER_ERROR_CONNECTION_FAILED ' + (v.error ? v.error.code + ' ' + v.error.message : 'late') }); if (v.readyState >= 2) { state = 'READY'; say('onbufferingcomplete'); return ok(); } setTimeout(wait, 150); }; setTimeout(wait, 100 + rnd(500)); },
        play() { need('play', 'READY', 'PLAYING', 'PAUSED'); state = 'PLAYING'; v.play().catch(() => {}); },
        pause() { need('pause', 'PLAYING', 'PAUSED'); state = 'PAUSED'; v.pause(); },
        seekTo(ms, ok, bad) { need('seekTo', 'IDLE', 'READY', 'PLAYING', 'PAUSED'); seeking = true; const n = life; v.pause(); setTimeout(() => { if (n !== life) { if (rnd(3) === 0) ok(); return; } seeking = false; last = -1; if (rnd(25) === 0) return bad({ name: 'PLAYER_ERROR_SEEK_FAILED' }); v.currentTime = ms / 1000; if (state === 'PLAYING') v.play().catch(() => {}); ok(); }, 80 + rnd(1400)); },
        stop() { if (state === 'NONE') need('stop', 'IDLE'); state = 'IDLE'; life++; seeking = gather = false; v.pause(); },
        close() { state = 'NONE'; life++; seeking = gather = false; v.removeAttribute('src'); v.load(); },
        getCurrentStreamInfo() { need('getCurrentStreamInfo', 'READY', 'PLAYING', 'PAUSED'); return [{ type: 'VIDEO', extra_info: JSON.stringify({ Height: String(v.videoHeight) }) }]; }
    } };
};
