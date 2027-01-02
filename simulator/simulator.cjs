// A television with a remote control on a computer. "demo": a made-up broadcast, no account needed (wants ffmpeg).
// --no-window only serves it. Closing the window ends everything.
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const dev = require('../dev.cjs');
const demo = process.argv.includes('demo'), PORT = demo ? 8405 : 8395, url = `http://localhost:${PORT}/simulator/`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

// The app gets what a TV adds to a page, before its own scripts.
function front(req, res) {
    const name = req.url.split('?')[0];
    const send = (text, type) => { res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(text); return true; };
    if (name === '/start.html' || name === '/index.html') {
        const page = fs.readFileSync(path.join(__dirname, '../app', name), 'utf8');
        return send(page.replace('<head>', () => `<head>\n<script>window.demo = ${demo};</script><script src="/simulator/tv.js"></script>`), TYPES['.html']);
    }
    if (name === '/simulator/demo' && !demo) { startDemo(res); return true; }
    const own = { '/simulator/': 'index.html', '/simulator/tv.js': 'tv.js', '/simulator/remote.js': 'remote.js', '/simulator/look.css': 'look.css' }[name];
    return !!own && send(fs.readFileSync(path.join(__dirname, own)), TYPES[path.extname(own)]);
}

function browser() {
    const places = [process.env.BROWSER_EXE, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'];
    return places.find(p => p && fs.existsSync(p));
}

// A profile of its own: the sign-in stays there, and the browser ends with the window.
function open(done) {
    const exe = browser();
    if (!exe) { console.log('Edge or Chrome not found, open ' + url); return; }
    const data = path.join(os.homedir(), '.moja-tv-simulator', demo ? 'demo' : 'tv');
    spawn(exe, ['--app=' + url, '--user-data-dir=' + data, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--window-size=1400,820', '--hide-crash-restore-bubble'], { stdio: 'ignore' }).on('exit', done);
}

// The made-up broadcast is a program of its own; the page goes there once it is ready.
let other = null;
function startDemo(res) {
    const there = 'http://localhost:8405/simulator/?back', until = Date.now() + 40000;
    if (!other) other = spawn(process.execPath, [__filename, 'demo', '--no-window'], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }).on('exit', () => { other = null; });
    (function ask() {
        http.get(there, r => { r.resume(); res.writeHead(302, { Location: there }); res.end(); }).on('error', () => {
            if (other && Date.now() < until) return setTimeout(ask, 300);
            res.writeHead(200, { 'Content-Type': TYPES['.html'] });
            res.end('<p>Skúšobné vysielanie sa nespustilo. Treba naň program ffmpeg. <a href="/simulator/">Späť</a></p>');
        });
    })();
}

// The address of this computer in the home network: the one it reaches the internet from. Nothing is sent.
function address() {
    return new Promise(done => {
        const s = require('dgram').createSocket('udp4').on('error', () => done(null));
        s.connect(53, '1.1.1.1', () => { const a = s.address().address; s.close(); done(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a) ? a : null); });
    });
}

let broadcast = null;
function end() {
    if (broadcast) broadcast.kill();
    if (other) other.stdin.end(); // it ends by itself then, with its broadcast
    process.exit();
}

// Is it running already? Then only a window.
http.get(url, r => { r.resume(); open(() => process.exit()); }).on('error', async () => {
    let options;
    if (demo) {
        const { mock, stream } = require('../test/mock.cjs');
        mock(PORT + 1).dead = 0; // every channel plays
        broadcast = stream();
        // Commercial breaks: always from the second to the fifth minute.
        http.createServer((q, r) => { q.resume(); q.on('end', () => r.end(JSON.stringify(q.url === '/ads' ? { length: 600, ads: [[120, 300]], want: 0 } : {}))); }).listen(PORT + 3, '127.0.0.1');
        options = { base: `http://127.0.0.1:${PORT + 1}`, allowed: ['127.0.0.1', 'localhost'], streams: ['127.0.0.1'], insecure: true, ads: { host: '127.0.0.1', port: PORT + 3 }, port: PORT + 2 };
        while (!fs.existsSync(path.join(__dirname, '../test/hls/live.m3u8'))) await new Promise(r => setTimeout(r, 200));
    }
    if (!demo) { // the QR code for signing in from a phone, as on the TV
        const host = await address();
        options = require('../app/service/main.js').defaults();
        options.phone = host && { port: 8392, host };
        options.author = false; // no TV, so it is not among the TVs
    }
    dev(PORT, options, front);
    console.log(url);
    if (demo && process.argv.includes('--no-window') && !process.stdin.isTTY) process.stdin.on('end', end).on('error', end).resume();
    process.on('SIGINT', end);
    process.on('SIGTERM', end);
    // The app still gives the recording back when its window goes.
    if (!process.argv.includes('--no-window')) open(() => setTimeout(end, 2000));
});
