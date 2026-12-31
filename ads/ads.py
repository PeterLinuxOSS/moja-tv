#!/usr/bin/env python3
"""Finds the commercial breaks in a recorded programme.

1. Picture: the age mark in the top right corner is there during a programme and missing in a break.
   Quick, but trailers at the end of a break may carry the mark, and news or fairy tales have none.
2. Sound: commercials, trailers and jingles are heard again elsewhere, a film is not.
   The more programmes of the station are known, the better.

POST /ads   {"id", "group", "at", "url", "quick"} -> {"ads": [[from, to], ...], "length", "mark": bool, "want": n, "partial": bool}
            quick: from the picture only; partial: the picture is not read whole yet, ask again
POST /learn {"id", "group", "at", "url"} -> {}   the sound of another programme, to compare with
POST /again {"id"} -> the same as /ads, from what is known by now; nothing is downloaded
Times are seconds from the start, "at" is the start in milliseconds, "want" says how many more programmes would help.
"""
import json, os, re, subprocess, sys, tempfile, threading, time, urllib.parse, urllib.request
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np

HOSTS = set(os.environ.get('ADS_HOSTS', 'cdn.flexitv.sk').split(','))
FFMPEG = os.environ.get('FFMPEG', 'ffmpeg')
STORE = os.environ.get('STATE_DIRECTORY', '')
NAMES = set(filter(None, os.environ.get('ADS_NAMES', '').split(',')))  # what the app may call this computer; more than the address it listens at


# ---- reading the recording

class Refused(Exception):
    pass


class SameHosts(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, new):
        check(new)
        return super().redirect_request(req, fp, code, msg, headers, new)


opener = urllib.request.build_opener(SameHosts)


def check(url):
    u = urllib.parse.urlsplit(url)
    if u.scheme != 'https' or u.hostname not in HOSTS or u.port not in (None, 443):
        raise Refused('address')


def get(url, limit=None):
    check(url)
    r = urllib.request.Request(url, headers={'Range': 'bytes=0-%d' % (limit - 1)} if limit else {})
    left, out, until = limit or 5000000, [], time.time() + 30  # the timeout below is for each reading only
    with opener.open(r, timeout=15) as f:
        while left > 0:
            d = f.read1(min(left, 65536))
            if not d:
                break
            out.append(d)
            left -= len(d)
            if time.time() > until:
                raise OSError('too slow')
    return b''.join(out)


def load(url, limit=None):
    """A piece, or nothing: one missing piece does not matter."""
    try:
        return get(url, limit)
    except Refused:
        raise
    except Exception:
        return b''


def enough(data):
    """Most pieces missing: the viewer left and the address does not work any more."""
    if sum(not d for d in data) > len(data) * .1 + 1:
        raise OSError('pieces are missing')


class Recording:
    """The lists of one recording: times and addresses of the small picture and of the sound."""

    def __init__(self, url):
        lines = get(url).decode().splitlines()
        pictures, sound, only = [], None, None
        for i, l in enumerate(lines):
            size = re.search(r'RESOLUTION=\d+x(\d+)', l)
            if l.startswith('#EXT-X-STREAM-INF'):
                if size:
                    pictures.append((abs(int(size[1]) - 360), urllib.parse.urljoin(url, lines[i + 1])))
                else:
                    only = urllib.parse.urljoin(url, lines[i + 1])
            m = re.match(r'#EXT-X-MEDIA:.*TYPE=AUDIO.*URI="([^"]+)"', l)
            if m and not sound:
                sound = urllib.parse.urljoin(url, m[1])
        self.picture = min(pictures)[1] if pictures else url
        self.sound = sound or only or self.picture

    @staticmethod
    def pieces(url):
        out, at, length = [], 0.0, 0.0
        for l in get(url).decode().splitlines():
            if l.startswith('#EXTINF:'):
                length = float(l[8:].split(',')[0])
                if not 0 <= length < 60:
                    raise ValueError('length of a piece')
            elif l and l[0] != '#':
                out.append((at, urllib.parse.urljoin(url, l)))
                at += length
        if len(out) > 20000 or at > 12 * 3600:
            raise ValueError('length of the recording')
        return out, at


