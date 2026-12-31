'use strict';
// The swap of the service on Node.js 4, the version in TVs of 2019, over one kept connection as the screen does it.
// node update4.js <folder with app.json and pub.pem>
var http = require('http'), fs = require('fs'), dir = process.argv[2], agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
var b = JSON.parse(fs.readFileSync(dir + '/app.json', 'utf8'));
require('../app/service/index.js').start({ base: 'http://127.0.0.1:1', allowed: ['127.0.0.1'], streams: ['127.0.0.1'], insecure: true, port: 9982, updateKey: fs.readFileSync(dir + '/pub.pem', 'utf8') });
function ask(name, body, then) {
    var q = http.request({ host: '127.0.0.1', port: 9982, path: '/api/' + name, method: 'POST', agent: agent, headers: { 'X-Moja-TV': '1' } }, function (r) { var t = ''; r.on('data', function (d) { t += d; }); r.on('end', function () { then(JSON.parse(t)); }); });
    q.on('error', function (e) { then({ error: e.code }); }); q.end(JSON.stringify(body));
}
setTimeout(function () {
    ask('ping', {}, function (a) { ask('update', { text: b.text.replace('9.0.0', '9.0.1'), signature: b.signature }, function (bad) { ask('update', { text: b.text, signature: b.signature, run: true }, function (u) {
        setTimeout(function () { ask('ping', {}, function (c) { setTimeout(function () { ask('ping', {}, function (d) { ask('update', { back: true }, function () { setTimeout(function () { ask('ping', {}, function (e) {
            console.log(process.version, a.version, bad.message, u.version, c.version || c.error, d.version, e.version); process.exit(bad.error === 'UPDATE' && d.version === '9.0.0' && e.version === a.version ? 0 : 1);
        }); }, 800); }); }); }, 300); }); }, 700);
    }); }); });
}, 300);
