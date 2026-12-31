"""Packs the app into build/MojaTV-<version>.wgt, not signed: the TV takes only a package signed for it,
see README. Needs nothing but Python 3.

app/service/home.json (the address of the computer that finds commercial breaks) belongs to one household,
so it goes in only with --home.
"""
import io, pathlib, re, sys, zipfile

root = pathlib.Path(__file__).resolve().parent
app = root / 'app'


def version():
    v = re.search(r'version="([\d.]+)" viewmodes', (app / 'config.xml').read_text(encoding='utf-8'))[1]
    assert "VERSION = '%s'" % v in (app / 'service/main.js').read_text(encoding='utf-8'), 'versions differ'
    assert "PACKAGE = '%s'" % v in (app / 'js/start.js').read_text(encoding='utf-8'), 'versions differ'
    assert 'name="version" content="%s"' % v in (app / 'index.html').read_text(encoding='utf-8'), 'versions differ'
    return v


def pack(home=False, name=None, icon=None):
    """name, icon: for a build with a name of its own. The integration for Home Assistant keeps its name."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in sorted(app.rglob('*')):
            if f.is_file() and (home or f.name != 'home.json'):
                data = f.read_bytes()
                if name and f.suffix in ('.html', '.js', '.xml'):
                    data = re.sub('(?<!integráciu )Moja TV', name, data.decode('utf-8')).encode('utf-8')
                if icon and f.name == 'icon.png':
                    data = icon
                z.writestr(f.relative_to(app).as_posix(), data, zipfile.ZIP_DEFLATED)
    return out.getvalue()


if __name__ == '__main__':
    (root / 'build').mkdir(exist_ok=True)
    p = root / 'build' / ('MojaTV-%s.wgt' % version())
    p.write_bytes(pack('--home' in sys.argv))
    print(p.name, p.stat().st_size, zipfile.ZipFile(p).namelist())
