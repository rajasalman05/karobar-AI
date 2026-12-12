"""The website build, as a shopkeeper meets it: login, cloud sync across two phones, server-side AI,
photo scan, offline, logout, the CSP Vercel will send, and installing as an app.

Supabase is replaced by a small fake that answers the same Auth, REST and Edge Function calls
(this sandbox cannot reach the real one). Run: python3 test/e2e_web.py
"""
import base64, datetime, io, json, pathlib, re, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright
from PIL import Image

root = pathlib.Path(__file__).resolve().parent.parent
dist = root / 'dist'
shots = root / 'test'
SB = 'https://vbtujlpltutoapvqdcsl.supabase.co'
fails, errors = [], []


def check(cond, what):
    if not cond:
        fails.append(what)
        print('FAIL', what)


# ---------- the site, served with the headers from vercel.json ----------
CFG = json.loads((root / 'vercel.json').read_text())
HEADERS = {h['source']: h['headers'] for h in CFG['headers']}
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json'}


class Site(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        path = urlparse(self.path).path
        name = 'index.html' if path == '/' else path.lstrip('/')
        f = dist / name
        if '..' in name or not f.is_file():
            self.send_response(404); self.end_headers(); return
        self.send_response(200)
        self.send_header('Content-Type', TYPES.get(f.suffix, 'application/octet-stream'))
        for h in HEADERS.get(path, []):
            self.send_header(h['key'], h['value'])
        data = f.read_bytes()
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


server = ThreadingHTTPServer(('127.0.0.1', 0), Site)
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = 'http://localhost:%d/' % server.server_address[1]


# ---------- a stand-in for Supabase ----------
def stamp(n):
    t = datetime.datetime(2026, 12, 12, 10, 0, 0, tzinfo=datetime.timezone.utc) + datetime.timedelta(seconds=n * 7)
    return t.strftime('%Y-%m-%dT%H:%M:%S.123456+00:00')


def when(s):
    return datetime.datetime.fromisoformat(s.replace('Z', '+00:00'))


class Backend:
    def __init__(self):
        self.users, self.docs, self.tokens, self.refresh = {}, {}, {}, {}
        self.n = 0
        self.confirm = True
        self.ai_mode = 'ok'
        self.ai_calls = []
        self.log = []
        self.expire_next_rest = False
        self.revoke_refresh = False
        self.offline = False

    def session(self, uid, email):
        self.n += 1
        at, rt = 'at-%d' % self.n, 'rt-%d' % self.n
        self.tokens[at] = uid
        self.refresh[rt] = uid
        return {'access_token': at, 'token_type': 'bearer', 'expires_in': 3600, 'expires_at': int(time.time()) + 3600, 'refresh_token': rt, 'user': {'id': uid, 'email': self.users_by_id[uid]}}

    @property
    def users_by_id(self):
        return {u['id']: e for e, u in self.users.items()}

    def uid(self, req):
        m = re.match(r'Bearer (\S+)', req.headers.get('authorization', ''))
        return self.tokens.get(m.group(1)) if m else None

    def count(self, prefix):
        return sum(1 for m, p in self.log if p.startswith(prefix))

    def handle(self, route):
        req = route.request
        if self.offline:
            return route.abort('internetdisconnected')
        u = urlparse(req.url)
        path, q = u.path, parse_qs(u.query)
        cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, prefer, x-client-info', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS'}
        if req.method == 'OPTIONS':
            return route.fulfill(status=204, headers=cors)
        self.log.append((req.method, path + ('?' + u.query if u.query else '')))

        def reply(status, obj=None):
            route.fulfill(status=status, headers=dict(cors, **{'content-type': 'application/json'}), body='' if obj is None else json.dumps(obj))

        body = json.loads(req.post_data) if req.post_data else {}
        uid = self.uid(req)

        if path == '/auth/v1/signup':
            email = body['email']
            if email in self.users:
                return reply(200, {'id': self.users[email]['id'], 'email': email})
            self.users[email] = {'id': 'uid-%d' % (len(self.users) + 1), 'password': body['password'], 'confirmed': not self.confirm}
            if self.confirm:
                return reply(200, {'id': self.users[email]['id'], 'email': email})
            return reply(200, self.session(self.users[email]['id'], email))
        if path == '/auth/v1/token' and q.get('grant_type') == ['password']:
            us = self.users.get(body['email'])
            if not us or us['password'] != body['password']:
                return reply(400, {'error_code': 'invalid_credentials', 'msg': 'Invalid login credentials'})
            if not us['confirmed']:
                return reply(400, {'error_code': 'email_not_confirmed', 'msg': 'Email not confirmed'})
            return reply(200, self.session(us['id'], body['email']))
        if path == '/auth/v1/token' and q.get('grant_type') == ['refresh_token']:
            if self.revoke_refresh or body['refresh_token'] not in self.refresh:
                return reply(400, {'error_code': 'refresh_token_not_found', 'msg': 'Invalid Refresh Token'})
            who = self.refresh.pop(body['refresh_token'])
            return reply(200, self.session(who, self.users_by_id[who]))
        if path == '/auth/v1/recover':
            return reply(200, {})
        if path == '/auth/v1/user':
            if not uid:
                return reply(401, {'code': 401, 'error_code': 'bad_jwt', 'msg': 'invalid JWT'})
            if req.method == 'PUT':
                return reply(200, {'id': uid, 'email': self.users_by_id[uid]})
            return reply(200, {'id': uid, 'email': self.users_by_id[uid]})
        if path == '/auth/v1/logout':
            return reply(204)

        if path == '/rest/v1/kdocs':
            if self.expire_next_rest:
                self.expire_next_rest = False
                return reply(401, {'code': 'PGRST303', 'message': 'JWT expired'})
            if not uid:
                return reply(401, {'code': 'PGRST301', 'message': 'JWT invalid'})
            if req.method == 'GET':
                rows = [dict(key=k[1], body=v['body'], updated_at=v['at']) for k, v in self.docs.items() if k[0] == uid]
                if 'updated_at' in q:
                    rows = [r for r in rows if when(r['updated_at']) > when(q['updated_at'][0][3:])]
                rows.sort(key=lambda r: (r['updated_at'], r['key']))
                off, lim = int(q.get('offset', ['0'])[0]), int(q.get('limit', ['1000'])[0])
                return reply(200, rows[off:off + lim])
            if body.get('user_id') != uid:
                return reply(403, {'code': '42501', 'message': 'row-level security'})
            if not re.match(r'^(e-\d{4}-\d{2}-\d{2}|products|orders|todos|parties|settings)$', body['key']):
                return reply(400, {'code': '23514', 'message': 'check constraint'})
            self.n += 1
            self.docs[(uid, body['key'])] = {'body': body['body'], 'at': stamp(self.n)}
            return reply(201)

        if path == '/functions/v1/ai':
            if not uid:
                return reply(401, {'code': 401, 'message': 'Invalid JWT'})
            if self.ai_mode == 'unconfigured':
                return reply(503, {'error': {'code': 'not_configured', 'message': 'not set up'}})
            if 'messages' not in body:
                self.probes = getattr(self, 'probes', 0) + 1
                return reply(400, {'error': {'code': 'bad_request', 'message': 'messages'}})
            self.ai_calls.append(body)
            if self.ai_mode == 'limit':
                return reply(429, {'error': {'code': 'daily_limit', 'message': 'limit'}})
            if self.ai_mode == 'unconfigured':
                return reply(503, {'error': {'code': 'not_configured', 'message': 'not set up'}})
            last = body['messages'][-1]
            blocks = last['content'] if isinstance(last['content'], list) else [{'type': 'text', 'text': last['content']}]
            kinds = {b['type'] for b in blocks}
            if 'image' in kinds:
                return reply(200, {'content': [{'type': 'text', 'text': '```json\n[{"type":"udhaar","party":"Naveed","amount":420,"sure":true},{"type":"wasooli","party":"","amount":100,"sure":false}]\n```'}], 'stop_reason': 'end_turn'})
            if 'tool_result' in kinds:
                return reply(200, {'content': [{'type': 'text', 'text': 'Imran ka udhaar likh diya.'}], 'stop_reason': 'end_turn'})
            if 'Imran' in blocks[0]['text'] and body.get('tools'):
                return reply(200, {'content': [{'type': 'tool_use', 'id': 'toolu_01', 'name': 'record_entries', 'input': {'entries': [{'type': 'udhaar', 'amount': 750, 'party': 'Imran'}]}}], 'stop_reason': 'tool_use'})
            return reply(200, {'content': [{'type': 'text', 'text': 'Ji, theek hai.'}], 'stop_reason': 'end_turn'})
        return reply(404, {'message': 'unknown ' + path})


