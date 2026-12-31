"""Writes docs/update: the version that the app in the televisions downloads by itself. Signed, so nobody else can make one.

The key is not in the repository: ~/.mojatv-signing/update-key.pem. Without it the televisions take no more updates.
Pushing docs/update to main is what sends it out. What config.xml, start.html, js/start.js or service/index.js
bring new comes only with an installation. Needs the package "cryptography".

--key FILE --out FOLDER --version X are for the tests.
"""
import argparse, base64, json, pathlib, re
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
import build

a = argparse.ArgumentParser()
a.add_argument('--key', type=pathlib.Path, default=pathlib.Path.home() / '.mojatv-signing/update-key.pem')
a.add_argument('--out', type=pathlib.Path, default=build.root / 'docs/update')
a.add_argument('--version')
a = a.parse_args()
own = build.version()
version = a.version or own


def read(name):
    return (build.app / name).read_text(encoding='utf-8').replace("'%s'" % own, "'%s'" % version)


def script(m):
    text = read(m[1])
    assert '</script' not in text and '<!--' not in text, m[1]
    return '<script>' + text + '\n//# sourceURL=' + m[1] + '\n</script>'


page = read('index.html').replace('content="%s"' % own, 'content="%s"' % version)
page = page.replace('<link rel="stylesheet" href="app.css">', '<style>' + read('app.css') + '</style>')
page = re.sub(r'<script src="(js/[\w.]+)"></script>', script, page)
assert 'src="js/' not in page and '<style>' in page
skip = ('index.js', 'home.json', 'ca.pem', 'update.pem')
service = {f.name: read('service/' + f.name) for f in sorted((build.app / 'service').iterdir()) if f.name not in skip}
text = json.dumps({'version': version, 'page': page, 'service': service}, ensure_ascii=False)
key = serialization.load_pem_private_key(a.key.read_bytes(), None)
signature = base64.b64encode(key.sign(text.encode('utf-8'), padding.PKCS1v15(), hashes.SHA256())).decode()
a.out.mkdir(parents=True, exist_ok=True)
(a.out / 'app.json').write_text(json.dumps({'signature': signature, 'text': text}, ensure_ascii=False), encoding='utf-8', newline='\n')
(a.out / 'version.txt').write_text(version + '\n', encoding='utf-8', newline='\n')
print(version, 'size', (a.out / 'app.json').stat().st_size, sorted(service))
