// The remote control and what the TV does by itself: power, home screen, volume.
(function () {
    const $ = id => document.getElementById(id), frame = $('app'), app = () => frame.contentWindow;
    let on = true, home = true, running = false, level = 30, levelTimer;
    frame.addEventListener('load', () => { if (running && app().volume) app().volume(level); });

    function show() {
        $('off').classList.toggle('on', !on);
        $('home').classList.toggle('on', home);
        if (running && app().putAway) app().putAway(!on || home);
        if (!home) frame.focus();
    }
    function start() {
        home = false;
        if (!running) { running = true; frame.src = '/start.html'; }
        show();
    }
    function quit() { running = false; home = true; frame.src = 'about:blank'; show(); }
    function sound(by) {
        level = Math.max(0, Math.min(100, level + by));
        if (running && app().volume) app().volume(level);
        $('level').firstElementChild.textContent = level;
        $('level').querySelector('u').style.width = level + '%';
        $('level').classList.add('on');
        clearTimeout(levelTimer);
        levelTimer = setTimeout(() => $('level').classList.remove('on'), 1800);
    }
    const does = {
        power() { on = !on; if (!on) quit(); show(); },
        home() { home = true; show(); },
        pad() { $('remote').classList.toggle('pad'); },
        louder: () => sound(1), quieter: () => sound(-1)
    };
    function act(b) {
        const what = b.dataset.do;
        if (what === 'pad' || what === 'power') return does[what]();
        if (!on) return;
        if (what) return does[what]();
        key(Number(b.dataset.key));
    }
    function key(code) {
        if (!on) return;
        if (home) { if (code === 13) start(); return; }
        if (app().press) app().press(code);
    }

    let hold;
    const release = () => { clearTimeout(hold); clearInterval(hold); document.querySelectorAll('.down-now').forEach(b => b.classList.remove('down-now')); };
    document.querySelectorAll('#remote button').forEach(b => {
        b.tabIndex = -1;
        b.addEventListener('mousedown', e => e.preventDefault()); // the field being typed in keeps the cursor
        b.addEventListener('pointerdown', e => {
            if (e.button) return;
            release();
            b.classList.add('down-now');
            act(b);
            if ('hold' in b.dataset) hold = setTimeout(() => { hold = setInterval(act, 130, b); }, 450);
        });
    });
    ['pointerup', 'pointercancel', 'blur'].forEach(n => window.addEventListener(n, release));
    $('tile').addEventListener('click', start);
    window.addEventListener('message', e => { if (e.source === app() && e.data === 'exit') quit(); });
    // The keyboard when the screen of the TV does not have it.
    const KEYS = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Enter: 13, Escape: 10009, PageUp: 427, PageDown: 428 };
    window.addEventListener('keydown', e => {
        const code = KEYS[e.key] || (/^\d$/.test(e.key) ? 48 + Number(e.key) : 0);
        if (code) { e.preventDefault(); key(code); }
    });

    // Another broadcast: a made-up one needs no account and takes no place among the viewers of a real one.
    const link = document.createElement('a'), demo = location.port === '8405';
    link.href = demo ? 'http://localhost:8395/simulator/' : '/simulator/demo';
    link.textContent = demo ? 'Späť na tvoj účet' : 'Skúšobné vysielanie bez účtu';
    link.addEventListener('click', () => { if (!demo) link.textContent = 'Pripravujem, asi 10 sekúnd…'; });
    if (!demo || /back/.test(location.search)) $('other').append(link);

    function fit() { $('stage').style.transform = `scale(${$('screen').clientWidth / 1920})`; }
    new ResizeObserver(fit).observe($('screen'));
    const clock = () => { $('time').textContent = new Date().toLocaleTimeString('sk', { hour: 'numeric', minute: '2-digit' }); };
    clock(); setInterval(clock, 5000); fit(); show();
})();