be = Backend()
INIT = """
window.__csp = [];
document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])

    def phone(w=390, h=780, sw='block', backend=True):
        ctx = browser.new_context(viewport={'width': w, 'height': h}, service_workers=sw)
        ctx.set_default_timeout(8000)
        ctx.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        if backend:
            ctx.route(SB + '/**', be.handle)
        ctx.add_init_script(INIT)
        return ctx

    def open_page(ctx, url=BASE):
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(url)
        pg.wait_for_timeout(350)
        return pg

    def login(pg, email, pw):
        pg.fill('#a-email', email); pg.fill('#a-pass', pw); pg.click('#a-go')
        pg.wait_for_timeout(700)

    def say(pg, text, wait=500):
        pg.fill('#say', text); pg.press('#say', 'Enter'); pg.wait_for_timeout(wait)

    def sync_now(pg, wait=700):
        pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        pg.wait_for_timeout(wait)

    def overflow(pg):
        return pg.evaluate("[...document.querySelectorAll('main, #msgs, #sheet, #auth, body')].some(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1)")

    def day_entries(uid):
        out = []
        for (u, k), v in be.docs.items():
            if u == uid and k.startswith('e-'):
                out += [(x['party'], x['amount']) for x in v['body']['items'] if not x.get('del')]
        return sorted(out)

    # 1. first visit: login screen, nothing else reachable
    ctx = phone()
    A = open_page(ctx)
    check(A.is_visible('#auth') and A.inner_text('h1') == 'Karobar AI mein login', 'login screen on first visit')
    check(A.evaluate("document.querySelector('#app').inert"), 'app behind the login is not reachable')
    A.screenshot(path=str(shots / 'w-login.png'))
    check(not overflow(A), 'login screen fits the phone')
    check(A.evaluate('window.__csp.length') == 0, 'no CSP violations on load: %s' % A.evaluate('window.__csp'))
    A.evaluate("fetch('https://example.com/x').catch(() => 0)"); A.wait_for_timeout(300)
    check(any('connect-src' in v for v in A.evaluate('window.__csp')), 'CSP really blocks other hosts')

    # 2. sign up (email confirmation on), wrong inputs, confirm, login
    A.click('[data-act=auth-mode]')
    check(A.inner_text('h1') == 'Naya account banayein', 'sign-up mode')
    A.fill('#a-email', 'nope'); A.fill('#a-pass', 'password1'); A.click('#a-go')
    check('Sahi email' in A.inner_text('#a-note'), 'bad email is caught')
    A.fill('#a-email', 'ali@shop.pk'); A.fill('#a-pass', 'short'); A.click('#a-go')
    check('8 huroof' in A.inner_text('#a-note'), 'short password is caught')
    A.fill('#a-pass', 'password1'); A.click('#a-go'); A.wait_for_timeout(500)
    check('link bheja' in A.inner_text('#a-note') and A.inner_text('h1') == 'Karobar AI mein login', 'asks to confirm email, back to login')
    check(any('redirect_to=http%3A%2F%2Flocalhost' in p for m, p in be.log if p.startswith('/auth/v1/signup')), 'signup sends the return address')
    check(A.input_value('#a-email') == 'ali@shop.pk', 'email is kept')
    login(A, 'ali@shop.pk', 'password1')
    check('pehle email' in A.inner_text('#a-note').lower() or 'Pehle email' in A.inner_text('#a-note'), 'unconfirmed account is told to confirm')
    login(A, 'ali@shop.pk', 'wrongpass1')
    check('galat' in A.inner_text('#a-note'), 'wrong password message')
    be.users['ali@shop.pk']['confirmed'] = True
    login(A, 'ali@shop.pk', 'password1')
    check(not A.is_visible('#auth') and not A.evaluate("document.querySelector('#app').inert"), 'login opens the app')
    A.wait_for_timeout(500)
    check(A.inner_text('#sync') == 'Mehfooz', 'status shows safe in cloud: %s' % A.inner_text('#sync'))
    uidA = be.users['ali@shop.pk']['id']

    # 3. server-side AI: tools run in the page, then the answer
    A.click('#nav [data-tab=chat]')
    say(A, 'Imran ko 750 udhaar diya', 900)
    chat = A.inner_text('#msgs')
    check('Imran' in chat and 'Imran ka udhaar likh diya' in chat, 'AI answer and saved line: %s' % chat[-160:])
    check(len(be.ai_calls) == 2 and be.ai_calls[1]['messages'][-1]['content'][0]['type'] == 'tool_result', 'tool result goes back to the server')
    check(all(t['name'] in ('record_entries', 'update_stock', 'add_orders_and_tasks', 'lookup') and 'input_schema' in t for t in be.ai_calls[0]['tools']), 'only the allowed tools are offered')
    check(be.ai_calls[0]['tier'] == 'quick', 'chat uses the quick model tier')
    A.wait_for_timeout(1500)
    check(day_entries(uidA) == [('Imran', 750)], 'entry reached the cloud: %s' % day_entries(uidA))
    check(all(u == uidA for (u, k) in be.docs), 'nothing written for another user')

    # 4. second phone: same account sees the data; both write the same day
    ctxB = phone()
    B = open_page(ctxB)
    login(B, 'ali@shop.pk', 'password1'); B.wait_for_timeout(600)
    B.click('#nav [data-tab=khata]')
    check('Imran' in B.inner_text('#main'), 'second phone loads the cloud data')
    a2 = A.evaluate("0")
    A.click('#nav [data-tab=home]')
    A.click('.quick [data-type=udhaar]'); A.fill('#e-amt', '1000'); A.fill('#e-party', 'Zaid'); A.click('#f-entry button.btn'); A.wait_for_timeout(1600)
    B.click('#nav [data-tab=home]')
    B.click('.quick [data-type=udhaar]'); B.fill('#e-amt', '300'); B.fill('#e-party', 'Bilal'); B.click('#f-entry button.btn'); B.wait_for_timeout(1600)
    print('   after the clash the cloud day holds:', day_entries(uidA))
    sync_now(A, 1500)
    sync_now(B, 1500)
    both = day_entries(uidA)
    check(('Zaid', 1000) in both and ('Bilal', 300) in both and ('Imran', 750) in both, 'overwritten entry is restored by the other phone: %s' % both)
    for name, pg in (('A', A), ('B', B)):
        pg.click('#nav [data-tab=khata]')
        t = pg.inner_text('#main')
        check('Imran' in t and 'Bilal' in t, 'phone %s shows every udhaar' % name)
    ctxB.close()

    # 5. AI problems fall back to the built-in engine
    A.click('#nav [data-tab=chat]')
    be.ai_mode = 'limit'
    say(A, 'Kamran ko 200 udhaar', 800)
    check('AI ki limit aa gayi' in A.inner_text('#msgs'), 'daily limit message')
    A.click('#nav [data-tab=khata]')
    check('Kamran' in A.inner_text('#main'), 'built-in engine still saved the entry')
    A.click('#nav [data-tab=chat]')
    be.ai_mode = 'unconfigured'
    say(A, 'Faisal ko 100 udhaar', 800)
    check('built-in engine se kaam kiya' in A.inner_text('#msgs'), 'unconfigured server falls back')
    check('Built-in Roman Urdu engine' in A.inner_text('#mode'), 'mode line shows the built-in engine')
    be.ai_mode = 'ok'

    # 5b. the app says so up front when the server has no AI key, and spends no AI calls then
    be.ai_mode = 'unconfigured'
    calls_before = len(be.ai_calls)
    ctxU = phone()
    U = open_page(ctxU)
    login(U, 'ali@shop.pk', 'password1'); U.wait_for_timeout(500)
    check('AI abhi available nahi' in U.inner_text('#mode'), 'status says the AI is not available: %s' % U.inner_text('#mode'))
    U.click('#nav [data-tab=chat]'); say(U, 'Tahir ko 90 udhaar', 500)
    check('Tahir' in U.inner_text('#msgs') and len(be.ai_calls) == calls_before, 'built-in engine answers without calling the AI')
    check('Tahir ko 90 udhaar' in U.inner_text('#msgs'), 'chat shows the message')
    be.ai_mode = 'ok'
    U.reload(); U.wait_for_timeout(600)
    U.click('#nav [data-tab=chat]'); U.wait_for_timeout(200)
    check('Tahir ko 90 udhaar' in U.inner_text('#msgs'), 'logged-in chat history survives reload')
    check('AI on' in U.inner_text('#mode') or 'AI abhi' not in U.inner_text('#mode'), 'AI is on again once the server has a key')
    ctxU.close()

    # 6. photo scan through the server, big photo shrunk first
    A2 = open_page(ctx)
    A2.wait_for_timeout(500)
    big = io.BytesIO()
    Image.effect_noise((3000, 2200), 60).convert('RGB').save(big, 'JPEG', quality=92)
    (shots / 'big-photo.jpg').write_bytes(big.getvalue())
    A2.set_input_files('#photo', str(shots / 'big-photo.jpg')); A2.wait_for_timeout(1500)
    check(A2.input_value('#sn0') == 'Naveed' and A2.input_value('#sa0') == '420', 'scan result shown')
    sent = be.ai_calls[-1]['messages'][-1]['content']
    img = [b for b in sent if b['type'] == 'image'][0]['source']
    pic = Image.open(io.BytesIO(base64.b64decode(img['data'])))
    check(img['media_type'] == 'image/jpeg' and max(pic.size) <= 1280, 'photo is shrunk to 1280px: %s' % (pic.size,))
    check(big.getbuffer().nbytes > 1_000_000 and len(img['data']) < 2_800_000, 'photo fits the server limit')
    check('tools' not in be.ai_calls[-1], 'scan sends no tools')
    A2.screenshot(path=str(shots / 'w-scan.png'))
    A2.click('[data-act=scan-save]'); A2.wait_for_timeout(1500)
    check(('Naveed', 420) in day_entries(uidA), 'scanned entry synced')
    A2.close()

    # 7. offline: work continues, syncs when back
    before = len(be.docs)
    be.offline = True
    A.click('#nav [data-tab=home]')
    A.click('.quick [data-type=sale]'); A.fill('#e-amt', '4321'); A.click('#f-entry button.btn'); A.wait_for_timeout(2500)
    check(A.inner_text('#sync') == 'Internet ka intezar', 'offline status: %s' % A.inner_text('#sync'))
    check('Rs 4,321' in A.inner_text('#main') or '4,321' in A.inner_text('#main'), 'offline entry visible')
    be.offline = False
    A.evaluate("window.dispatchEvent(new Event('online'))"); A.wait_for_timeout(2500)
    check(A.inner_text('#sync') == 'Mehfooz', 'back online: %s' % A.inner_text('#sync'))
    check(any(x == ('', 4321) or x[1] == 4321 for x in day_entries(uidA)), 'offline sale reached the cloud')

    # 8. an expired access token is renewed quietly
    refreshes = be.count('/auth/v1/token?grant_type=refresh_token')
    be.expire_next_rest = True
    A.click('.quick [data-type=sale]'); A.fill('#e-amt', '77'); A.click('#f-entry button.btn'); A.wait_for_timeout(2500)
    check(be.count('/auth/v1/token?grant_type=refresh_token') == refreshes + 1, 'expired token was refreshed once')
    check(any(x[1] == 77 for x in day_entries(uidA)), 'entry saved after the refresh')
    check(not A.is_visible('#auth'), 'no login prompt for a normal expiry')

    # 9. reload keeps you in, data shows at once
    A.reload(); A.wait_for_timeout(250)
    check(not A.is_visible('#auth'), 'reload stays logged in')
    A.click('#nav [data-tab=khata]')
    check('Imran' in A.inner_text('#main'), 'data shows right after reload')

    # 10. settings, logout (with unsynced warning), other account sees nothing of ours
    A.click('#gear')
    check('ali@shop.pk' in A.inner_text('#sheet'), 'settings show the account email')
    A.screenshot(path=str(shots / 'w-settings.png'))
    check(not overflow(A), 'settings fit the phone')
    A.click('[data-act=logout]')
    check('Dobara login karne par cloud se wapas aa jayega' in A.inner_text('#sheet'), 'logout explains what happens')
    A.click('[data-act=logout-yes]'); A.wait_for_timeout(500)
    check(A.is_visible('#auth'), 'logout shows the login screen')
    left = A.evaluate("[localStorage.getItem('karobar-ai-v1'), localStorage.getItem('karobar-session-v1')]")
    check(left == [None, None], 'logout clears this phone: %s' % left)
    A.click('[data-act=auth-mode]')
    A.fill('#a-email', 'sara@shop.pk'); A.fill('#a-pass', 'password2'); A.click('#a-go'); A.wait_for_timeout(400)
    be.users['sara@shop.pk']['confirmed'] = True
    login(A, 'sara@shop.pk', 'password2'); A.wait_for_timeout(600)
    A.click('#nav [data-tab=khata]')
    check('Imran' not in A.inner_text('#main') and 'Zaid' not in A.inner_text('#main'), 'a second shop never sees the first shop')
    check(A.inner_text('#sync') == 'Mehfooz', 'new shop is in sync')
    check(all(u == be.users['sara@shop.pk']['id'] or u == uidA for (u, k) in be.docs), 'documents belong to their owners')

    # 11. login revoked elsewhere: data stays, login screen returns
    A.click('#nav [data-tab=home]')
    A.click('.quick [data-type=sale]'); A.fill('#e-amt', '555'); A.click('#f-entry button.btn'); A.wait_for_timeout(1500)
    be.revoke_refresh = True
    A.evaluate("(() => { const s = JSON.parse(localStorage.getItem('karobar-session-v1')); s.expires_at = 1; localStorage.setItem('karobar-session-v1', JSON.stringify(s)); })()")
    A.reload(); A.wait_for_timeout(300)
    A.click('#nav [data-tab=home]') if not A.is_visible('#auth') else None
    A.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); A.wait_for_timeout(1200)
    check(A.is_visible('#auth') and 'login khatam' in A.inner_text('#a-note'), 'revoked login returns to the login screen')
    check('karobar-ai-v1' in A.evaluate("Object.keys(localStorage).join(',')"), 'this phone keeps its data after a revoked login')
    be.revoke_refresh = False

    # 12. no-login mode
    ai_hits_before = be.count('/functions/v1/ai')
    G = open_page(phone())
    G.click('[data-act=auth-guest]'); G.wait_for_timeout(300)
    check(not G.is_visible('#auth') and G.inner_text('#sync') == 'Sirf is device mein', 'guest mode works locally')
    G.click('#nav [data-tab=chat]'); say(G, 'Ali ko 500 udhaar', 400)
    check('Ali' in G.inner_text('#msgs') and 'Built-in' in G.inner_text('#mode'), 'guest uses the built-in engine')
    check(be.count('/functions/v1/ai') == ai_hits_before, 'guest made no request to the AI function at all (not even the availability probe)')
    G.click('#nav [data-tab=report]'); G.wait_for_timeout(200)
    G.click('#main [data-act=month-open] >> nth=0'); G.wait_for_timeout(200)
    with G.expect_download() as dl:
        G.click('[data-act=month-pdf]')
    check(dl.value.suggested_filename.startswith('karobar-report-') and dl.value.suggested_filename.endswith('.pdf'), 'monthly pdf downloads under the CSP')
    check(G.evaluate('window.__csp.length') == 0, 'no CSP violations while making the pdf: %s' % G.evaluate('window.__csp'))
    G.click('#sheet [data-act=close]')
    G.click('#gear'); check('Login ya account banayein' in G.inner_text('#sheet'), 'guest can find the login from settings')
    G.click('[data-act=auth-open]'); check(G.is_visible('#auth'), 'login opens from settings')

    # 13. links from emails
    ctxR = phone()
    be.tokens['at-link'] = uidA; be.refresh['rt-link'] = uidA
    R = open_page(ctxR, BASE + '#access_token=at-link&refresh_token=rt-link&type=recovery&expires_in=3600')
    R.wait_for_timeout(900)
    check(R.is_visible('#f-pass'), 'reset link opens the new-password form')
    check(R.evaluate('location.hash') == '', 'token is removed from the address bar')
    R.fill('#p-new', 'short'); R.press('#p-new', 'Enter'); R.wait_for_timeout(200)
    check('8 huroof' in R.inner_text('#toast'), 'short new password refused')
    R.fill('#p-new', 'brandnew99'); R.press('#p-new', 'Enter'); R.wait_for_timeout(500)
    check(be.count('/auth/v1/user') >= 2 and any(m == 'PUT' for m, p in be.log if p == '/auth/v1/user'), 'new password is sent to the server')
    check('Password badal gaya' in R.inner_text('#toast'), 'password changed message')
    ctxR.close()
    E_ = open_page(phone(), BASE + '#error=access_denied&error_code=otp_expired&error_description=expired')
    check('Link purana' in E_.inner_text('#toast') and E_.is_visible('#auth'), 'expired email link explained')

    # 14. desktop layout of the login and the app
    D = open_page(phone(1280, 800))
    D.screenshot(path=str(shots / 'w-login-desktop.png'))
    check(not overflow(D), 'login fits a desktop')

    # 15. installable app: manifest, icons, offline start
    ctxP = phone(sw='allow', backend=False)
    P = open_page(ctxP)
    P.click('[data-act=auth-guest]'); P.wait_for_timeout(300)
    P.evaluate("navigator.serviceWorker.ready.then(() => 1)"); P.wait_for_timeout(1200)
    check(P.evaluate("navigator.serviceWorker.controller !== null") or P.evaluate("navigator.serviceWorker.getRegistration().then(r => !!(r && r.active))"), 'service worker is active')
    man = P.evaluate("fetch(document.querySelector('link[rel=manifest]').href).then(r => r.json())")
    check(man['display'] == 'standalone' and man['start_url'].startswith('/') and man['scope'] == '/', 'manifest basics')
    sizes = {(i['sizes'], i['purpose']) for i in man['icons']}
    check({('192x192', 'any'), ('512x512', 'any'), ('512x512', 'maskable')} <= sizes, 'manifest has the icon sizes Chrome needs')
    for i in man['icons']:
        r = P.evaluate("fetch('%s').then(r => r.status)" % i['src'])
        check(r == 200, 'icon %s is served' % i['src'])
    check(P.evaluate("document.querySelector('link[rel=apple-touch-icon]') !== null && document.querySelector('meta[name=theme-color]') !== null"), 'iPhone and theme tags present')
    P.click('#nav [data-tab=chat]'); say(P, 'cheeni khatam ho gayi', 400)
    P.evaluate("window.__installCalls = 0; const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__installCalls++; }; e.userChoice = Promise.resolve({outcome: 'accepted'}); window.dispatchEvent(e);")
    P.click('#nav [data-tab=home]'); P.wait_for_timeout(300)
    check('Phone par app rakhein' in P.inner_text('#main'), 'install card appears when the browser offers install')
    P.screenshot(path=str(shots / 'w-install.png'))
    P.click('[data-act=install]'); P.wait_for_timeout(200)
    check(P.evaluate('window.__installCalls') == 1, 'install button opens the browser prompt')
    ctxP.set_offline(True)
    P.reload(); P.wait_for_timeout(600)
    check(P.is_visible('#nav') and not P.is_visible('#auth'), 'app opens with no internet')
    P.click('#nav [data-tab=maal]'); P.wait_for_timeout(200)
    check('Cheeni' in P.inner_text('#main') or 'cheeni' in P.inner_text('#main').lower(), 'offline app still has its data')
    check(P.evaluate('window.__csp.length') == 0, 'no CSP violations while offline: %s' % P.evaluate('window.__csp'))
    ctxP.set_offline(False)

    browser.close()

# the page the CSP protects must be the page the hashes were made for
html = (dist / 'index.html').read_text()
import hashlib
csp = [h['value'] for h in HEADERS['/'] if h['key'] == 'Content-Security-Policy'][0]
for s in re.findall(r'<script>(.*?)</script>', html, re.S):
    h = 'sha256-' + base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()
    check(h in csp, 'CSP hash matches an inline script')

print('page errors:', errors or 'none')
print('checks failed:', len(fails))
sys.exit(1 if errors or fails else 0)