# ---- the age mark

LONGEST = 720  # no commercial break takes longer
RERUN = 240  # seconds; commercials are not repeated in the same order for so long
GAP = 15
TITLES = 70  # seconds without a gap: the opening or the closing titles of a series
SOUND = 2500000  # bytes; a hundred of them must fit into the memory
PIECE = 188 * 425  # enough for the first picture of a piece
W, H, X = 120, 64, 520  # the corner of a 640 x 360 picture


def corners(times, data):
    """[(index, corner)] of the first pictures of pieces; one decoder for all of them."""
    with tempfile.NamedTemporaryFile(suffix='.ts', delete=False) as f:
        for d in data:
            f.write(d[:len(d) // 188 * 188])
    try:
        r = subprocess.run([FFMPEG, '-nostdin', '-loglevel', 'info', '-threads', '2', '-skip_frame', 'nokey', '-copyts', '-f', 'mpegts', '-i', f.name,
            '-an', '-vf', 'showinfo,scale=640:360,crop=%d:%d:%d:0,format=gray' % (W, H, X), '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], capture_output=True, timeout=120)
    finally:
        os.unlink(f.name)
    a = np.frombuffer(r.stdout[:len(r.stdout) // (W * H) * W * H], np.uint8).reshape(-1, H, W)
    there = [i for i, d in enumerate(data) if d]
    if len(a) == len(there):
        return list(zip(there, a))
    pts = np.array([float(x) for x in re.findall(rb'pts_time:\s*([\d.]+)', r.stderr)])[:len(a)]
    if not len(pts) or not there:
        return []
    # More than one picture came out of some piece: the clock inside tells which is which.
    clock = (pts - pts[0]) % 95443.7 + times[there[0]]
    out = {}
    for c, p in zip(clock, a):
        i = min(there, key=lambda k: abs(times[k] - c))
        if abs(times[i] - c) < 1 and i not in out:
            out[i] = p
    return sorted(out.items())


def blobs(k):
    """Connected groups of pixels, small gaps allowed."""
    left = set(zip(*np.nonzero(k)))
    while left:
        group, todo = [], [left.pop()]
        while todo:
            y, x = todo.pop()
            group.append((y, x))
            for dy in range(-3, 4):
                for dx in range(-3, 4):
                    n = (y + dy, x + dx)
                    if n in left:
                        left.remove(n)
                        todo.append(n)
        yield np.array(group)


def shown(pictures):
    """For every picture whether the mark is there; None when no steady mark was found."""
    a = np.stack(pictures).astype(np.float32)
    gx, gy = a[:, 1:-1, 2:] - a[:, 1:-1, :-2], a[:, 2:, 1:-1] - a[:, :-2, 1:-1]
    mx, my = np.median(gx, 0), np.median(gy, 0)  # what does not move
    k = np.hypot(mx, my) > 12
    k[k.sum(1) > .5 * k.shape[1]] = False  # the edge of the black bars of a wide film
    k[:, -12:] = False
    best = None
    for g in blobs(k):
        if len(g) < 40 or np.ptp(g[:, 0]) > 40 or np.ptp(g[:, 1]) > 60:
            continue
        ys, xs = g[:, 0], g[:, 1]
        t = np.concatenate([mx[ys, xs], my[ys, xs]])
        if best is None or np.linalg.norm(t) > np.linalg.norm(best[2]):
            best = ys, xs, t
    if best is None:
        return None
    ys, xs, t = best
    v = np.concatenate([gx[:, ys, xs], gy[:, ys, xs]], 1)
    return (v @ t) / (np.linalg.norm(v, axis=1) * np.linalg.norm(t) + 60) > .5


def marked(times, pictures):
    """Like shown(). When the schedule was late, two programmes with different marks are on one recording."""
    on = shown(pictures)
    if on is None:
        return None
    on = np.array(on)
    todo = [(0, len(on))]
    for _ in range(4):
        again = []
        for start, stop in todo:
            for v, a, b in runs(on[start:stop]):
                a, b = a + start, b + start
                if not v and b - a > 25 and times[b - 1] - times[a] > LONGEST:
                    more = shown(pictures[a:b])
                    if more is not None and more.any():
                        on[a:b] = more
                        again.append((a, b))
        todo = again
    return on


def runs(values):
    out = []
    for i, v in enumerate(values):
        if out and out[-1][0] == v:
            out[-1][2] = i + 1
        else:
            out.append([v, i, i + 1])
    return out


def missing(times, on, end):
    at = lambda i: times[i] if i < len(times) else end
    return [[float(at(a)), float(at(b))] for v, a, b in runs(list(on)) if not v]


def breaks(times, on, end):
    on = list(on)
    at = lambda i: times[i] if i < len(times) else end

    def turn(value, shorter, inside=False):
        for v, a, b in runs(on):
            if v == value and at(b) - at(a) < shorter and not (inside and (a == 0 or b == len(on))):
                on[a:b] = [not v] * (b - a)
    turn(False, 30)  # a bright scene hides the mark for a moment
    turn(True, 240, True)  # trailers inside a break carry a mark as well
    return [[float(at(a)), float(at(b))] for v, a, b in runs(on) if not v and at(b) - at(a) >= 90]


# ---- sound

RATE, HOP, SIZE = 8000, 256, 2048
FPS = RATE / HOP
EDGES = np.round(np.geomspace(300, 3000, 34) / RATE * SIZE).astype(int)


def prints(pcm):
    """One 32-bit number for every 32 ms of sound (Haitsma and Kalker): the same recording gives nearly the same numbers."""
    if len(pcm) < SIZE:
        return np.zeros(0, np.uint32)
    window = np.hanning(SIZE).astype(np.float32)
    out, last = [], None
    for a in range(0, len(pcm) - SIZE + 1, HOP * 4000):
        f = np.lib.stride_tricks.sliding_window_view(pcm[a:a + HOP * 3999 + SIZE].astype(np.float32), SIZE)[::HOP] * window
        c = np.cumsum(np.abs(np.fft.rfft(f, axis=1)).astype(np.float32) ** 2, 1, dtype=np.float64)
        e = np.log(c[:, EDGES[1:]] - c[:, EDGES[:-1]] + 1e3)
        d = e[:, :-1] - e[:, 1:]
        change = np.diff(d, axis=0, prepend=d[:1] if last is None else last[None])
        last = d[-1]
        out.append(np.packbits(change > 0, axis=1).copy().view('>u4')[:, 0].astype(np.uint32))
    return np.concatenate(out)


def alike(q, r, ranked, order, later, block):
    """[(from, to, how much later in r)] of three-second blocks of q that are in r at another time."""
    lo, hi = np.searchsorted(ranked, q, 'left'), np.searchsorted(ranked, q, 'right')
    n = hi - lo
    ok = (n > 0) & (n <= 60) & (q != 0) & (q != 0xffffffff)
    if not ok.any():
        return []
    mine = np.repeat(np.nonzero(ok)[0], n[ok])
    k = np.arange(len(mine)) - np.repeat(np.cumsum(n[ok]) - n[ok], n[ok])
    d = order[np.repeat(lo[ok], n[ok]) + k] - mine
    far = np.abs(d + later * FPS) > 30 * FPS
    mine, d = mine[far], d[far]
    half = block // 2
    places = []
    key, count = np.unique((mine // half).astype(np.int64) * 4000003 + (d + 2000000), return_counts=True)
    for x in key[count >= 3]:
        b, y = int(x // 4000003) * half, int(x % 4000003) - 2000000
        a, z = max(0, b - block // 4), min(len(q), b + block * 3 // 4)
        if a + y < 0 or z + y > len(r) or z - a < half:
            continue
        if np.bitwise_count(q[a:z] ^ r[a + y:z + y]).mean() < 10.5:  # of 32 bits; chance gives 16
            places.append((a, z, y))
    return places


def heard(rows, r, later=0, block=96):
    """For every print of a recording: 1 when the same three seconds are somewhere in r at another time, plus 2 in titles.
    Results of more comparisons are put together with |.
    rows: the prints, and those half a step later. The same commercial seldom starts at the same fraction of a step.
    later: by how many seconds r starts after q; recordings overlap and the same moment says nothing."""
    order = np.argsort(r, kind='stable')
    places = [p for q in rows for p in alike(q, r, r[order], order, later, block)]
    hits, titles, again = np.zeros(len(rows[0]), np.uint8), np.zeros(len(rows[0]), np.uint8), np.zeros(len(rows[0]), bool)
    # A long piece in the same order is the programme shown again, not commercials: nothing there counts.
    long, rest = {}, []
    for a, z, y in places:
        long[y // 32] = long.get(y // 32, 0) + block // 2
    runs = {}  # the same for shorter pieces, but only those without a gap
    for a, z, y in sorted(places):
        if sum(long.get(y // 32 + k, 0) for k in (-1, 0, 1)) >= RERUN * FPS:
            again[a:z] = True
            continue
        rest.append((a, z))
        for k in (0, 1):  # an offset at the edge of two boxes belongs to both
            run = runs.setdefault((y // 32 + k), [])
            if run and a - run[-1][1] <= GAP * FPS:
                run[-1][1] = max(run[-1][1], z)
            else:
                run.append([a, z])
    for run in runs.values():
        for a, z in run:
            if z - a >= TITLES * FPS:
                again[a:z] = True
                titles[a:z] = 2
    for a, z in rest:
        if not again[(a + z) // 2]:
            hits[a:z] = 1
    return hits | titles


def ends(stop):
    """Where the programme itself may end: a recording goes on for 10 or 15 minutes, by the station."""
    return [stop - 900, stop - 600] if stop else []


def loud(hits, stop=None, gap=100, least=75, share=.2):
    """Breaks from places that were heard elsewhere too."""
    out = []
    # The next programme began on time: its jingles do not belong to the commercials before it.
    over = lambda a, b: b - a > 30 and any(abs(a - e) < 30 for e in ends(stop))
    for v, a, b in runs(hits & 1):
        if not v or b - a < 2 * FPS:
            continue
        a, b = a / FPS, b / FPS
        if out and a - out[-1][1] < gap and not over(out[-1][1], a):
            out[-1][1] = b
            out[-1][2] += b - a
            out[-1][3] += 1
        else:
            out.append([a, b, b - a, 1])
    # Titles are heard at both ends of one episode as well. Whole breaks may be repeated too, but those are longer.
    titles = lambda a, b: b - a < 180 and (hits[int(a * FPS):int(b * FPS)] & 2).mean() > 1.6
    return [[a, b] for a, b, sure, n in out if b - a >= least and n > 1 and sure >= share * (b - a) and not titles(a, b)]


def seen(picture, sound, length, stop=None, hidden=None):
    """The breaks from the sound without those where the age mark stayed on the screen: music of a film
    that another film has as well. Only when the mark is known to go away in the breaks of this recording,
    and not where one programme follows another: trailers there carry a mark too.
    hidden: every moment without the mark, also the short ones; not known for older programmes."""
    both = lambda s, p: min(s[1], p[1]) - max(s[0], p[0])
    if not any(both(s, p) > 20 for s in sound for p in picture if p[1] - p[0] <= LONGEST):
        return sound
    last = min(ends(stop) or [length - 900]) - 120
    first = 600 if hidden is None else 120  # programmes begin late
    gone = lambda s: sum(max(0, both(s, h)) for h in hidden or []) >= .3 * (s[1] - s[0])
    return [s for s in sound if s[0] < first or s[1] > last or any(both(s, p) > 0 for p in picture) or gone(s)]


def together(picture, sound, length, hits=None, stop=None, hidden=None):
    """Both see the same breaks: from the first sign of one to the last sign of it.
    Taking a piece of a film for a break is worse than missing a break.
    hits: what was heard elsewhere, when enough is known to tell that there was nothing."""
    out = []
    for a, b in picture:
        if b - a > LONGEST:
            continue
        if hits is not None and (hits[int(a * FPS):int(b * FPS)] & 1).mean() < .1:
            continue
        # At both edges of a recording there is another programme, and news have no mark at all: only the sound tells there.
        # In the middle of a programme on air it is a break that has not ended yet. The last picture is some seconds before the end.
        if a > 3 and (b < length - 15 or b - a < 480 and not any(a > e - 120 for e in ends(stop)[:1])):
            out.append([a, b])
    out = sorted(out + [list(s) for s in seen(picture, sound, length, stop, hidden)])
    joined = []
    for a, b in out:
        if joined and a - joined[-1][1] < 45:
            joined[-1][1] = max(joined[-1][1], b)
        else:
            joined.append([a, b])
    return [[round(a, 1), round(b, 1)] for a, b in joined if b - a <= LONGEST * 1.5]


# ---- what is known

class Programme:
    def __init__(self, group, at):
        self.group, self.at = group, at
        self.lock = threading.Lock()
        self.file = None  # where the sound is once it is saved
        self.found, self.length, self.partial = None, 0, False
        self.stop = None  # seconds from its start
        self.hidden = None  # [[from, to]] without the age mark
        self.pictures = {}  # index of the piece: corner
        self.sound = np.zeros((2, 0), np.uint32)  # the second row half a step later
        self.read = 0  # pieces of sound

    @property
    def sound(self):
        if self.prints is None:
            self.prints = self.peek()
        return self.prints

    @sound.setter
    def sound(self, value):
        self.prints = value

    def peek(self):
        """The sound, without keeping it in memory."""
        s = self.prints
        if s is None:
            try:
                with np.load(self.file) as z:
                    s = z['sound']
            except OSError:  # forgotten meanwhile
                return np.zeros((2, 0), np.uint32)
        return np.stack([s, np.zeros_like(s)]) if s.ndim == 1 else s  # from an older version

    def look(self, rec, until):
        """Old recordings come slowly; after the given time the rest is left for the next question."""
        self.partial = False
        pieces, self.length = rec.pieces(rec.picture)
        want = [i for i in range(0, len(pieces), 2) if i not in self.pictures]
        if not self.fetch(pieces, want, until):
            self.partial = True
            return None
        order = sorted(self.pictures)
        times = [pieces[i][0] for i in order]
        on = marked(times, [self.pictures[i] for i in order]) if len(order) > 20 else None
        if on is None:
            return None
        found = breaks(times, on, self.length)
        self.hidden = missing(times, on, self.length)
        # Twice as fine around the edges.
        near = {i for i in range(1, len(pieces), 2) if i not in self.pictures and any(abs(pieces[i][0] - e) < 20 for b in found for e in b)}
        if near:
            self.partial = not self.fetch(pieces, sorted(near), until)
            order = sorted(self.pictures)
            times = [pieces[i][0] for i in order]
            found = breaks(times, marked(times, [self.pictures[i] for i in order]), self.length)
        return found

    def fetch(self, pieces, want, until):
        with ThreadPoolExecutor(6) as pool:
            for a in range(0, len(want), 60):  # not everything in memory at once
                if time.time() > until:
                    return False
                part = want[a:a + 60]
                data = list(pool.map(lambda i: load(pieces[i][1], PIECE), part))
                enough(data)
                for i, c in corners([pieces[i][0] for i in part], data):
                    self.pictures[part[i]] = c
        return True

    def listen(self, rec):
        pieces, self.length = rec.pieces(rec.sound)
        with ThreadPoolExecutor(6) as pool:
            for a in range(self.read, len(pieces), 100):
                part = pieces[a:a + 100]
                data = list(pool.map(lambda p: load(p[1], SOUND), part))
                enough(data)
                data = b''.join(data)
                pcm = subprocess.run([FFMPEG, '-nostdin', '-loglevel', 'quiet', '-protocol_whitelist', 'pipe', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', str(RATE), '-f', 's16le', '-'],
                    input=data, stdout=subprocess.PIPE, timeout=120).stdout
                pcm = np.frombuffer(pcm[:len(pcm) // 2 * 2], '<i2')
                start = round(part[0][0] * FPS)
                end = round((pieces[a + 100][0] if a + 100 < len(pieces) else self.length) * FPS)
                whole = np.zeros((2, end), np.uint32)
                whole[:, :min(start, self.sound.shape[1])] = self.sound[:, :start]
                for row in (0, 1):
                    p = prints(pcm[row * HOP // 2:])[:end - start]
                    whole[row, start:start + len(p)] = p
                self.sound = whole
                self.read = a + len(part)


known = OrderedDict()  # name -> Programme
guard = threading.Lock()
heavy = threading.Semaphore(1)  # one at a time: it is a small computer
KEEP = int(os.environ.get('ADS_KEEP', '60'))
NEAREST = 60  # programmes to compare with
LOOK = 15  # seconds for pictures in one answer


def programme(name, group, at):
    with guard:
        p = known.get(name)
        if not p:
            p = known[name] = Programme(group, at)
        known.move_to_end(name)
        while len(known) > KEEP:
            forget(next(iter(known)))
        for old in list(known)[:-8]:
            known[old].pictures = {}
            if known[old].file and not known[old].lock.locked():
                known[old].prints = None  # it is on the disk
        return p


def path(name):
    return os.path.join(STORE, re.sub(r'[^0-9A-Za-z-]', '_', name) + '.npz')


def forget(name):
    known.pop(name, None)
    if STORE and os.path.exists(path(name)):
        os.unlink(path(name))


def save(name, p):
    if STORE:
        new = path(name) + '.new'
        with open(new, 'wb') as f:
            np.savez(f, sound=p.sound, read=p.read, group=p.group, at=p.at, length=p.length, stop=p.stop or 0, mark=p.found is not None, found=np.array(p.found or [], float).reshape(-1, 2),
                **({} if p.hidden is None else {'hidden': np.array(p.hidden, float).reshape(-1, 2)}))
        os.replace(new, path(name))
        p.file = path(name)


def restore():
    files = [f for f in os.listdir(STORE) if f.endswith('.npz')] if STORE else []
    for f in sorted(files, key=lambda f: os.path.getmtime(os.path.join(STORE, f))):
        try:
            with np.load(os.path.join(STORE, f)) as z:
                p = Programme(str(z['group']), int(z['at']))
                p.read = int(z['read'])
                p.length = float(z['length']) if 'length' in z.files else z['sound'].shape[-1] / FPS
                p.stop = float(z['stop']) or None if 'stop' in z.files else None
                p.found = z['found'].tolist() if 'mark' in z.files and z['mark'] else None
                p.hidden = z['hidden'].tolist() if 'hidden' in z.files else None
            p.prints, p.file = None, os.path.join(STORE, f)
            known[f[:-4]] = p
        except Exception:
            os.unlink(os.path.join(STORE, f))


def learn(name, group, at, url):
    rec = Recording(url)  # first of all: a wrong address must not push out what is known
    p = programme(name, group, at)
    with p.lock, heavy:
        before = p.read
        p.listen(rec)
        if p.read != before:
            save(name, p)


def find(name, group, at, url, quick=False, stop=None):
    rec = Recording(url)
    p = programme(name, group, at)
    p.stop = stop or p.stop
    with p.lock:
        with heavy:
            found = p.look(rec, time.time() + LOOK)
            if quick:
                return {'ads': together(found or [], [], p.length, stop=p.stop), 'length': p.length, 'mark': found is not None, 'want': 1, 'partial': p.partial}
            before = p.read
            p.listen(rec)
            if p.read != before or found != p.found:
                p.found = found
                save(name, p)
        return result(name, p)


def again(name, stop=None):
    with guard:
        p = known[name]
    with p.lock:
        p.stop = stop or p.stop
        return result(name, p)


def result(name, p):
    group, at, found, mine = p.group, p.at, p.found, p.peek()
    with guard:
        others = [o for k, o in known.items() if k != name and o.group == group and o.read]
    # Commercials change within days; the nearest programmes say the most.
    others.sort(key=lambda o: abs(o.at - at))
    hits = heard(mine, mine[0])
    for o in others[:NEAREST]:
        hits |= heard(mine, o.peek()[0], (o.at - at) / 1000)
    # At night there are other commercials.
    near = sum(abs(o.at - at) < 36 * 3600e3 and 7 <= time.localtime(o.at / 1000).tm_hour <= 22 for o in others)
    return {'ads': together(found or [], loud(hits, p.stop), p.length, hits if near >= 3 else None, p.stop, p.hidden), 'length': p.length, 'mark': found is not None, 'want': max(0, 4 - near), 'partial': p.partial}


waiting = threading.Semaphore(6)  # more questions at once than a household has


class Handler(BaseHTTPRequestHandler):
    timeout = 20  # for a question that never comes

    def answer(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.answer(200, {'ok': True, 'known': len(known)}) if self.path == '/health' else self.answer(404, {})

    def do_POST(self):
        size = int(self.headers.get('Content-Length') or 0)
        if self.path not in ('/ads', '/learn', '/again', '/note') or not 0 < size < 30000:
            return self.answer(404, {})
        # A web page can send neither: it would have to ask first, or to come under a name of its own.
        if self.headers.get_content_type() != 'application/json' or NAMES and self.headers.get('Host', '').rsplit(':', 1)[0] not in NAMES:
            return self.answer(403, {})
        if not waiting.acquire(blocking=False):
            return self.answer(503, {'error': 'busy'})
        t = time.time()
        try:
            b = json.loads(self.rfile.read(size))
            if self.path == '/note':
                for l in (b['lines'] if isinstance(b.get('lines'), list) else [b['text']])[:41]:
                    print('note:', re.sub(r'[^\w .,:+()/-]', '_', str(l))[:300], flush=True)
                return self.answer(200, {})
            name = re.sub(r'[^0-9A-Za-z-]', '_', str(b['id']))[:80]
            stop = (int(b['stop']) - int(b.get('at') or name.split('-')[-1])) / 1000 if b.get('stop') else None
            if self.path == '/again':
                return self.answer(200, again(name, stop)) if name in known else self.answer(404, {})
            what = name, str(b.get('group', ''))[:20], int(b.get('at') or name.split('-')[-1]), str(b['url'])
            r = find(*what, quick=b.get('quick') is True, stop=stop) if self.path == '/ads' else learn(*what) or {}
            print(self.path, name, 'quick' if b.get('quick') else '', len(r.get('ads', [])), 'breaks', round(time.time() - t, 1), 's', flush=True)
            self.answer(200, r)
        except Refused:
            self.answer(400, {'error': 'address'})
        except Exception as e:
            print('failed:', type(e).__name__, file=sys.stderr, flush=True)  # the address holds a token, never print it
            self.answer(502, {'error': type(e).__name__})
        finally:
            waiting.release()

    def log_message(self, *a):
        pass


if __name__ == '__main__':
    restore()
    if os.environ.get('ADS_BIND'):
        NAMES.add(os.environ['ADS_BIND'])
    ThreadingHTTPServer((os.environ.get('ADS_BIND', '127.0.0.1'), int(os.environ.get('ADS_PORT', '8112'))), Handler).serve_forever()
