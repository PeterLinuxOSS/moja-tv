#!/usr/bin/env node
'use strict';
// Finds the commercial breaks of popular stations once, for every TV. Runs on a server with Node.js 18+, beside ads.py.
// What it publishes are times only: DIR/2026-12-31.js (day of the start, UTC; JSON, named so that Cloudflare keeps a copy)
//   { v: 1, updated, channels: { "<channel>": [[start, stop, [[from, to], ...]], ...] } }   ms, and seconds from the start
// It signs in with an account of its owner and opens one recording at a time, for about half a minute.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { Platform } = require('../app/service/platform');
const { Ads } = require('../app/service/ads');

const FINDER = 3; // raised when ads.py finds more: what is known is then compared once more
const MINUTE = 60e3, HOUR = 60 * MINUTE;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\bhd\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// Stations of one owner show the same trailers and commercials.
const group = name => ['joj', 'prima', 'nova'].find(g => plain(name).startsWith(g)) || 'markiza';

class Collector {
    // o: { platform, ask(path, body), dir, state (a file), stations: [names], depth, fresh, hours, wait, pause, slow, log }
    // fresh: how old programmes come first; the rest of the archive, up to depth, is read when there is nothing newer
    constructor(o) {
        Object.assign(this, { depth: 48 * HOUR, fresh: 48 * HOUR, hours: 300, wait: 20 * MINUTE, pause: 5000, slow: MINUTE, log: console.log }, o);
        this.stopped = false;
        this.published = {};
        this.data = { serial: '', programmes: {}, heard: {}, work: [], days: 14 };
        try {
            Object.assign(this.data, JSON.parse(fs.readFileSync(this.state, 'utf8')));
        } catch (e) {
            if (e.code !== 'ENOENT') this.log('the state cannot be read, starting anew');
        }
        if (this.data.finder !== FINDER) {
            for (const p of Object.values(this.data.programmes)) if (p.ads) Object.assign(p, { steps: 0, heard: -99 });
            this.data.finder = FINDER;
        }
    }

    // A power cut in the middle must not leave half of a file.
    write(file, value) {
        fs.writeFileSync(file + '.new', JSON.stringify(value), { mode: 0o644 });
        fs.renameSync(file + '.new', file);
    }

    save() {
        const old = Date.now() - (this.data.days + 1) * 24 * HOUR; // as long as the programme can be watched
        for (const [k, p] of Object.entries(this.data.programmes)) if (p.start < old) delete this.data.programmes[k];
        this.data.work = this.data.work.filter(w => w[0] > Date.now() - 24 * HOUR);
        this.write(this.state, this.data);
    }

    publish() {
        const days = {};
        for (const p of Object.values(this.data.programmes)) {
            if (!p.good) continue;
            const day = days[new Date(p.start).toISOString().slice(0, 10)] ||= {};
            (day[p.channel] ||= []).push([p.start, p.stop, p.ads]);
        }
        for (const [name, channels] of Object.entries(days)) {
            for (const l of Object.values(channels)) l.sort((a, b) => a[0] - b[0]);
            const text = JSON.stringify(channels);
            if (this.published[name] === text) continue;
            this.write(path.join(this.dir, name + '.js'), { v: 1, updated: Date.now(), channels });
            this.published[name] = text;
        }
        for (const f of fs.readdirSync(this.dir)) if (/^\d{4}-\d\d-\d\d\.js$/.test(f) && !days[f.slice(0, 10)]) fs.unlinkSync(path.join(this.dir, f));
    }

