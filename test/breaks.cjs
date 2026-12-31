// The last seconds of a decision: from what was heard elsewhere to breaks. The same cases for the TV and for the computer.
const assert = require('assert'), fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const { loud } = require('../app/js/sound.js')(null), FPS = 8000 / 256;
const hits = (length, ...heard) => { const h = new Uint8Array(Math.round(length * FPS)); heard.forEach(([a, b]) => h.fill(1, Math.round(a * FPS), Math.round(b * FPS))); return h; };
const H = 3600, news = [[6250, 6276], [6278, 6307], [6360, 6372]]; // commercials until 19:00:07, a jingle of the news a minute later
const cases = [
    ['news begin on time after commercials', 7200, news, [], []],
    ['the same in the middle of a programme is a break', 10800, news, [], [[6250, 6372]]],
    ['the end of the recording is ten minutes later', 6900, news, [], []],
    ['news without a mark are not a break', 7200, [], [[6258, 6528]], [], 6528],
    ['the same, the last picture some seconds before the end', 7200, [], [[6318, 6678]], [], 6684],
    ['a break still on, in the middle of a programme', 7200, [], [[2000, 2200]], [[2000, 2200]], 2200],
    ['what was on before the programme', 7200, [], [[0, 138]], []],
    ['a break seen and heard', 7200, [[2000, 2100], [2102, 2300]], [[2010, 2280]], [[2000, 2300]]],
    ['music of a film, the mark stays', 7200, [[1400, 1440], [1445, 1490], [2000, 2100], [2102, 2300]], [[2010, 2280]], [[2000, 2300]]],
    ['the same, short moments without the mark', 7200, [[1400, 1440], [1445, 1490], [2000, 2100], [2102, 2300]], [[2010, 2280]], [[2000, 2300]], 0, [[1420, 1430], [2010, 2280]]],
    ['a short break, the mark is away for a minute', 7200, [[1400, 1440], [1445, 1490], [2000, 2100], [2102, 2300]], [[2010, 2280]], [[1400, 1490], [2000, 2300]], 0, [[1410, 1470], [2010, 2280]]],
    ['the mark never went away in a break: it proves nothing', 7200, [[1400, 1440], [1445, 1490]], [], [[1400, 1490]], 0, []],
    ['trailers before a programme that began late', 7200, [[300, 340], [345, 400], [2000, 2100], [2102, 2300]], [[2010, 2280]], [[300, 400], [2000, 2300]]]
];
let bad = 0; const check = (name, f) => { try { f(); console.log('OK  ', name); } catch (e) { bad++; console.log('FAIL', name, e.message.split('\n').slice(0, 9).join(' ')); } };
const close = (a, b) => { assert.equal(a.length, b.length, JSON.stringify(a)); a.forEach((x, i) => assert.ok(Math.abs(x[0] - b[i][0]) < .2 && Math.abs(x[1] - b[i][1]) < .2, JSON.stringify(a))); };
for (const [name, stop, heard, picture, want, length] of cases) if (!picture.length && name.indexOf('proves nothing') < 0) check('TV: ' + name, () => close(loud(hits(length || stop, ...heard), stop), want));
const code = `import sys,json,numpy as np
sys.dont_write_bytecode=True; sys.path.insert(0,sys.argv[1]); import ads
for name,stop,heard,picture,want,length,hidden in json.load(sys.stdin):
    h=np.zeros(round(length*ads.FPS),np.uint8)
    for a,b in heard: h[round(a*ads.FPS):round(b*ads.FPS)]=1
    print(json.dumps(ads.together(picture,ads.loud(h,stop),length,None,stop,hidden)))`;
const r = spawnSync(process.env.PYTHON || 'python', ['-c', code, path.join(__dirname, '../ads')], { input: JSON.stringify(cases.map(c => [...c.slice(0, 5), c[5] || c[1], c[6] || null])), encoding: 'utf8' });
const lines = r.stdout.trim().split('\n');
cases.forEach((c, i) => check('computer: ' + c[0], () => close(JSON.parse(lines[i] || r.stderr.slice(-300)), c[4])));
console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
