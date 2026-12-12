"""Drive the built app like a shopkeeper: phone size, no Claude, then with a stand-in Claude."""
import pathlib, sys
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
# Serve dist/ over http like the real site does. Headless Chrome sometimes drops localStorage
# across a reload on file:// pages (a bare page with no app code shows it too under load), and
# real users never open the app from file://.
import threading, http.server, socketserver, functools
class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
class _Srv(socketserver.ThreadingTCPServer):
    allow_reuse_address = True; daemon_threads = True
_srv = _Srv(('127.0.0.1', 0), functools.partial(_Quiet, directory=str(root / 'dist')))
threading.Thread(target=_srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{_srv.server_address[1]}/index.html'
shots = root / 'test'
errors, fails = [], []

def check(cond, what):
    if not cond:
        fails.append(what)
        print('FAIL', what)

MOCK = r"""
window.__writes = []; window.__docs = new Map(); window.__calls = [];
// a record already in the cloud from another phone
window.__docs.set('e-2026-01-05', {items:[{id:'old1', m:5, d:'2026-01-05', t:1, type:'udhaar', amount:900, party:'Purana Grahak', item:'', qty:0, unit:'', note:'', lines:[], stk:[]}]});
const col = {
  doc: k => ({ set: async v => { window.__writes.push(k); window.__docs.set(k, JSON.parse(JSON.stringify(v))); } }),
  onSnapshot: next => { setTimeout(() => next({docs:[...window.__docs].map(([id, v]) => ({id, data: () => v})), metadata:{fromCache:false}}), 600); return () => {}; },
};
const sample = async (input, opts) => {
  window.__calls.push({input, tools: (opts.tools||[]).map(t => t.name)});
  const said = input[input.length-1].content;
  if (said === 'fail please') throw {code:'upstream_error'};
  const tool = n => opts.tools.find(t => t.name === n);
  await tool('record_entries').execute({entries:[{type:'udhaar', amount:750, party:'Imran'}]});
  await tool('update_stock').execute({changes:[{name:'Cheeni', action:'finished'}]});
  await tool('add_orders_and_tasks').execute({tasks:[{text:'Bank jana'}]});
  await tool('lookup').execute({party:'Imran'});
  opts.onText({text:'Imran ka udhaar likh diya.'});
  return {text:'Imran ka udhaar likh diya.'};
};
sample.limits = async () => ({tools:{maxCount:8}, images:{maxCount:1}});
sample.json = async () => [{type:'udhaar', party:'Naveed', amount:420, sure:true}, {type:'wasooli', party:'', amount:100, sure:false}];
window.claude = { use: async n => ({ db:{collection: () => col}, user:{id: async () => 'u1'}, sample }[n] || null) };
"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])

    def open_page(w, h, mock=False):
        ctx = b.new_context(viewport={'width': w, 'height': h})
        ctx.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        if mock:
            ctx.add_init_script(MOCK)
        else:
            # on its own website the app asks for a login first; these checks use the no-login mode
            ctx.add_init_script("try{localStorage.setItem('karobar-guest','1')}catch(e){}")
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(url)
        pg.wait_for_timeout(300)
        return pg

    def say(pg, text):
        pg.fill('#say', text)
        pg.press('#say', 'Enter')
        pg.wait_for_timeout(250)

    def overflow(pg):
        return pg.evaluate("[...document.querySelectorAll('main, #msgs, #sheet, body')].some(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1)")

    # 1. phone, built-in engine only
    pg = open_page(390, 780)
    pg.screenshot(path=str(shots / 'm-first.png'))
    pg.click('#nav [data-tab=chat]')
    for line in ['Ali ko 500 udhaar diya', 'Ali ne 200 wapas diye', 'aaj ki sale 12000', 'bijli bill 2500', '20 kilo cheeni aayi', 'cheeni khatam ho gayi', 'Ali ka kitna udhaar hai?']:
        say(pg, line)
    body = pg.inner_text('#msgs')
    check('Ali se Rs 300 lene hain' in body, 'balance answer after udhaar and wasooli')
    pg.screenshot(path=str(shots / 'm-chat.png'))
    pg.click('#nav [data-tab=home]')
    home = pg.inner_text('#main')
    check('Rs 9,700' in home, 'galla = 12000 + 200 - 2500')
    check('1 cheez mangwani hai' in home, 'order list alert')
    pg.reload(); pg.wait_for_timeout(400)
    check('Rs 9,700' in pg.inner_text('#main'), 'data survives reload')
    pg.click('#nav [data-tab=chat]'); pg.wait_for_selector('#msgs .msg.user')
    check('Ali ko 500 udhaar diya' in pg.inner_text('#msgs') and 'Ali se Rs 300 lene hain' in pg.inner_text('#msgs'), 'chat history survives reload')
    pg.click('#nav [data-tab=home]'); pg.wait_for_timeout(150)

    # manual forms
    pg.click('.quick [data-type=udhaar]')
    pg.fill('#e-amt', '800'); pg.fill('#e-party', 'Kashif'); pg.click('#f-entry button.btn'); pg.wait_for_timeout(200)
    pg.click('#toast [data-act=toast-undo]'); pg.wait_for_timeout(200)
    check('Kashif' not in pg.inner_text('#main'), 'undo removes the entry')
    pg.click('.quick [data-act=bill]')
    row = pg.locator('.billrow').first
    row.locator('.b-item').fill('Ghee'); row.locator('.b-qty').fill('2'); row.locator('.b-rate').fill('560')
    check('Rs 1,120' in pg.inner_text('#b-total'), 'bill total')
    pg.screenshot(path=str(shots / 'm-bill.png'))
    pg.fill('#b-party', 'Ali'); pg.click('[data-act=bill-save][data-type=udhaar]'); pg.wait_for_timeout(250)
    check('Rs 1,420 lene hain' in pg.inner_text('#sheet'), 'bill on credit adds to balance')
    pg.click('#sheet [data-act=close]')

    # demo shop, every screen
    pg.click('#gear'); pg.click('#sheet [data-act=demo]'); pg.wait_for_timeout(300)
    pg.screenshot(path=str(shots / 'm-home.png'))
    for tab in ['khata', 'maal', 'report']:
        pg.click(f'#nav [data-tab={tab}]'); pg.wait_for_timeout(200)
        pg.screenshot(path=str(shots / f'm-{tab}.png'))
        check(not overflow(pg), f'no sideways scroll on {tab}')
    pg.click('[data-act=seg][data-v=month]'); pg.wait_for_timeout(200)
    pg.screenshot(path=str(shots / 'm-month.png'))
    pg.click('[data-act=seg][data-v=day]'); pg.fill('#g-count', '100'); pg.wait_for_timeout(100)
    check('Hona chahiye' in pg.inner_text('#g-out'), 'galla check')
    pg.click('#nav [data-tab=khata]'); pg.click('#khata-rows [data-act=party] >> nth=0'); pg.wait_for_timeout(200)
    pg.screenshot(path=str(shots / 'm-party.png'))
    check(not overflow(pg), 'no sideways scroll on party sheet')
    pg.click('#sheet [data-act=close]')
    pg.click('#nav [data-tab=maal]'); pg.click('[data-act=seg][data-v=order]')
    pg.fill('#order-in', '10 packet surf'); pg.press('#order-in', 'Enter'); pg.wait_for_timeout(200)
    check('10 packet' in pg.inner_text('#main'), 'order with quantity')
    pg.click('#banner [data-act=demo-off]'); pg.wait_for_timeout(200)
    check('Al-Madina' not in pg.inner_text('#main') and 'Rs 9,700' in pg.inner_text('#main'), 'demo never touches real data')

    # 2. phone with stand-in Claude: tools, cloud sync, photo scan
    pg = open_page(390, 780, mock=True)
    pg.wait_for_timeout(1500)
    pg.click('#nav [data-tab=khata]')
    check('Purana Grahak' in pg.inner_text('#main'), 'cloud records load')
    pg.click('#nav [data-tab=chat]')
    say(pg, 'imran ko saat sau pachas udhaar, cheeni khatam, bank jana hai')
    pg.wait_for_timeout(1500)
    chat = pg.inner_text('#msgs')
    check('Imran' in chat and 'Cheeni khatam' in chat and 'Bank jana' in chat, 'AI tools write to khata')
    docs = pg.evaluate("[...window.__docs.keys()]")
    check('products' in docs and 'orders' in docs and 'todos' in docs and 'parties' in docs, f'cloud writes {docs}')
    check('e-2026-01-05' not in pg.evaluate('window.__writes'), 'unchanged cloud days are not rewritten')
    check(pg.inner_text('#sync') == 'Mehfooz', 'sync status')
    pg.click('#msgs [data-act=undo]'); pg.wait_for_timeout(1500)
    pg.click('#nav [data-tab=khata]')
    check('Imran' not in pg.inner_text('#main'), 'undo of AI actions')
    pg.click('#nav [data-tab=chat]')
    say(pg, 'fail please'); pg.wait_for_timeout(300)
    check('built-in engine' in pg.inner_text('#msgs'), 'falls back when AI fails')
    pg.set_input_files('#photo', str(root / 'dist/bot.png')); pg.wait_for_timeout(500)
    pg.screenshot(path=str(shots / 'm-scan.png'))
    pg.click('[data-act=scan-save]'); pg.wait_for_timeout(300)
    pg.click('#nav [data-tab=khata]')
    check('Naveed' in pg.inner_text('#main'), 'scanned entry saved')

    # 3. desktop
    pg = open_page(1280, 800)
    pg.click('#gear'); pg.click('#sheet [data-act=demo]'); pg.wait_for_timeout(300)
    say(pg, 'kis kis ka udhaar hai')
    check(pg.is_visible('#msgs') and pg.is_visible('#main'), 'desktop shows view and assistant together')
    pg.screenshot(path=str(shots / 'd-home.png'))
    check(not overflow(pg), 'no sideways scroll on desktop')
    # 4. monthly PDF report: list of months, month-end card, download
    import datetime, pypdf
    today = datetime.date.today()
    prev_last = today.replace(day=1) - datetime.timedelta(days=1)
    prev_day = prev_last.replace(day=min(15, prev_last.day)).isoformat()
    prev_name = prev_last.strftime('%B %Y')
    pg = open_page(390, 780)
    pg.click('.quick [data-type=udhaar]')
    pg.fill('#e-amt', '1500'); pg.fill('#e-party', 'Rafiq'); pg.fill('#e-date', prev_day); pg.click('#f-entry button.btn'); pg.wait_for_timeout(300)
    pg.click('.quick [data-type=sale]'); pg.fill('#e-amt', '900'); pg.click('#f-entry button.btn'); pg.wait_for_timeout(300)
    home = pg.inner_text('#main')
    check(f'{prev_name} ki report tayyar hai' in home, 'last month report card appears: ' + home[:60])
    pg.click('[data-act=month-open]'); pg.wait_for_timeout(200)
    check(prev_name in pg.inner_text('#sheet') and 'Rs 1,500' in pg.inner_text('#sheet'), 'month sheet shows the numbers')
    pg.screenshot(path=str(shots / 'm-month-sheet.png'))
    with pg.expect_download() as dl:
        pg.click('[data-act=month-pdf]')
    saved = shots / 'report-test.pdf'
    dl.value.save_as(str(saved))
    check(dl.value.suggested_filename == f'karobar-report-{prev_last.strftime("%Y-%m")}.pdf', 'pdf file name: ' + dl.value.suggested_filename)
    raw = saved.read_bytes()
    check(raw.startswith(b'%PDF-1.4') and len(raw) > 2000, 'downloaded file is a pdf')
    rd = pypdf.PdfReader(str(saved))
    txt = ' '.join(pg_.extract_text() for pg_ in rd.pages)
    check('MAHANA REPORT' in txt and prev_name in txt and 'Rafiq' in txt and 'Rs 1,500' in txt, 'pdf text has the month, the party and the amount')
    pg.click('#sheet [data-act=close]'); pg.wait_for_timeout(200)
    check('ki report tayyar hai' not in pg.inner_text('#main'), 'card goes away once the report was opened')
    pg.reload(); pg.wait_for_timeout(400)
    check('ki report tayyar hai' not in pg.inner_text('#main'), 'and stays away after a reload')
    pg.click('#nav [data-tab=report]'); pg.wait_for_selector('#main [data-act=month-open]')
    rep = pg.inner_text('#main')
    check('Mahana reports (PDF)' in rep and prev_name in rep and today.strftime('%B %Y') in rep, 'report tab lists every month')
    pg.screenshot(path=str(shots / 'm-month-list.png'))
    check(not overflow(pg), 'no sideways scroll on the month list')
    pg.click('#main [data-act=month-open] >> nth=0'); pg.wait_for_timeout(200)
    check('abhi chal raha hai' in pg.inner_text('#sheet'), 'running month is marked as running')

    # the last days of a month show this month's card
    ctx2 = b.new_context(viewport={'width': 390, 'height': 780})
    ctx2.route('**/fonts.googleapis.com/**', lambda r: r.abort())
    ctx2.add_init_script("try{localStorage.setItem('karobar-guest','1')}catch(e){}")
    ctx2.clock.set_fixed_time(datetime.datetime(2026, 12, 30, 12, 0, 0))
    pg = ctx2.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(url); pg.wait_for_timeout(300)
    pg.click('.quick [data-type=sale]'); pg.fill('#e-amt', '5000'); pg.click('#f-entry button.btn'); pg.wait_for_timeout(300)
    check('December 2026 khatam hone wala hai' in pg.inner_text('#main'), 'month-end card on the 30th: ' + pg.inner_text('#main')[:80])
    pg.click('[data-act=month-x]'); pg.wait_for_timeout(200)
    check('khatam hone wala hai' not in pg.inner_text('#main'), 'later dismisses the card')
    pg.screenshot(path=str(shots / 'm-home-after.png'))

    b.close()

print('page errors:', errors or 'none')
print('checks failed:', len(fails))
sys.exit(1 if errors or fails else 0)
