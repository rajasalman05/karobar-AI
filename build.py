import pathlib
root = pathlib.Path(__file__).parent
page = (root/'src/page.html').read_text()
for tag, name in [('/*ENGINE*/','engine.js'), ('/*AI*/','ai.js'), ('/*APP*/','app.js')]:
    code = (root/'src'/name).read_text()
    assert '</script' not in code.lower(), name
    page = page.replace(tag, code.rstrip(), 1)
(root/'dist/index.html').write_text(page)
print('index.html', len(page), 'bytes')
