#!/usr/bin/env node
'use strict';
// A page for the author: which TVs run the app and what went wrong on them (notes.js has written it down).
// Behind Cloudflare Access; its signature, and who it is, are checked here again. Without the settings nobody gets in.
//   ACCESS_TEAM=team.cloudflareaccess.com ACCESS_AUD=<64 hex> VIEW_ALLOW=me@example.com node view.js
const crypto = require('crypto'), fs = require('fs'), http = require('http'), path = require('path');
const { Notes, FAULT } = require('./notes.js');

const PAGE = fs.readFileSync(path.join(__dirname, 'view.html'), 'utf8');
const hash = tag => PAGE.match(new RegExp(`<${tag}>([^]*?)</${tag}>`, 'g')).map(x => `'sha256-${crypto.createHash('sha256').update(x.slice(tag.length + 2, -tag.length - 3)).digest('base64')}'`).join(' ');
const HEAD = {
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': `default-src 'none'; connect-src 'self'; img-src data:; style-src ${hash('style')}; script-src ${hash('script')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
};

// The e-mail of a valid sign-in, or nothing.
class Access {
    constructor(o) { Object.assign(this, { now: Date.now, fetch: globalThis.fetch }, o); this.keys = new Map(); this.asked = -1e12; }

    async key(kid) {
        // An unknown key: ask for the list, but not more than once a minute.
        if (!this.keys.has(kid) && this.now() - this.asked > 60e3) {
            this.asked = this.now();
            const r = await this.fetch(`https://${this.team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(8000) });
            this.keys = new Map((await r.json()).keys.map(k => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })]));
        }
        return this.keys.get(kid);
    }

    async who(token) {
        if (!this.team || !/^[0-9a-f]{64}$/.test(this.aud || '') || !this.allow.length || typeof token !== 'string' || token.length > 5000) return null;
        try {
            const [h, p, s, more] = token.split('.'), part = x => JSON.parse(Buffer.from(x, 'base64url').toString('utf8'));
            const head = part(h), key = head.alg === 'RS256' && more === undefined && await this.key(head.kid);
            if (!key || !crypto.verify('RSA-SHA256', Buffer.from(h + '.' + p), key, Buffer.from(s, 'base64url'))) return null;
            const c = part(p), t = this.now() / 1000;
            if (c.iss !== 'https://' + this.team || ![].concat(c.aud).includes(this.aud) || !(c.exp > t) || c.nbf > t + 60) return null;
            return this.allow.includes(String(c.email).toLowerCase()) ? c.email : null;
        } catch { return null; }
    }
}

class View {
    // notes: for reading only; who(token) -> e-mail or null; newest() -> the version that is out
    constructor(o) { Object.assign(this, { now: Date.now, newest: async () => '' }, o); }

    tvs() {
        const n = this.notes, names = n.names(), seen = n.seen(), all = {};
        for (const tv in seen) all[tv] = { tv, ...seen[tv], faults: {} };
        for (const day of n.days()) for (const f of fs.readdirSync(path.join(n.dir, day))) {
            const tv = f.slice(0, 6), lines = this.lines(day, tv), last = lines[lines.length - 1];
            if (!last) continue;
            // From before the TVs said that they work.
            const x = all[tv] ||= { tv, at: fs.statSync(path.join(n.dir, day, f)).mtimeMs, app: last.app, model: last.model, ip: last.ip, days: [], faults: {} };
            if (!x.days.includes(day)) x.days.push(day);
            const c = lines.filter(l => l.fault).length;
            if (c) x.faults[day] = c;
        }
        return Object.values(all).map(x => ({ ...x, name: names[x.tv] || '', days: x.days.sort() })).sort((a, b) => b.at - a.at);
    }

    lines(day, tv) {
        let t = '';
        try { t = fs.readFileSync(path.join(this.notes.dir, day, tv + '.txt'), 'utf8'); } catch { return []; }
        return t.split('\n').filter(Boolean).map(l => {
            const i = l.indexOf(' | '), h = l.slice(0, i).split(' '), text = l.slice(i + 3);
            return { app: h[0], model: h.slice(1, -1).join(' '), ip: h[h.length - 1], text, fault: FAULT.test(text) };
        });
    }

    server() {
        const s = http.createServer((req, res) => {
            const send = (code, body, type = 'application/json; charset=utf-8') => { if (!res.headersSent) { res.writeHead(code, { ...HEAD, 'Content-Type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); } };
            this.answer(req, send).catch(e => { console.log('failed: ' + (e.code || e.message)); send(500, { error: 'failed' }); });
        });
        s.requestTimeout = 15000;
        s.headersTimeout = 10000;
        s.maxConnections = 50;
        return s;
    }

    async answer(req, send) {
        if (!await this.who(req.headers['cf-access-jwt-assertion'])) return send(403, { error: 'sign in' });
        const at = req.url.split('?')[0], one = /^\/api\/tvs\/(\d{6})(\/name)?$/.exec(at);
        if (req.method === 'GET' && at === '/') return send(200, PAGE, 'text/html; charset=utf-8');
        if (req.method === 'GET' && at === '/api/tvs') return send(200, { now: this.now(), newest: await this.newest(), keep: this.notes.keep, tvs: this.tvs() });
        if (req.method === 'GET' && one && !one[2]) return send(200, { days: this.notes.days().reverse().map(day => ({ day, lines: this.lines(day, one[1]) })).filter(d => d.lines.length) });
        if (req.method === 'POST' && one && one[2]) {
            // Another site cannot send this header.
            if (req.headers['x-moja-tv'] !== '1') return send(403, { error: 'not from the page' });
            let t = '';
            for await (const d of req) if ((t += d).length > 1000) return send(413, { error: 'too long' });
            let name; try { name = JSON.parse(t).name; } catch { /* below */ }
            if (typeof name !== 'string') return send(400, { error: 'no name' });
            this.notes.call(one[1], name.trim() && name.trim() !== '-' ? name : '-');
            return send(200, { name: this.notes.names()[one[1]] || '' });
        }
        send(404, { error: 'nothing here' });
    }
}
module.exports = { View, Access };

if (require.main === module) {
    const notes = Object.assign(Object.create(Notes.prototype), { dir: process.env.NOTES_DIR || '/var/lib/moja-tv-notes', keep: 14 });
    const access = new Access({ team: process.env.ACCESS_TEAM, aud: process.env.ACCESS_AUD, allow: (process.env.VIEW_ALLOW || '').toLowerCase().split(/[\s,]+/).filter(Boolean) });
    // Which version is out: asked at most once in ten minutes.
    let out = { at: 0, text: '' };
    const newest = async () => {
        if (process.env.VERSION_URL && Date.now() - out.at > 600e3) {
            out = { at: Date.now(), text: out.text };
            try { const t = (await (await fetch(process.env.VERSION_URL, { signal: AbortSignal.timeout(5000) })).text()).trim(); if (/^\d+\.\d+\.\d+$/.test(t)) out.text = t; } catch { /* the last one known */ }
        }
        return out.text;
    };
    new View({ notes, newest, who: t => access.who(t) }).server().listen(Number(process.env.VIEW_PORT || 8120), '127.0.0.1');
}
