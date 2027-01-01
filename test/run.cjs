// All parts at once, over one shared stream.
const { stream, sounds } = require('./mock.cjs'), { spawn } = require('child_process'), fs = require('fs'), path = require('path');
(async () => {
    const ff = stream(); while (!fs.existsSync(path.join(__dirname, 'hls/live.m3u8'))) await new Promise(r => setTimeout(r, 200));
    await new Promise(r => setTimeout(r, 5000));
    if (/L/.test(process.argv[2] || 'L')) await sounds();
    const codes = await Promise.all((process.argv[2] || 'ABCDEFGHIJKLMNO').split('').map(p => new Promise(done => { let o = ''; const c = spawn(process.execPath, ['--no-deprecation', path.join(__dirname, 'e2e.cjs'), p]); c.stdout.on('data', d => { o += d; if (process.env.LIVE) process.stdout.write(d); }); c.stderr.on('data', d => o += d); c.on('close', x => { console.log('--- part ' + p + ' ' + Math.round(process.uptime()) + ' s' + '\n' + o); done(x); }); })));
    ff.kill(); process.exit(codes.some(Boolean) ? 1 : 0);
})();
