#!/usr/bin/env node
'use strict';
// Reports of faults from TVs whose owner has been told and left them on. Runs on a server with Node.js 18+, behind nginx.
//   POST /notes { v: 1, tv: "482193", app: "1.9.0", model: "QE65Q90R", lines: ["20:15:01 ..."] }
//   The same with hello: true and no lines comes once a day from a TV that works. Kept in DIR/seen.json for as long.
// Kept as DIR/<day>/<tv>.txt for two weeks, with the address it came from; the app says so where it is switched on.
// Nothing can be read over HTTP here; view.js shows it to the author. On the server: "notes.js" lists the TVs, "notes.js 482193" prints what one has sent,
// "notes.js 482193 Jano, chata" gives it a name ("-" takes it away).
const fs = require('fs'), http = require('http'), net = require('net'), path = require('path');

const DAY = 86400e3;
// Anybody can send anything here: no control characters, no addresses, mails or keys even if an app forgot itself.
const clean = (x, most) => String(x).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, ' ').replace(/\w+:\/\/\S+/g, '(address)').replace(/\S+@\S+/g, '(mail)')
    .replace(/[\w-]{24,}/g, w => /^[A-Z_]+$/.test(w) ? w : '(key)').slice(0, most).trim();
const DATE = /^\d{4}-\d\d-\d\d$/;
// The same lines that the app takes for a fault (app/js/log.js), without those that only go with one.
const FAULT = /ERROR|^(\d\d:\d\d:\d\d )?(SCRIPT|PROMISE|api |update: )|, try \d|piece /;
const today = now => new Date(now).toISOString().slice(0, 10);

class Notes {
    // file: most bytes of one TV a day; day: of all together; tvs: how many a day; size: of one report
    constructor(o) {
        Object.assign(this, { keep: 14, file: 300e3, day: 15e6, tvs: 500, all: 3000, size: 50e3, now: Date.now }, o);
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
        this.fresh = 0;
        this.known = this.seen();
        for (const tv of Object.keys(this.known)) if (!(this.known[tv].days = this.known[tv].days.filter(d => d > last)).length) delete this.known[tv];
        this.save('seen.json', this.known);
    }

    // A status for the answer.
    add(text, from) {
        let b;
        try { b = JSON.parse(text); } catch { return 400; }
        if (!b || b.v !== 1 || !/^\d{6}$/.test(b.tv) || typeof b.tv !== 'string' || !Array.isArray(b.lines) || !b.lines.length && b.hello !== true || b.lines.length > 41) return 400;
        if (today(this.now()) !== this.name) this.tidy();
        const app = clean(b.app || '?', 12), model = clean(b.model || '?', 20), ip = net.isIP(from) ? from : '?';
        this.meet(b.tv, { app, model, ip });
        if (!b.lines.length) return 200;
        const head = app + ' ' + model + ' ' + ip;
        const out = b.lines.filter(l => typeof l === 'string').map(l => `${head} | ${clean(l, 300)}\n`).join('');
        const bytes = Buffer.byteLength(out), had = this.sizes.get(b.tv) || 0;
        // Full: taken and thrown away, so that the TV does not keep sending it.
        if (had + bytes > this.file || this.total + bytes > this.day || !had && this.sizes.size >= this.tvs) return 200;
        fs.appendFileSync(path.join(this.dir, this.name, b.tv + '.txt'), out, { mode: 0o600 });
        this.sizes.set(b.tv, had + bytes);
        this.total += bytes;
        return 200;
    }

    // This TV works: when it was last heard of and on which days.
    meet(tv, what) {
        const was = this.known[tv];
        if (!was && (this.fresh >= this.tvs || Object.keys(this.known).length >= this.all)) return;
        if (!was) this.fresh++;
        this.known[tv] = { at: this.now(), ...what, days: [...new Set([...(was ? was.days : []), this.name])].slice(-this.keep) };
        // Not for every line, and a report is worth more than this list.
        if (was && was.days.includes(this.name) && was.app === what.app && was.ip === what.ip && this.now() - (this.written || 0) < 60e3) return;
        this.written = this.now();
        try { this.save('seen.json', this.known); } catch (e) { console.log('list not written: ' + e.code); }
    }

    seen() {
        try { const x = JSON.parse(fs.readFileSync(path.join(this.dir, 'seen.json'), 'utf8')); return x && typeof x === 'object' ? x : {}; } catch { return {}; }
    }

    // Whole or not at all, and readable for the service even when root has written it.
    save(file, what) {
        const to = path.join(this.dir, file), by = fs.statSync(this.dir);
        fs.writeFileSync(to + '.new', JSON.stringify(what), { mode: 0o600 });
        if (process.getuid && process.getuid() === 0) fs.chownSync(to + '.new', by.uid, by.gid);
        fs.renameSync(to + '.new', to);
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
        this.save('names.json', all);
    }

    list() {
        const all = {}, names = this.names(), seen = this.seen();
        for (const tv in seen) all[tv] = { lines: 0, faults: 0, last: seen[tv].days.slice(-1)[0], head: [seen[tv].app, seen[tv].model, seen[tv].ip].join(' ') };
        for (const d of this.days()) for (const f of fs.readdirSync(path.join(this.dir, d))) {
            const t = fs.readFileSync(path.join(this.dir, d, f), 'utf8'), x = all[f.slice(0, 6)] ||= { lines: 0, faults: 0 };
            x.lines += t.split('\n').length - 1;
            x.faults += t.split('\n').filter(l => FAULT.test(l.slice(l.indexOf(' | ') + 3))).length;
            if (!(x.last > d)) x.last = d; x.head = t.trimEnd().split('\n').pop().split(' | ')[0]; // the newest line
        }
        return Object.entries(all).map(([tv, x]) => `${tv}  ${names[tv] || '(no name)'}  ${x.last}  ${x.head}  lines ${x.lines}, faults ${x.faults}`);
    }

    one(tv) {
        return this.days().filter(d => fs.existsSync(path.join(this.dir, d, tv + '.txt'))).map(d => `--- ${d}\n` + fs.readFileSync(path.join(this.dir, d, tv + '.txt'), 'utf8')).join('');
    }
}
module.exports = { Notes, FAULT };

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
