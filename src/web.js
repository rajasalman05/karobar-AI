/* Web backend: login, cloud sync and the AI helper, all through Supabase.
   Used only when the page runs on its own website. Inside Claude the page uses Claude's own storage and AI instead.
   No libraries: plain fetch against the Supabase Auth, REST and Edge Function endpoints.
   The key below is the public (publishable) key, made to be seen. Row level security keeps every shop's data private,
   and the Claude API key never leaves the server. */
const WEB = (() => {
  'use strict';
  const CFG = { url: 'https://vbtujlpltutoapvqdcsl.supabase.co', key: 'sb_publishable_hjGcH3FSt8A_RKkSjdGSUA_RZaOXLl6' };
  const SK = 'karobar-session-v1';
  const coded = (code, extra) => Object.assign(new Error(code), { code }, extra);
  const enabled = () => !!(CFG.url && CFG.key);

  /* ---------- session ---------- */
  let session = null;
  try {
    session = JSON.parse(localStorage.getItem(SK) || 'null');
    if (!session || !session.refresh_token || !session.user || !session.user.id) session = null;
  } catch (e) { session = null; }
  const subs = [];
  const onEvent = f => { subs.push(f); };
  const emit = ev => subs.forEach(f => { try { f(ev); } catch (e) { /* a listener must not break the others */ } });
  function setSession(s) {
    session = s;
    try { if (s) localStorage.setItem(SK, JSON.stringify(s)); else localStorage.removeItem(SK); } catch (e) { /* storage blocked */ }
  }
  const user = () => (session ? session.user : null);
  function fromAuth(d) {
    if (!d || !d.access_token || !d.refresh_token || !d.user || !d.user.id) return null;
    return { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: { id: d.user.id, email: d.user.email || '' } };
  }

  async function http(path, { method = 'GET', body, token, headers, signal } = {}) {
    let res;
    try {
      res = await fetch(CFG.url + path, {
        method, signal,
        headers: Object.assign({ apikey: CFG.key, 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, headers),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) { throw coded(signal && signal.aborted ? 'cancelled' : 'offline'); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      const d = data && typeof data === 'object' ? data : {};
      throw coded(String(d.error_code || d.code || d.error || 'http_' + res.status), { status: res.status, detail: d.msg || d.message || d.error_description || '' });
    }
    return data;
  }

  let refreshing = null;
  function refresh() {
    if (!session) return Promise.resolve(null);
    if (refreshing) return refreshing;
    const rt = session.refresh_token;
    refreshing = (async () => {
      try {
        const s = fromAuth(await http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: rt } }));
        if (!s) throw coded('bad_session', { status: 400 });
        setSession(s);
        return s;
      } catch (e) {
        /* a refused refresh token means the login is really over; a network error does not */
        if (e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) { setSession(null); emit({ type: 'signedout' }); }
        throw e;
      } finally { refreshing = null; }
    })();
    return refreshing;
  }
  async function token() {
    if (!session) return null;
    if (session.expires_at - Date.now() / 1000 < 60) await refresh();
    return session ? session.access_token : null;
  }

  /* ---------- login ---------- */
  const back = () => encodeURIComponent(location.origin + location.pathname);
  async function signUp(email, password) {
    const s = fromAuth(await http('/auth/v1/signup?redirect_to=' + back(), { method: 'POST', body: { email, password } }));
    if (s) { setSession(s); return { session: true }; }
    return { session: false };
  }
  async function signIn(email, password) {
    const s = fromAuth(await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
    if (!s) throw coded('bad_session');
    setSession(s);
    return s;
  }
  const recover = email => http('/auth/v1/recover?redirect_to=' + back(), { method: 'POST', body: { email } });
  async function setPassword(password) { await rest('/auth/v1/user', { method: 'PUT', body: { password } }); }
  async function signOut() {
    const t = session && session.access_token;
    setSession(null);
    if (t) { try { await http('/auth/v1/logout?scope=local', { method: 'POST', token: t }); } catch (e) { /* already signed out locally */ } }
  }
  /* the links in confirmation and reset emails come back as #access_token=... */
  function takeHash() {
    const h = location.hash.replace(/^#/, '');
    if (!h || !/(^|&)(access_token|error)=/.test(h)) return null;
    const p = new URLSearchParams(h);
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    if (p.get('error')) return { error: p.get('error_code') || p.get('error') };
    const at = p.get('access_token'), rt = p.get('refresh_token');
    if (!at || !rt) return null;
    return { access_token: at, refresh_token: rt, type: p.get('type') || '', expires_at: Number(p.get('expires_at')) || Math.floor(Date.now() / 1000) + (Number(p.get('expires_in')) || 3600) };
  }
  async function adopt(h) {
    const u = await http('/auth/v1/user', { token: h.access_token });
    if (!u || !u.id) throw coded('bad_session');
    setSession({ access_token: h.access_token, refresh_token: h.refresh_token, expires_at: h.expires_at, user: { id: u.id, email: u.email || '' } });
    return h.type;
  }

  /* ---------- data ---------- */
  async function rest(path, opts = {}) {
    for (let i = 0; ; i++) {
      const t = await token();
      if (!t) throw coded('not_signed_in', { status: 401 });
      try { return await http(path, Object.assign({}, opts, { token: t })); }
      catch (e) { if (e.status === 401 && i === 0) { await refresh(); continue; } throw e; }
    }
  }
  /* same error words the app already understands from Claude's storage */
  function dbError(e) {
    if (e.status === 413) return coded('quota_exceeded');
    if (e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) return coded('invalid_argument');
    return coded('unavailable');
  }
  /* rows changed after `since` (a timestamp the server gave us); no `since` means everything */
  async function pull(since) {
    const out = [];
    try {
      for (let off = 0; ; off += 500) {
        const q = '/rest/v1/kdocs?select=key,body,updated_at&order=updated_at.asc,key.asc&limit=500&offset=' + off + (since ? '&updated_at=gt.' + encodeURIComponent(since) : '');
        const rows = await rest(q);
        if (!Array.isArray(rows)) throw coded('bad_rows');
        out.push(...rows);
        if (rows.length < 500) break;
      }
    } catch (e) { throw dbError(e); }
    let latest = '';
    for (const r of out) if (r.updated_at > latest) latest = r.updated_at;
    return { rows: out, latest };
  }
  async function put(key, body) {
    try {
      await rest('/rest/v1/kdocs?on_conflict=user_id,key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: { user_id: session.user.id, key, body } });
    } catch (e) { throw dbError(e); }
  }

  /* ---------- AI: the same shape as Claude's `sample`, answered by the server ---------- */
  const IMG_MAX = 1280;
  function blobToBase64(blob) {
    return new Promise((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(',')[1] || '');
      r.onerror = () => no(coded('image_rejected'));
      r.readAsDataURL(blob);
    });
  }
  async function loadBitmap(file) {
    if (window.createImageBitmap) { try { return await createImageBitmap(file); } catch (e) { /* try the slower way */ } }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
      return img;
    } finally { URL.revokeObjectURL(url); }
  }
  /* photos from a phone camera are huge; a 1280px JPEG is plenty to read a register page */
  async function imageBlock(file) {
    try {
      const bmp = await loadBitmap(file);
      const w = bmp.naturalWidth || bmp.width, h = bmp.naturalHeight || bmp.height;
      const k = Math.min(1, IMG_MAX / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
      if (!blob) throw coded('image_rejected');
      return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobToBase64(blob) } };
    } catch (e) { throw e && e.code ? e : coded('image_rejected'); }
  }

  async function callAI(payload, signal) {
    for (let i = 0; i < 2; i++) {
      let t = null;
      try { t = await token(); } catch (e) { throw coded(e.code === 'offline' ? 'upstream_error' : 'not_granted'); }
      if (!t) throw coded('not_granted');
      let res;
      try {
        res = await fetch(CFG.url + '/functions/v1/ai', { method: 'POST', signal, headers: { apikey: CFG.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      } catch (e) { throw coded(signal && signal.aborted ? 'cancelled' : 'upstream_error'); }
      if (res.status === 401 && i === 0) { try { await refresh(); } catch (e) { throw coded('not_granted'); } continue; }
      let d = null;
      try { d = await res.json(); } catch (e) { d = null; }
      if (res.ok && d && Array.isArray(d.content)) return d;
      const why = d && d.error && d.error.code;
      if (res.status === 401) throw coded('not_granted');
      if (res.status === 429 || why === 'daily_limit' || why === 'rate_limited') throw coded('rate_limited');
      if (res.status === 503 || why === 'not_configured') throw coded('sampling_disabled');
      throw coded('upstream_error');
    }
    throw coded('upstream_error');
  }

  /* Is the AI set up on the server? An empty request is refused before it costs anything, but a missing key answers 503 first. */
  async function aiReady() {
    try {
      const t = await token();
      if (!t) return false;
      const res = await fetch(CFG.url + '/functions/v1/ai', { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: '{}' });
      return res.status !== 503;
    } catch (e) { return true; /* offline: the real call will say */ }
  }

  const MAX_ROUNDS = 5;
  async function sample(input, opts = {}) {
    const signal = opts.signal;
    let messages = typeof input === 'string' ? [{ role: 'user', content: input }] : input.map(m => ({ role: m.role, content: m.content }));
    const tools = (opts.tools || []).slice(0, 8);
    const defs = tools.map(t => ({ name: t.name, description: t.description || t.name, input_schema: t.inputSchema || { type: 'object', properties: {} } }));
    if (opts.images && opts.images.length) {
      const blocks = [];
      for (const f of opts.images.slice(0, 2)) blocks.push(await imageBlock(f));
      const last = messages[messages.length - 1];
      messages = messages.slice(0, -1).concat([{ role: 'user', content: [{ type: 'text', text: String(last.content) }].concat(blocks) }]);
    }
    const base = { tier: opts.modelTier === 'default' ? 'default' : 'quick' };
    if (opts.maxTokens) base.max_tokens = opts.maxTokens;
    let text = '';
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const d = await callAI(Object.assign({ messages }, base, defs.length ? { tools: defs } : {}), signal);
      const content = d.content.filter(b => b.type !== 'text' || b.text);
      const say = content.filter(b => b.type === 'text').map(b => b.text).join('');
      if (say) { text = say; if (opts.onText) opts.onText({ text }); }
      const uses = content.filter(b => b.type === 'tool_use');
      if (!uses.length || !tools.length) return { text, stopReason: d.stop_reason };
      const results = [];
      for (const u of uses) {
        const tool = tools.find(x => x.name === u.name);
        let out, bad = false;
        try { out = tool ? await tool.execute(u.input || {}) : 'Ye tool maujood nahi.'; bad = !tool; }
        catch (e) { out = 'NAHI HUA: ' + ((e && e.message) || 'kuch gadbad'); bad = true; }
        const body = typeof out === 'string' ? out : JSON.stringify(out == null ? 'OK' : out);
        const r = { type: 'tool_result', tool_use_id: u.id, content: body.slice(0, 25000) || 'OK' };
        if (bad) r.is_error = true;
        results.push(r);
      }
      messages = messages.concat([{ role: 'assistant', content }, { role: 'user', content: results }]);
    }
    return { text: text || 'Theek hai.', stopReason: 'max_rounds' };
  }
  function parseJson(t) {
    const s = String(t || '').replace(/```(?:json)?/gi, '');
    const a = s.search(/[[{]/);
    if (a < 0) throw coded('upstream_error');
    const end = s.lastIndexOf(s[a] === '[' ? ']' : '}');
    try { return JSON.parse(s.slice(a, end + 1)); } catch (e) { throw coded('upstream_error'); }
  }
  sample.json = async (input, opts = {}) => parseJson((await sample(input, Object.assign({}, opts, { tools: undefined }))).text);
  sample.limits = async () => ({ tools: { maxCount: 8 }, images: { maxCount: 2 } });

  return { enabled, user, onEvent, signUp, signIn, signOut, recover, setPassword, takeHash, adopt, pull, put, sample, aiReady };
})();
