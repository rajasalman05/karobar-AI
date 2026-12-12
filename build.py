"""Build the site into dist/ and keep vercel.json in step with it.

    python3 build.py

dist/index.html is one self-contained page: page.html with engine.js, ai.js, web.js, report.js and app.js inlined.
Vercel serves dist/ as it is (no build step on Vercel), so run this and commit the result.
"""
import base64, hashlib, json, pathlib, re

root = pathlib.Path(__file__).parent
dist = root / 'dist'
SUPABASE = 'https://vbtujlpltutoapvqdcsl.supabase.co'

page = (root / 'src/page.html').read_text()
for tag, name in [('/*ENGINE*/', 'engine.js'), ('/*AI*/', 'ai.js'), ('/*WEB*/', 'web.js'), ('/*REPORT*/', 'report.js'), ('/*APP*/', 'app.js')]:
    code = (root / 'src' / name).read_text()
    assert '</script' not in code.lower(), name
    assert tag in page, tag
    page = page.replace(tag, code.rstrip(), 1)
(dist / 'index.html').write_text(page)

(dist / 'manifest.webmanifest').write_text((root / 'src/manifest.webmanifest').read_text())

# the service worker gets a version that changes whenever anything the app ships changes
digest = hashlib.sha256()
for f in sorted(dist.glob('*')):
    if f.name != 'sw.js' and f.is_file():
        digest.update(f.name.encode()); digest.update(f.read_bytes())
version = digest.hexdigest()[:12]
(dist / 'sw.js').write_text((root / 'src/sw.js').read_text().replace('/*VERSION*/', version))

# Content Security Policy: only the page's own inline scripts (by hash), our own files, Google Fonts and Supabase
scripts = re.findall(r'<script>(.*?)</script>', page, re.S)
assert len(scripts) == 5, len(scripts)
hashes = ' '.join("'sha256-%s'" % base64.b64encode(hashlib.sha256(s.encode()).digest()).decode() for s in scripts)
csp = '; '.join([
    "default-src 'none'",
    'script-src ' + hashes,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "img-src 'self' data: blob:",
    "connect-src 'self' " + SUPABASE,
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
])
common = [
    {'key': 'X-Content-Type-Options', 'value': 'nosniff'},
    {'key': 'Referrer-Policy', 'value': 'strict-origin-when-cross-origin'},
]
config = {
    '$schema': 'https://openapi.vercel.sh/vercel.json',
    'framework': None,
    'installCommand': None,
    'buildCommand': None,
    'outputDirectory': 'dist',
    'headers': [
        {'source': '/', 'headers': common + [
            {'key': 'Content-Security-Policy', 'value': csp},
            {'key': 'Permissions-Policy', 'value': 'camera=(self), microphone=(self), geolocation=(), payment=()'},
        ]},
        {'source': '/index.html', 'headers': common + [
            {'key': 'Content-Security-Policy', 'value': csp},
            {'key': 'Permissions-Policy', 'value': 'camera=(self), microphone=(self), geolocation=(), payment=()'},
        ]},
        {'source': '/sw.js', 'headers': common + [{'key': 'Cache-Control', 'value': 'public, max-age=0, must-revalidate'}]},
        {'source': '/manifest.webmanifest', 'headers': common + [{'key': 'Content-Type', 'value': 'application/manifest+json'}]},
    ],
}
(root / 'vercel.json').write_text(json.dumps(config, indent=2) + '\n')
print('index.html', len(page), 'bytes; sw version', version, '; csp scripts', len(scripts))
