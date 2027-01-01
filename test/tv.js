'use strict';
// A television for the tests of the Home Assistant integration: the real service with a made-up screen.
// ES5, so that it runs on the Node.js 4 of the TV as well. Commands from stdin, one JSON a line: { "code": 1 } and so on.
var Remote = require('../app/service/remote.js').Remote;
var r = new Remote({ host: '127.0.0.1', port: 8393, version: 'test' });
var keys = [], run = 0, start = Date.now() - 1800000, did = [];
var CHANNELS = [{ id: 11, number: 1, name: 'Jednotka', logo: 'http://127.0.0.1/a.png?width=160' }, { id: 12, number: 2, name: 'Markíza', logo: null }, { id: 13, number: 3, name: 'Dvojica' }, { id: 14, number: 4, name: 'Dvojica' }];
var state = { state: 'playing', channel: 11, live: true, archive: true, at: 0, title: 'Film „1“', start: start, stop: start + 3600000, height: 1080, ad: null };
function say(x) { process.stdout.write(JSON.stringify(x) + '\n'); }
function push() { state.at = state.live ? Date.now() - 20000 : state.at; r.show(state, CHANNELS); }
function act(c) {
    did.push([c.do, c.value]);
    if (c.do === 'skip') return 'Teraz nejde reklama.';
    if (c.do === 'pause') state.state = 'paused';
    if (c.do === 'play') state.state = 'playing';
    if (c.do === 'channel') state.channel = c.value;
    if (c.do === 'seek') { state.live = false; state.ad = true; state.at = c.value; }
    if (c.do === 'exit') setTimeout(close, 50);
    push();
}
function loop(mine) {
    if (mine !== run) return;
    r.ask({ id: '00112233445566aa', keys: keys }).then(function (x) {
        if (mine !== run) return;
        if (x.paired) keys = [x.paired];
        x.commands.forEach(function (c) { r.done(c.id, act(c)); });
        if (x.needs) push();
        loop(mine);
    }).catch(function (e) { say({ error: e.message }); });
}
function open() { loop(++run); }
function close() { run++; r.stop(); }
require('http').createServer(function (q, a) { if (q.method === 'GET') return a.end(JSON.stringify({ device: { wifiMac: 'D4:9D:C0:00:00:01' } })); did.push(['opened', q.url]); a.end('true'); if (q.method === 'POST') setTimeout(open, 200); }).listen(8001, '127.0.0.1');
var rest = '';
process.stdin.on('data', function (d) {
    rest += d;
    var lines = rest.split('\n');
    rest = lines.pop();
    lines.forEach(function (l) {
        var c = JSON.parse(l);
        if (c.open) open();
        if (c.close) close();
        if (c.forget) { keys = []; close(); setTimeout(open, 50); }
        if (c.set) { for (var k in c.set) state[k] = c.set[k]; push(); }
        say({ code: r.pair(!!c.code).code || null, did: did, node: process.version });
    });
});
process.stdin.on('end', function () { process.exit(); });
