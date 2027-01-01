#!/usr/bin/env node
'use strict';
// Reports of faults from TVs whose owner has been told and left them on. Runs on a server with Node.js 18+, behind nginx.
//   POST /notes { v: 1, tv: "482193", app: "1.9.0", model: "QE65Q90R", lines: ["20:15:01 ..."] }
// Kept as DIR/<day>/<tv>.txt for two weeks, with the address it came from; the app says so where it is switched on.
// Nothing can be read over HTTP. On the server: "notes.js" lists the TVs, "notes.js 482193" prints what one has sent,
// "notes.js 482193 Jano, chata" gives it a name ("-" takes it away).
const fs = require('fs'), http = require('http'), net = require('net'), path = require('path');

const DAY = 86400e3;
// Anybody can send anything here: no control characters, no addresses, mails or keys even if an app forgot itself.
const clean = (x, most) => String(x).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, ' ').replace(/\w+:\/\/\S+/g, '(address)').replace(/\S+@\S+/g, '(mail)')
    .replace(/[\w-]{24,}/g, w => /^[A-Z_]+$/.test(w) ? w : '(key)').slice(0, most).trim();
const DATE = /^\d{4}-\d\d-\d\d$/;
const today = now => new Date(now).toISOString().slice(0, 10);

class Notes {
    // file: most bytes of one TV a day; day: of all together; tvs: how many a day; size: of one report
    constructor(o) {
        Object.assign(this, { keep: 14, file: 300e3, day: 15e6, tvs: 500, size: 50e3, now: Date.now }, o);
        this.tidy();
    }

    // What the day holds so far; older days go away.
    tidy() {
        fs.mkdirSync(this.dir, { recursive: true });
        this.name = today(this.now());
        const last = today(this.now() - this.keep * DAY);
        for (const d of fs.readdirSync(this.dir)) if (DATE.test(d) && d <= last) fs.rmSync(path.join(this.dir, d), { recursive: true });
        const here = path.join(this.dir, this.name);
        fs.mkdirSync(here, { recursive: true });
        this.sizes = new Map(fs.readdirSync(here).map(f => [f.slice(0, 6), fs.statSync(path.join(here, f)).size]));
        this.total = [...this.sizes.values()].reduce((a, b) => a + b, 0);
    }

    // A status for the answer.
    add(text, from) {
        let b;
        try { b = JSON.parse(text); } catch { return 400; }
        if (!b || b.v !== 1 || !/^\d{6}$/.test(b.tv) || typeof b.tv !== 'string' || !Array.isArray(b.lines) || !b.lines.length || b.lines.length > 41) return 400;
        if (today(this.now()) !== this.name) this.tidy();
        const head = clean(b.app || '?', 12) + ' ' + clean(b.model || '?', 20) + ' ' + (net.isIP(from) ? from : '?');
        const out = b.lines.filter(l => typeof l === 'string').map(l => `${head} | ${clean(l, 300)}\n`).join('');
        const bytes = Buffer.byteLength(out), had = this.sizes.get(b.tv) || 0;
        // Full: taken and thrown away, so that the TV does not keep sending it.
        if (had + bytes > this.file || this.total + bytes > this.day || !had && this.sizes.size >= this.tvs) return 200;
        fs.appendFileSync(path.join(this.dir, this.name, b.tv + '.txt'), out, { mode: 0o600 });
        this.sizes.set(b.tv, had + bytes);
        this.total += bytes;
        return 200;
    }

    server() {
        const s = http.createServer((req, res) => {
            const send = code => { if (!res.headersSent) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' }); res.end('{}'); } };
            if (req.method !== 'POST' || req.url !== '/notes') return send(404);
            const parts = []; let size = 0;
            req.on('data', d => { size += d.length; if (size > this.size) { send(413); req.destroy(); } else parts.push(d); });
            req.on('end', () => {
                let code;
                try { code = this.add(Buffer.concat(parts).toString('utf8'), req.headers['x-real-ip'] || ''); } catch (e) { console.log('not written: ' + e.code); code = 503; }
                send(code);
            });
            req.on('error', () => {});
        });
        s.requestTimeout = 15000;
        s.headersTimeout = 10000;
        s.maxConnections = 50;
        return s;
    }

    days() { return fs.readdirSync(this.dir).filter(d => DATE.test(d)).sort(); }

    names() {
        try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'names.json'), 'utf8')); } catch { return {}; }
    }

    call(tv, name) {
        const all = this.names();
        if (name === '-') delete all[tv]; else all[tv] = clean(name, 60);
        fs.writeFileSync(path.join(this.dir, 'names.json'), JSON.stringify(all), { mode: 0o600 });
    }

    list() {
        const all = {}, names = this.names();
        for (const d of this.days()) for (const f of fs.readdirSync(path.join(this.dir, d))) {
            const t = fs.readFileSync(path.join(this.dir, d, f), 'utf8'), x = all[f.slice(0, 6)] ||= { lines: 0, faults: 0 };
            x.lines += t.split('\n').length - 1;
            x.faults += (t.match(/ERROR|SCRIPT|PROMISE|, try \d/g) || []).length;
            x.last = d; x.head = t.trimEnd().split('\n').pop().split(' | ')[0]; // the newest line
        }
        return Object.entries(all).map(([tv, x]) => `${tv}  ${names[tv] || '(no name)'}  ${x.last}  ${x.head}  lines ${x.lines}, faults ${x.faults}`);
    }

    one(tv) {
        return this.days().filter(d => fs.existsSync(path.join(this.dir, d, tv + '.txt'))).map(d => `--- ${d}\n` + fs.readFileSync(path.join(this.dir, d, tv + '.txt'), 'utf8')).join('');
    }
}
module.exports = { Notes };

if (require.main === module) {
    const dir = process.env.NOTES_DIR || '/var/lib/moja-tv-notes', what = process.argv[2];
    if (what === 'serve') {
        const n = new Notes({ dir });
        n.server().listen(Number(process.env.NOTES_PORT || 8119), '127.0.0.1');
        setInterval(() => { try { if (today(Date.now()) !== n.name) n.tidy(); } catch (e) { console.log('not tidied: ' + e.code); } }, 600e3);
    } else {
        const read = Object.assign(Object.create(Notes.prototype), { dir }), tv = String(what || '').replace(/\D/g, '');
        if (/^\d{6}$/.test(tv) && process.argv[3]) read.call(tv, process.argv.slice(3).join(' '));
        console.log(what ? /^\d{6}$/.test(tv) && read.one(tv) || 'nothing from this TV' : read.list().join('\n') || 'no reports');
    }
}
