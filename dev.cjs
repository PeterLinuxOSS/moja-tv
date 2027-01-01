// Runs the app on a computer: the screen part and the service on http://localhost:8390
const http = require('http'), fs = require('fs'), path = require('path');
const APP = path.join(__dirname, 'app');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' };
// front(req, res): what else is served there; true when it has answered.
function dev(port, options, front) {
    const service = require('./app/service/index.js'); service.start(options);
    const web = http.createServer((req, res) => {
        // Only from this computer: a web page must not reach the signed-in service under a name of its own.
        if (!/^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host || '')) { res.writeHead(403); return res.end(); }
        if (front && front(req, res)) return;
        if (/^\/(api|list|piece)\//.test(req.url)) {
            const headers = { 'content-type': 'application/json', 'x-moja-tv': req.headers['x-moja-tv'] || '', host: '127.0.0.1' };
            const p = http.request({ host: '127.0.0.1', port: (service.current() && service.current().address() || {}).port || 1, path: req.url, method: req.method, headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
            p.on('error', () => { res.writeHead(502); res.end(); });
            return req.pipe(p);
        }
        const f = path.join(APP, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
        if (!f.startsWith(APP + path.sep) || f.startsWith(path.join(APP, 'service')) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(f).pipe(res);
    });
    web.listen(port, '127.0.0.1');
    return web;
}
module.exports = dev;
if (require.main === module) { dev(8390); console.log('http://localhost:8390'); }
