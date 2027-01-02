'use strict';
// Background part of the app: talks to the TV platform for the screen part. Started by index.js.
// It listens only inside the TV. For the home network there is phone.js while somebody signs in, and remote.js when turned on.
var http = require('http');
var fs = require('fs');
var path = require('path');
var Platform = require('./platform').Platform;
var Lists = require('./lists').Lists;
var Web = require('./web').Web;
var Ads = require('./ads').Ads;
var Sound = require('./sound').Sound;
var Shared = require('./shared').Shared;
var Phone = require('./phone').Phone;
var Remote = require('./remote').Remote;

var PORT = 8391;
var VERSION = '1.9.8';
var SHARED = 'https://mojatv.gameboosting.top'; // times of commercial breaks for every TV, see ads/collect.js
var server = null;
var others = []; // what else listens
var sockets = [];

// home.json, made by whoever builds the app: { "ads": { "host": "192.168.1.10", "port": 8112 } }
function home() {
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, 'home.json'), 'utf8'));
    } catch (e) {
        return {}; // no computer at home: the TV looks for commercial breaks by itself, and there is no log
    }
}

function defaults() {
    return {
        base: 'https://tv.flexitv.sk',
        allowed: ['tv.flexitv.sk', 'ucet.flexi.sk'],
        streams: ['cdn.flexitv.sk'],
        ads: home().ads,
        shared: SHARED,
        phone: process.platform === 'linux' && { port: 8392 }, // on the TV; a computer only tries the app
        remote: process.platform === 'linux' && { port: 8393 },
        // The certificate list of Node.js 4 is too old for these servers.
        ca: fs.readFileSync(path.join(__dirname, 'ca.pem'), 'utf8').split(/(?=-----BEGIN)/)
    };
}

