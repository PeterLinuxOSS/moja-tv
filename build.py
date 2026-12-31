"""Packs the app into build/PeterTV-<version>.wgt, not signed: the TV takes only a package signed for it,
see README. Needs nothing but Python 3.

app/service/home.json (the address of the computer that finds commercial breaks) belongs to one household,
so it goes in only with --home.
"""
import io, pathlib, re, sys, zipfile

root = pathlib.Path(__file__).resolve().parent
app = root / 'app'


def version():
    v = re.search(r'version="([\d.]+)" viewmodes', (app / 'config.xml').read_text(encoding='utf-8'))[1]
    assert "VERSION = '%s'" % v in (app / 'service/index.js').read_text(encoding='utf-8'), 'versions differ'
    return v


def pack(home=False):
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in sorted(app.rglob('*')):
            if f.is_file() and (home or f.name != 'home.json'):
                z.write(f, f.relative_to(app).as_posix())
    return out.getvalue()


if __name__ == '__main__':
    (root / 'build').mkdir(exist_ok=True)
    p = root / 'build' / ('PeterTV-%s.wgt' % version())
    p.write_bytes(pack('--home' in sys.argv))
    print(p.name, p.stat().st_size, zipfile.ZipFile(p).namelist())