    // Programmes that have ended and are not known yet, the newest first.
    async todo() {
        const all = (await this.platform.channels()).channels, out = [], now = Date.now(), missing = [];
        let longest = 0;
        for (const name of this.stations) {
            const c = all.find(x => plain(x.name) === plain(name));
            if (!c || !c.days) { missing.push(name); continue; }
            longest = Math.max(longest, Math.min(c.days, 60));
            const depth = Math.min(this.depth, c.days * 24 * HOUR - 12 * HOUR); // the oldest ones could go away while they are read
            for (const p of await this.programmes(c.epg, now, depth)) {
                const key = c.id + '-' + p.start, was = this.data.programmes[key], long = p.stop - p.start;
                if (p.blocked || p.stop > now - this.wait || p.start < now - depth || long < 3 * MINUTE || long > 5 * HOUR) continue;
                if (was && !(was.again && was.again < now)) continue;
                out.push({ key, channel: c.id, group: group(c.name), start: p.start, stop: p.stop, tries: was ? was.tries : 0 });
            }
        }
        if (longest && longest !== this.data.days) this.log('the archive has ' + (this.data.days = longest) + ' days');
        if (missing.length && String(missing) !== this.missing) this.log('stations without an archive here: ' + (this.missing = String(missing)));
        return out.sort((a, b) => b.start - a.start);
    }

    // The older part of the archive does not change: it is asked for in parts, and only now and then.
    async programmes(epg, now, depth) {
        const from = now - Math.min(depth, this.fresh), all = await this.platform.day(epg, from, now);
        if (depth <= this.fresh) return all;
        const kept = (this.older ||= {})[epg];
        if (!kept || now - kept.at > 12 * HOUR) {
            const list = [];
            for (let to = from; to > now - depth; to -= 48 * HOUR) list.push(...await this.platform.day(epg, Math.max(now - depth, to - 48 * HOUR), to));
            this.older[epg] = { at: now, list };
        }
        const seen = new Set(all.map(p => p.start));
        return all.concat(this.older[epg].list.filter(p => !seen.has(p.start) && seen.add(p.start)));
    }

    // Old programmes can wait: by day there is more room for the TVs.
    rest(p) {
        const hour = new Date().getHours();
        return Date.now() - p.start > this.fresh && hour >= 7 && hour < 23 ? this.slow : this.pause;
    }

    later(p, ms) {
        this.data.programmes[p.key] = { channel: p.channel, start: p.start, stop: p.stop, tries: p.tries + 1, again: p.tries < 3 ? Date.now() + ms : 0 };
    }

    async one(p) {
        let r;
        try {
            r = await this.platform.borrow(p.channel, p.start + Math.min(MINUTE, (p.stop - p.start) / 2));
        } catch (e) {
            if (e.code !== 'NOARCHIVE') throw e;
            return this.later(p, 30 * MINUTE); // not there, or too many viewers right now
        }
        try {
            if (Math.abs(r.start - p.start) > 5 * MINUTE) return this.later(p, 6 * HOUR); // another programme was given
            if (r.stop > Date.now() - MINUTE) return this.later(p, r.stop - Date.now() + 5 * MINUTE); // still being recorded
            const q = { id: p.key, group: p.group, at: r.start, stop: r.stop, url: r.url }, until = Date.now() + 10 * MINUTE;
            let x;
            do x = await this.ask('/ads', { ...q, quick: true }); while (x.partial && Date.now() < until && !this.stopped);
            if (this.stopped) return;
            x = await this.ask('/ads', q);
            this.data.work.push([Date.now(), (r.stop - r.start) / HOUR]);
            this.data.heard[p.group] = (this.data.heard[p.group] || 0) + 1;
            this.data.programmes[p.key] = { channel: p.channel, group: p.group, start: r.start, stop: r.stop, heard: this.data.heard[p.group], steps: 0 };
            this.take(this.data.programmes[p.key], x);
        } catch (e) {
            this.log('not read: ' + e.message);
            this.later(p, 30 * MINUTE);
        } finally {
            await r.done();
        }
    }

    // Only what was compared with enough other programmes is published; until then a TV looks by itself.
    take(p, x) {
        p.good = p.good || x.want === 0;
        p.ads = x.ads.map(a => [Math.max(0, a[0]), Math.min(a[1], (p.stop - p.start) / 1000)]).filter(a => a[1] > a[0]);
    }

    // Programmes heard later make the earlier ones more exact. Nothing is downloaded for it.
    async refine() {
        for (const [key, p] of Object.entries(this.data.programmes)) {
            if (this.stopped) return;
            if (!p.ads || p.steps > 1 || this.data.heard[p.group] - p.heard < [4, 12][p.steps]) continue;
            p.steps++;
            try {
                this.take(p, await this.ask('/again', { id: key, at: p.start, stop: p.stop }));
            } catch (e) {
                p.steps = 2; // forgotten there already
            }
        }
    }