// update: from index.js, checks and runs newer versions of the app.
function start(options, update) {
    if (server) return server;
    options = options || defaults();
    var platform = new Platform(options);
    var lists = new Lists(new Web({ allowed: options.streams, insecure: options.insecure, ca: options.ca }));
    var ads = new Ads(options.ads, platform, options.shortest);
    var sound = new Sound(new Web({ allowed: options.streams, insecure: options.insecure, ca: options.ca }), ads);
    var shared = new Shared({ base: options.shared, insecure: options.insecure, ca: options.ca });
    var phone = new Phone(options.phone);
    var remote = new Remote(options.remote && { port: options.remote.port, host: options.remote.host, version: VERSION });
    others = [phone, remote];
    // plain: the server's own list, for a player that cannot open ours.
    function prepare(s, b, close) {
        if (b.plain) return s;
        // Close behind the broadcast there would be nothing to come in time.
        var whole = close && b.whole === true && s.now - Number(b.at) > 60000;
        return lists.open(s.url, { close: close, all: !!b.all, length: whole ? (s.stop - s.start) / 1000 : 0 }).then(function (r) {
            if (r.path) s.url = r.path;
            s.height = r.height;
            s.whole = whole;
            return s;
        }, function (e) {
            if (close) throw e;
            return s;
        });
    }
    // One stream after another, and only the one asked for last: quick zapping would open several at once.
    var newest = 0;
    var before = Promise.resolve();
    function alone(open) {
        var mine = ++newest;
        // A platform that does not answer must not hold up the next try for long.
        var turn = Promise.race([before, new Promise(function (r) { setTimeout(r, 4000); })]).then(function () {
            if (mine === newest) return open();
            var e = new Error('another channel was picked');
            e.code = 'OLD';
            throw e;
        });
        before = turn.catch(function () {});
        return turn;
    }
    var actions = {
        ping: function () {
            return Promise.resolve({ version: VERSION, node: process.version, signedIn: !!platform.account, helper: !!options.ads, shared: !!options.shared });
        },
        update: function (b) { return update(b); },
        login: function (b) {
            return platform.login(String(b.username || ''), String(b.password || ''), String(b.serial || '')).then(function () { return {}; });
        },
        phone: function (b) {
            if (!b.stop) return phone.ask();
            phone.stop();
            return {};
        },
        remote: function (b) {
            if (!b.stop) return remote.ask(b);
            remote.stop();
            return {};
        },
        remoteShow: function (b) { remote.show(b.state, b.channels); return {}; },
        remotePair: function (b) { return remote.pair(!!b.on); },
        remoteDone: function (b) { remote.done(Number(b.id), b.error); return {}; },
        logout: function () { return platform.logout().then(function () { return {}; }); },
        channels: function () { return platform.channels(); },
        programs: function (b) { return platform.programs((b.ids || []).slice(0, 80)); },
        session: function (b) {
            return alone(function () { return platform.session(Number(b.channel)); }).then(function (s) { return prepare(s, b, false); });
        },
        archive: function (b) {
            return alone(function () { return platform.archive(Number(b.channel), Number(b.at), b.aside === true); }).then(function (s) {
                ads.remember(Number(b.channel), s);
                return prepare(s, b, s.stop > s.now);
            });
        },
        ads: function (b) { return ads.find(Number(b.channel), Number(b.start), String(b.group), String(b.epg)); },
        shared: function (b) { return shared.find(Number(b.channel), Number(b.start)); },
        sound: function (b) { return sound.ask(b); },
        soundDone: function () { return sound.done().then(function () { return {}; }); },
        day: function (b) { return platform.day(b.epg, Number(b.from), Number(b.to)).then(function (l) { return { programs: l }; }); },
        // Why the last piece of a recording on air did not come.
        why: function () { return { text: lists.trouble && Date.now() - lists.trouble.at < 90000 ? lists.trouble.text : '' }; },
        note: function (b) {
            var lines = [].concat(b.lines || []);
            var author = options.author !== false && (b.hello || lines.length);
            if (!options.ads || b.hello) return author ? shared.note(b.tv, b.hello ? [] : lines, VERSION) : { off: true };
            // The computer at home gets everything, the author's list of TVs the faults.
            if (author && b.tv) shared.note(b.tv, lines, VERSION).catch(function () {});
            return ads.note(lines);
        },
        extend: function (b) { return platform.extend(String(b.id), Number(b.ms)); },
        expire: function (b) { return platform.expire(String(b.id), typeof b.place === 'number' ? Math.round(b.place) : -1); }
    };
    server = http.createServer(function (req, res) {
        function send(status, body) {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(body));
        }
        // The app itself has a file: origin. Web pages opened on the TV are refused:
        // they cannot send the X-Moja-TV header without this permission.
        var origin = req.headers.origin;
        if (!origin || /^file:/.test(origin)) {
            if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
            res.setHeader('Access-Control-Allow-Headers', 'X-Moja-TV, Content-Type');
        }
        if (req.method === 'OPTIONS') return send(origin && /^file:/.test(origin) ? 200 : 403, {});
        var host = String(req.headers.host || '').split(':')[0];
        // The player cannot send the header; the path holds a random key instead.
        var list = req.method === 'GET' && !origin && (host === '127.0.0.1' || host === 'localhost') && lists.get(req.url);
        if (list) {
            return list.then(function (text) {
                res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
                res.end(text);
            }).catch(function () { send(502, {}); });
        }
        var piece = req.method === 'GET' && !origin && (host === '127.0.0.1' || host === 'localhost') && lists.piece(req.url);
        if (piece) {
            return piece.then(function (address) {
                if (address) lists.web.pipe(address, res, function (why) { lists.failed(why); });
                else send(404, {});
            });
        }
        if (req.method === 'GET' && req.headers['x-moja-tv'] === '1' && (host === '127.0.0.1' || host === 'localhost') && sound.send(req.url, res)) return;
        if (req.headers['x-moja-tv'] !== '1' || (host !== '127.0.0.1' && host !== 'localhost')) return send(403, { error: 'FORBIDDEN' });
        var name = req.url.replace(/^\/api\//, '').split('?')[0];
        if (req.method !== 'POST' || !actions.hasOwnProperty(name)) return send(404, { error: 'UNKNOWN' });
        var text = '';
        req.setEncoding('utf8');
        req.on('data', function (d) {
            text += d;
            if (text.length > (name === 'update' ? 4e6 : 3e5)) req.connection.destroy();
        });
        req.on('end', function () {
            var body;
            try {
                body = JSON.parse(text || '{}');
            } catch (e) {
                return send(400, { error: 'UNKNOWN' });
            }
            Promise.resolve(body || {}).then(actions[name]).then(function (r) {
                send(200, r);
            }, function (e) {
                send(200, { error: e.code && /^[A-Z]+$/.test(e.code) ? e.code : 'SERVER', message: String(e.message || e).slice(0, 300) });
            });
        });
    });
    server.on('connection', function (s) {
        sockets.push(s);
        s.on('close', function () { sockets.splice(sockets.indexOf(s), 1); });
    });
    server.on('error', function (e) {
        server = null;
        if (e.code === 'EADDRINUSE') return;
        throw e;
    });
    server.listen(options.port !== undefined ? options.port : PORT, '127.0.0.1');
    return server;
}

function stop() {
    others.forEach(function (o) { o.stop(); });
    others = [];
    if (server) server.close();
    server = null;
    // Node.js 4 keeps an idle connection for two minutes: the screen would go on talking to the old version.
    sockets.slice().forEach(function (s) { s.destroy(); });
}

module.exports = { start: start, stop: stop, defaults: defaults, version: VERSION };