    // One round. Resolves with how many programmes were read.
    async round() {
        const list = await this.todo(), end = Date.now() + 20 * MINUTE; // then look for newer ones again
        let n = 0;
        for (const p of list) {
            if (this.stopped || Date.now() > end) break;
            if (this.data.work.reduce((s, w) => s + (w[0] > Date.now() - 24 * HOUR ? w[1] : 0), 0) >= this.hours) {
                this.log('enough for one day');
                break;
            }
            await this.one(p);
            n++;
            if (n % 4 === 0) await this.refine();
            this.save();
            this.publish();
            for (let ms = this.rest(p); ms > 0 && !this.stopped; ms -= 1000) await sleep(Math.min(ms, 1000)); // room for the TVs of the household
        }
        await this.refine();
        this.save();
        this.publish();
        return { read: n, left: list.length - n };
    }
}

async function main() {
    const env = process.env, state = env.STATE_DIRECTORY, dir = env.COLLECT_DIR, port = Number(env.ADS_PORT || 8113);
    const [username, password] = fs.readFileSync(path.join(env.CREDENTIALS_DIRECTORY, 'account'), 'utf8').split(/\r?\n/);
    const platform = new Platform({
        base: 'https://tv.flexitv.sk', allowed: ['tv.flexitv.sk', 'ucet.flexi.sk'], model: 'Moja TV server', agent: 'MojaTV-server/1.0',
        ca: fs.readFileSync(path.join(__dirname, '../app/service/ca.pem'), 'utf8').split(/(?=-----BEGIN)/)
    });
    fs.mkdirSync(path.join(state, 'prints'), { recursive: true });
    const finder = spawn('python3', [path.join(__dirname, 'ads.py')], { stdio: ['ignore', 'ignore', 'inherit'], env: { PATH: env.PATH, ADS_BIND: '127.0.0.1', ADS_PORT: String(port), ADS_KEEP: '800', STATE_DIRECTORY: path.join(state, 'prints') } });
    const ads = new Ads({ host: '127.0.0.1', port }, platform);
    const c = new Collector({
        platform, ask: (p, b) => ads.ask(p, b), dir, state: path.join(state, 'state.json'), hours: Number(env.COLLECT_HOURS || 300), depth: Number(env.COLLECT_DEPTH || 48) * HOUR,
        stations: (env.COLLECT_STATIONS || 'Markíza,JOJ,Doma,Dajto,Markiza Klasik,Markíza Krimi,JOJPlus,JOJ Krimi,Prima SK,Nova International').split(',')
    });
    const leave = code => { c.stopped = true; finder.kill(); process.exit(code); };
    finder.on('exit', () => { if (!c.stopped) { console.log('ads.py ended'); leave(1); } });
    // The recording that is open is given back first, or it would count as a viewer for a quarter of an hour.
    process.on('SIGTERM', () => { c.stopped = true; finder.kill(); setTimeout(() => process.exit(0), 20000).unref(); });
    if (!c.data.serial) c.data.serial = 'mojatv-' + require('crypto').randomBytes(8).toString('hex');
    c.save();
    c.publish();
    let wrong = 0;
    while (!c.stopped) {
        try {
            if (!platform.account) {
                await platform.login(username, password, c.data.serial);
                console.log('signed in');
            }
            const r = await c.round();
            wrong = 0;
            console.log('read ' + r.read + ', left ' + r.left + ', known ' + Object.values(c.data.programmes).filter(p => p.good).length);
            if (r.left && r.read) continue;
        } catch (e) {
            // Trying a wrong password over and over could lock the account.
            if (e.code === 'BADLOGIN') { console.log('wrong name or password'); return leave(3); }
            console.log('failed: ' + (e.code || e.name));
            wrong++;
        }
        for (let s = Math.min(60, 5 * 2 ** wrong) * 60; s > 0 && !c.stopped; s--) await sleep(1000);
    }
    process.exit(0);
}

module.exports = { Collector, plain, group };
if (require.main === module) main().catch(e => { console.log('failed: ' + e.message); process.exit(1); });
