(() => {
  'use strict';
  const E = KE;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = E.money;
  const nice = d => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };

  const P = {
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    book: '<path d="M5 4h13a1 1 0 011 1v15H7a2 2 0 01-2-2z"/><path d="M5 18a2 2 0 012-2h12"/><path d="M9 8h6M9 12h4"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>',
    box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
    chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
    cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    send: '<path d="M4 12l16-8-6 16-3-7z"/>',
    bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="3"/>',
    wallet: '<path d="M4 7h14a2 2 0 012 2v9H4z"/><path d="M4 7l11-3v3M16 13h1"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    ok: '<path d="M5 12l5 5 9-10"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  };
  const icon = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;

  /* ---------- data, cache and cloud ---------- */
  const LS = 'karobar-ai-v1';
  const dirty = new Set();
  const cloud = { col: null, ready: false, busy: false, status: 'loading', uid: '' };
  let cachedUid = '', saveTimer = 0, flushTimer = 0, demo = null;

  const real = new E.Store(E.emptyState(), (c, r) => { dirty.add(E.docKey(c, r)); persist(); refresh(); });
  const S = () => demo || real;

  let saveFailed = false, damaged = false;
  function loadLocal() {
    let raw = null;
    try { raw = localStorage.getItem(LS); } catch (e) { return; /* no browser storage here */ }
    if (!raw) return;
    try {
      const o = JSON.parse(raw);
      if (!o || !o.state || !E.COLLS.every(c => Array.isArray(o.state[c] || []))) throw new Error('bad');
      cachedUid = o.uid || '';
      real.s = Object.assign(E.emptyState(), o.state);
    } catch (e) {
      /* keep the unreadable copy so the next save cannot destroy it */
      try { localStorage.setItem(LS + '-damaged-' + Date.now(), raw); damaged = true; } catch (x) { /* full */ }
    }
  }
  function saveLocal() {
    const uid = cloud.uid || cachedUid;
    try {
      /* another tab may have written since we loaded: keep its records too */
      try {
        const o = JSON.parse(localStorage.getItem(LS) || 'null');
        if (o && o.state && (o.uid || '') === uid && E.merge(real.s, o.state)) refresh();
      } catch (e) { /* unreadable copy: overwrite, loadLocal already kept it */ }
      localStorage.setItem(LS, JSON.stringify({ uid, state: real.s }));
      if (saveFailed) { saveFailed = false; paintStatus(); }
    } catch (e) {
      if (!saveFailed && !cloud.col) toast('Phone mein save nahi ho raha! Settings se Backup file le lein.');
      saveFailed = true; paintStatus();
    }
  }
  const saveNow = () => { clearTimeout(saveTimer); saveLocal(); flush(); };
  function persist() {
    clearTimeout(saveTimer); saveTimer = setTimeout(saveLocal, 150);
    clearTimeout(flushTimer); flushTimer = setTimeout(flush, 900);
  }
  function saveSettings(patch) {
    if (demo) { Object.assign(demo.s.settings, patch); refresh(); return; }
    Object.assign(real.s.settings, patch, { m: E.stamp() });
    dirty.add('settings'); persist(); refresh();
  }
  function setStatus(s) { cloud.status = s; paintStatus(); }
  async function flush() {
    if (!cloud.col || !cloud.ready || cloud.busy || !dirty.size) return;
    cloud.busy = true; setStatus('saving');
    let ok = true;
    while (dirty.size) {
      const key = dirty.values().next().value;
      dirty.delete(key);
      try { await cloud.col.doc(key).set(JSON.parse(JSON.stringify(E.docBody(real.s, key)))); }
      catch (e) {
        dirty.add(key); ok = false;
        setStatus(e && e.code === 'quota_exceeded' ? 'full' : e && e.code === 'invalid_argument' ? 'readonly' : 'waiting');
        if (e && e.code === 'unavailable') { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 4000 + Math.random() * 3000); }
        break;
      }
    }
    cloud.busy = false;
    if (ok) setStatus('cloud');
  }

  /* anything saved on this device that the cloud does not have yet */
  function markMissing(remote) {
    for (const c of E.COLLS) for (const r of real.s[c]) {
      const key = E.docKey(c, r), body = remote.get(key);
      const there = body && (body.items || []).find(x => x.id === r.id);
      if (!there || (there.m || 0) < r.m) dirty.add(key);
    }
    const st = remote.get('settings');
    if (real.s.settings.m && (!st || (st.m || 0) < real.s.settings.m)) dirty.add('settings');
  }

  async function initCloud() {
    if (!window.claude) { setStatus('local'); return; }
    try {
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      const id = db && user ? await user.id() : null;
      if (!id) { setStatus('local'); return; }
      if (cachedUid && cachedUid !== id) { real.s = E.emptyState(); dirty.clear(); refresh(); }
      cloud.uid = id;
      cloud.col = db.collection('data/users/' + id);
      const slow = setTimeout(() => setStatus('waiting'), 10000);
      cloud.col.onSnapshot(snap => {
        let changed = false;
        const remote = new Map();
        for (const d of snap.docs) { const body = d.data(); remote.set(d.id, body); if (E.absorb(real.s, d.id, JSON.parse(JSON.stringify(body)))) changed = true; }
        if (!snap.metadata.fromCache) {
          clearTimeout(slow);
          const first = !cloud.ready;
          cloud.ready = true; markMissing(remote);
          if (first) setStatus('cloud');
          if (first || (dirty.size && !cloud.busy)) { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 300); }
        }
        if (changed) { saveLocal(); refresh(); }
      }, () => { clearTimeout(slow); setStatus('local'); });
    } catch (e) { setStatus('local'); }
  }

  /* ---------- AI, voice and downloads ---------- */
  let sample = null, aiBlocked = false, dictation = null, downloads = null, webSpeech = null, canImage = false;
  const aiOn = () => !!sample && !aiBlocked && S().s.settings.aiOn !== false;

  async function initCapabilities() {
    if (!window.claude) { initWebSpeech(); return; }
    window.claude.use('sample').then(async f => {
      sample = f; paintMode(); refresh();
      if (f) { const l = await f.limits().catch(() => null); canImage = !!(l && l.images); }
    });
    window.claude.use('downloads').then(d => { downloads = d; });
    window.claude.use('dictation').then(d => {
      if (!d) return;
      dictation = d;
      $('#mic').hidden = false; paintMode();
      d.onFinal(({ text }) => { const el = $('#say'); el.value = (el.value + text).replace(/^\s+/, ''); grow(); paintMode(); });
      d.onPartial(({ text }) => { if (text) $('#mode').textContent = text; else paintMode(); });
      d.onState(({ state }) => { $('#mic').classList.toggle('on', state !== 'idle'); if (state === 'idle') paintMode(); });
    });
  }
  /* used only when you host this page yourself */
  function initWebSpeech() {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) return;
    webSpeech = new R();
    webSpeech.continuous = false; webSpeech.interimResults = false;
    webSpeech.onresult = e => { const el = $('#say'); el.value = (el.value + ' ' + e.results[0][0].transcript).trim(); grow(); };
    webSpeech.onend = () => $('#mic').classList.remove('on');
    $('#mic').hidden = false;
  }
  let langFailed = false;
  function toggleMic() {
    const lang = langFailed ? '' : S().s.settings.lang;
    if (dictation) {
      if (dictation.active()) { dictation.stop().catch(() => {}); return; }
      dictation.start(lang ? { language: lang } : undefined).catch(e => {
        if (e.code === 'unavailable' && lang) { langFailed = true; toast('Is zaban mein voice nahi mili. Mic dobara dabayein.'); }
        else if (e.code === 'not_granted') toast('Mic ki ijazat nahi mili. Likh kar bhej dein.');
        else if (e.code !== 'stopped' && e.code !== 'dismissed') toast('Voice abhi nahi chali. Keyboard ka mic try karein.');
      });
    } else if (webSpeech) {
      webSpeech.lang = lang === 'hi' ? 'hi-IN' : lang === 'en' ? 'en-US' : 'ur-PK';
      try { webSpeech.start(); $('#mic').classList.add('on'); } catch (e) { webSpeech.stop(); }
    }
  }

  async function download(filename, data) {
    if (downloads) {
      try { await downloads.save({ filename, data }); return true; }
      catch (e) { if (e.code !== 'declined') toast('File save nahi hui. Dobara try karein.'); }
    } else if (!window.claude) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([data])); a.download = filename; a.click();
      return true;
    } else toast('Yahan file download nahi hoti. Claude ko browser mein kholein.');
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Copy ho gaya'); }
    catch (e) { openSheet(`<h2>Yahan se copy karein</h2><textarea rows="10" readonly id="copybox">${esc(text)}</textarea><button class="btn" data-act="close">Band karein</button>`); $('#copybox').select(); }
  }
  const waLink = (text, phone) => {
    let n = String(phone || '').replace(/\D/g, '');
    if (n.startsWith('00')) n = n.slice(2);
    else if (n.startsWith('0')) n = '92' + n.slice(1);
    else if (n.length === 10 && n.startsWith('3')) n = '92' + n;
    return 'https://wa.me/' + n + '?text=' + encodeURIComponent(text);
  };
  const waButton = (text, phone, label) => `<a class="btn ghost" href="${esc(waLink(text, phone))}" target="_blank" rel="noopener">${esc(label)}</a>`;

  /* ---------- toast and sheets ---------- */
  let toastTimer = 0, toastUndo = null;
  function toast(msg, journal) {
    const t = $('#toast');
    toastUndo = journal && journal.length ? { store: S(), journal } : null;
    t.innerHTML = `<span>${esc(msg)}</span>${toastUndo ? '<button data-act="toast-undo">Wapas lo</button>' : ''}`;
    t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, toastUndo ? 6000 : 3000);
  }
  function openSheet(html) { $('#sheet').innerHTML = html; $('#overlay').hidden = false; $('#sheet').scrollTop = 0; }
  function closeSheet() { $('#overlay').hidden = true; $('#sheet').innerHTML = ''; }
  const sheetHead = t => `<div class="head"><h2>${esc(t)}</h2><button class="iconbtn" data-act="close" aria-label="Band karein">${icon('x')}</button></div>`;
  const partyOptions = () => `<datalist id="dl-party">${S().list('parties').map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>`;
  const itemOptions = () => `<datalist id="dl-item">${S().list('products').map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>`;

  /* ---------- backup reminder ---------- */
  const BK = LS + '-last-backup';
  function needsBackup() {
    if (demo || cloud.col || S().list('entries').length < 10) return false;
    try { return Date.now() - Number(localStorage.getItem(BK) || 0) > 7 * 864e5; } catch (e) { return false; }
  }
  const backedUp = () => { try { localStorage.setItem(BK, String(Date.now())); } catch (e) { /* blocked */ } };

  /* ---------- views ---------- */
  const ui = { tab: 'home', khata: 'cust', maal: 'stock', rep: 'day', day: E.ymd(), month: E.ymd().slice(0, 7), q: '', advice: '' };

  function entryRow(e) {
    const t = E.TYPES[e.type];
    const cls = t.cash > 0 ? 'in' : t.cash < 0 ? 'out' : 'due';
    const what = [t.label, e.item ? `${e.qty || ''} ${e.unit} ${e.item}`.replace(/\s+/g, ' ').trim() : e.note, nice(e.d)].filter(Boolean).join(' · ');
    return `<li><div class="grow"><b>${esc(e.party || t.label)}</b><small>${esc(what)}</small></div><span class="amt ${cls}">${money(e.amount)}</span><button class="mini" data-act="del-entry" data-id="${esc(e.id)}" aria-label="Entry mitayein">${icon('trash')}</button></li>`;
  }

  function viewHome() {
    const s = S(), today = E.ymd();
    const t = E.totals(s.s.entries, today, today), b = E.balances(s.s.entries);
    const entries = s.list('entries').sort((a, z) => z.t - a.t).slice(0, 8);
    const todos = s.list('todos').filter(x => !x.done).sort((a, z) => (a.due || '9').localeCompare(z.due || '9'));
    const orders = s.list('orders').filter(o => !o.done);
    const fresh = !s.list('entries').length && !s.list('products').length && !demo;
    const quick = [['bill', 'bill', 'Naya bill'], ['udhaar', 'up', 'Udhaar diya'], ['wasooli', 'down', 'Wasooli'], ['sale', 'cash', 'Sale'], ['kharcha', 'wallet', 'Kharcha'], ['scan', 'cam', 'Register photo']]
      .map(([a, i, l]) => `<button ${a === 'bill' || a === 'scan' ? `data-act="${a}"` : `data-act="entry" data-type="${a}"`}>${icon(i)}${l}</button>`).join('');
    return `
      ${fresh ? `<section class="card welcome"><h2>Assalam o alaikum</h2><p>Dukaan ki baat Roman Urdu mein likhein ya bolein. Hisaab main rakhunga.</p>
        <div class="chips">${['Ali ko 500 udhaar diya', 'Aaj ki sale 12000', 'Cheeni khatam ho gayi'].map(x => `<button data-act="say" data-text="${esc(x)}">${esc(x)}</button>`).join('')}</div>
        <div class="row" style="margin-top:12px"><button class="btn ghost" data-act="demo">Demo dukaan dekhein</button><button class="btn ghost" data-act="settings">Dukaan ka naam likhein</button></div></section>` : ''}
      <section class="hero"><div class="awning"></div>
        <p class="label">${esc(s.s.settings.shop || 'Aap ki dukaan')} · aaj ka galla</p>
        <span class="num">${money(t.galla)}</span>
        <p class="date">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <dl><div><dt>Naqad sale</dt><dd>${money(t.sale)}</dd></div><div><dt>Wasooli</dt><dd>${money(t.wasooli)}</dd></div><div><dt>Udhaar diya</dt><dd>${money(t.udhaar)}</dd></div><div><dt>Kharcha aur adaigi</dt><dd>${money(t.cashOut)}</dd></div></dl>
      </section>
      <div class="quick">${quick}</div>
      ${needsBackup() ? '<section class="card"><div class="head"><h3>Khata sirf is phone mein hai</h3><button class="btn small" data-act="backup">Backup lein</button></div><p class="empty">Hafte mein ek baar file save kar lein taake data gum na ho.</p></section>' : ''}
      <div class="duo">
        <button class="l" data-act="go-khata" data-v="cust"><span>Lene hain</span><span class="num">${money(b.lene)}</span></button>
        <button class="d" data-act="go-khata" data-v="sup"><span>Dene hain</span><span class="num">${money(b.dene)}</span></button>
      </div>
      ${orders.length ? `<section class="card"><div class="head"><h3>${orders.length === 1 ? '1 cheez mangwani hai' : orders.length + ' cheezen mangwani hain'}</h3><button class="btn small ghost" data-act="go-order">List kholein</button></div><p class="empty">${esc(orders.map(o => o.name).join(', '))}</p></section>` : ''}
      <section class="card"><h3>Kaam</h3>
        <ul class="list">${todos.slice(0, 8).map(x => `<li><button class="check" data-act="todo-done" data-id="${esc(x.id)}" aria-label="Kaam ho gaya"></button><div class="grow"><b>${esc(x.text)}</b>${x.due ? `<small>${x.due <= today ? '<span class="pill">Aaj tak</span> ' : ''}${nice(x.due)}</small>` : ''}</div></li>`).join('')}</ul>
        <form class="addline" id="f-todo"><input id="todo-in" placeholder="Naya kaam likhein" aria-label="Naya kaam" maxlength="200"><button class="btn small">Add</button></form>
      </section>
      <section class="card"><h3>Haali entries</h3>${entries.length ? `<ul class="list">${entries.map(entryRow).join('')}</ul>` : '<p class="empty">Abhi koi entry nahi. Upar se button dabayein ya Bolo mein likhein.</p>'}</section>`;
  }

  function khataRows() {
    const s = S(), b = E.balances(s.s.entries), sup = ui.khata === 'sup';
    const rows = (sup ? b.sup : b.cust).slice();
    for (const p of s.list('parties')) if ((p.kind === 'supplier') === sup && !rows.some(r => r.key === E.keyOf(p.name))) rows.push({ key: E.keyOf(p.name), name: p.name, bal: 0, last: '' });
    const q = ui.q.trim().toLowerCase();
    const shown = rows.filter(r => !q || r.name.toLowerCase().includes(q));
    if (!shown.length) return `<p class="empty">${q ? 'Is naam ka koi khata nahi.' : sup ? 'Abhi koi supplier nahi.' : 'Abhi koi udhaar grahak nahi.'}</p>`;
    return `<ul class="list">${shown.map(r => `<li><span class="avatar">${esc(r.name.charAt(0))}</span><button class="grow" data-act="party" data-name="${esc(r.name)}"><b>${esc(r.name)}</b><small>${r.last ? 'Aakhri entry ' + nice(r.last) : 'Koi entry nahi'}</small></button><span class="amt ${r.bal > 0 ? (sup ? 'out' : 'due') : 'in'}">${r.bal < 0 ? 'Advance ' + money(-r.bal) : money(r.bal)}</span></li>`).join('')}</ul>`;
  }
  function viewKhata() {
    const b = E.balances(S().s.entries), sup = ui.khata === 'sup';
    return `<div class="seg"><button data-act="seg" data-k="khata" data-v="cust" aria-pressed="${!sup}">Grahak</button><button data-act="seg" data-k="khata" data-v="sup" aria-pressed="${sup}">Supplier</button></div>
      <div class="duo" style="grid-template-columns:1fr"><button class="${sup ? 'd' : 'l'}" data-act="noop"><span>${sup ? 'Suppliers ko dene hain' : 'Grahakon se lene hain'}</span><span class="num">${money(sup ? b.dene : b.lene)}</span></button></div>
      <div class="row"><button class="btn" data-act="entry" data-type="${sup ? 'udhaar_liya' : 'udhaar'}">${sup ? 'Maal udhaar liya' : 'Udhaar diya'}</button><button class="btn ghost" data-act="entry" data-type="${sup ? 'adaigi' : 'wasooli'}">${sup ? 'Paise diye' : 'Wasooli'}</button></div>
      <section class="card"><input id="q" type="search" placeholder="Naam se dhoondein" aria-label="Naam se dhoondein" value="${esc(ui.q)}"><div id="khata-rows">${khataRows()}</div></section>`;
  }

  function partySheet(name) {
    const s = S(), k = E.keyOf(name), p = s.findParty(name);
    const es = s.list('entries').filter(e => E.keyOf(e.party) === k).sort((a, z) => z.t - a.t);
    const b = E.balances(s.s.entries);
    const c = b.cust.find(x => x.key === k), v = b.sup.find(x => x.key === k);
    const sup = v ? !c : !!(p && p.kind === 'supplier' && !c);
    const bal = sup ? (v ? v.bal : 0) : (c ? c.bal : 0);
    const shop = s.s.settings.shop || 'hamari dukaan';
    const msg = sup ? `Assalam o alaikum ${name}, hamare hisaab mein ${money(Math.max(0, bal))} baqi hain. Tasdeeq kar dein. - ${shop}`
      : `Assalam o alaikum ${name}, ${shop} par aap ka ${money(Math.max(0, bal))} baqaya hai. Jab sahulat ho ada kar dein. Shukriya.`;
    openSheet(`${sheetHead(name)}
      <div class="card"><p class="empty">${bal < 0 ? 'Advance' : sup ? 'Aap ko dene hain' : 'Aap ko lene hain'}</p><span class="num" style="font-size:32px">${money(Math.abs(bal))}</span></div>
      <div class="row"><button class="btn" data-act="entry" data-type="${sup ? 'udhaar_liya' : 'udhaar'}" data-party="${esc(name)}">${sup ? 'Maal udhaar liya' : 'Udhaar diya'}</button><button class="btn ghost" data-act="entry" data-type="${sup ? 'adaigi' : 'wasooli'}" data-party="${esc(name)}">${sup ? 'Paise diye' : 'Wasooli'}</button></div>
      <form class="addline" id="f-phone" data-name="${esc(name)}"><input id="phone" inputmode="tel" placeholder="03XX XXXXXXX" aria-label="Phone number" value="${esc(p ? p.phone : '')}"><button class="btn small">Number save</button></form>
      ${bal > 0 ? `<div class="row">${waButton(msg, p && p.phone, sup ? 'WhatsApp pe hisaab bhejein' : 'WhatsApp yaad-dahani')}<button class="btn ghost" data-act="copy" data-text="${esc(msg)}">Message copy</button></div>` : ''}
      <section class="card"><h3>Khata</h3>${es.length ? `<ul class="list">${es.slice(0, 60).map(entryRow).join('')}</ul>` : '<p class="empty">Koi entry nahi.</p>'}</section>`);
    $('#sheet').dataset.party = name;
  }

  function viewMaal() {
    const s = S(), order = ui.maal === 'order';
    const seg = `<div class="seg"><button data-act="seg" data-k="maal" data-v="stock" aria-pressed="${!order}">Stock</button><button data-act="seg" data-k="maal" data-v="order" aria-pressed="${order}">Order list</button></div>`;
    if (order) {
      const open = s.list('orders').filter(o => !o.done);
      const text = 'Order list' + (s.s.settings.shop ? ' - ' + s.s.settings.shop : '') + '\n' + open.map((o, i) => `${i + 1}. ${o.name}${o.qty ? ' - ' + o.qty + ' ' + o.unit : ''}`).join('\n');
      return `${seg}<section class="card"><h3>Mangwana hai</h3>
        <form class="addline" id="f-order"><input id="order-in" placeholder="Jaise: 10 packet surf" aria-label="Order mein add karein" maxlength="80"><button class="btn small">Add</button></form>
        ${open.length ? `<ul class="list">${open.map(o => `<li><button class="check" data-act="order-done" data-id="${esc(o.id)}" aria-label="${esc(o.name)} aa gaya"></button><div class="grow"><b>${esc(o.name)}</b><small>${o.qty ? esc(o.qty + ' ' + o.unit) : 'Miqdaar nahi likhi'}</small></div><button class="mini" data-act="order-del" data-id="${esc(o.id)}" aria-label="List se hatayein">${icon('x')}</button></li>`).join('')}</ul>` : '<p class="empty">List khali hai. Cheez khatam ho to bas bol dein.</p>'}</section>
        ${open.length ? `<div class="row">${waButton(text, '', 'WhatsApp pe order bhejein')}<button class="btn ghost" data-act="copy" data-text="${esc(text)}">List copy</button></div>` : ''}`;
    }
    const ps = s.list('products').sort((a, z) => (z.qty <= z.min) - (a.qty <= a.min) || a.name.localeCompare(z.name));
    return `${seg}<button class="btn" data-act="product">Nayi cheez add karein</button>
      <section class="card"><input id="q" type="search" placeholder="Cheez dhoondein" aria-label="Cheez dhoondein" value="${esc(ui.q)}"><div id="stock-rows">${stockRows(ps)}</div></section>`;
  }
  function stockRows(list) {
    const q = ui.q.trim().toLowerCase();
    const ps = (list || S().list('products')).filter(p => !q || p.name.toLowerCase().includes(q));
    if (!ps.length) return '<p class="empty">Koi cheez nahi mili. "20 kilo cheeni aayi" bol kar bhi add kar sakte hain.</p>';
    return `<ul class="list">${ps.map(p => `<li><button class="grow" data-act="product" data-id="${esc(p.id)}"><b>${esc(p.name)}</b><small>${p.qty <= p.min ? `<span class="pill">${p.qty === 0 ? 'Khatam' : 'Kam'}</span> ` : ''}${p.price ? money(p.price) + ' fi ' + esc(p.unit || 'adad') : 'Rate nahi likha'}</small></button>
      <button class="mini" data-act="stk" data-id="${esc(p.id)}" data-d="-1" aria-label="Ek kam">−</button><span class="amt">${esc(p.qty)} ${esc(p.unit)}</span><button class="mini" data-act="stk" data-id="${esc(p.id)}" data-d="1" aria-label="Ek zyada">+</button></li>`).join('')}</ul>`;
  }

  const range = () => (ui.rep === 'day' ? [ui.day, ui.day, nice(ui.day) + ' ki report'] : [ui.month + '-01', ui.month + '-31', ui.month + ' ki mahana report']);

  function viewReport() {
    const s = S(), [from, to, label] = range();
    const t = E.totals(s.s.entries, from, to);
    const text = E.reportText(s, from, to, label);
    const top = E.topItems(s.s.entries, from, to);
    const rows = [['Naqad sale', t.sale], ['Udhaar diya', t.udhaar], ['Wasooli', t.wasooli], ['Kharcha', t.kharcha], ['Maal kharida (naqad)', t.kharid], ['Udhaar maal liya', t.udhaar_liya], ['Supplier ko diya', t.adaigi]];
    let chart = '';
    if (ui.rep === 'month') {
      const [y, m] = ui.month.split('-').map(Number);
      const days = new Date(y, m, 0).getDate();
      const vals = Array.from({ length: days }, (_, i) => { const d = ui.month + '-' + String(i + 1).padStart(2, '0'); const x = E.totals(s.s.entries, d, d); return { d, v: x.karobar }; });
      const max = Math.max(...vals.map(x => x.v));
      chart = `<section class="card"><h3>Roz ki bikri (naqad + udhaar)</h3>${max ? `<p class="empty">Sab se acha din: ${nice(vals.find(x => x.v === max).d)}, ${money(max)}</p><div class="chart" role="img" aria-label="Har din ki bikri">${vals.map(x => `<div class="${x.d === E.ymd() ? 'now' : ''}" style="height:${x.v ? Math.max(3, x.v / max * 100) : 0}%" title="${nice(x.d)}: ${money(x.v)}"></div>`).join('')}</div><div class="axis"><span>1</span><span>${Math.ceil(days / 2)}</span><span>${days}</span></div>` : '<p class="empty">Is mahine ki koi bikri nahi likhi.</p>'}</section>`;
    }
    return `<div class="seg"><button data-act="seg" data-k="rep" data-v="day" aria-pressed="${ui.rep === 'day'}">Din</button><button data-act="seg" data-k="rep" data-v="month" aria-pressed="${ui.rep === 'month'}">Mahina</button></div>
      ${ui.rep === 'day' ? `<label class="field">Tareekh<input type="date" id="day" value="${esc(ui.day)}" max="${E.ymd()}"></label>` : `<label class="field">Mahina<input type="month" id="month" value="${esc(ui.month)}" max="${E.ymd().slice(0, 7)}"></label>`}
      <section class="card"><h3>Hisaab</h3><table class="stats"><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${money(v)}</td></tr>`).join('')}<tr class="sum"><th>Galla (aaya − gaya)</th><td>${money(t.galla)}</td></tr><tr><th>Andazan bachat<br><small class="empty">bikri − maal − kharcha</small></th><td class="${t.bachat < 0 ? 'out' : 'in'}">${money(t.bachat)}</td></tr></tbody></table></section>
      ${chart}
      ${top.length ? `<section class="card"><h3>Zyada bikne wali cheezen</h3><ul class="list">${top.map(x => `<li><div class="grow"><b>${esc(x.name)}</b></div><span class="amt">${esc(x.qty)} ${esc(x.unit)}</span></li>`).join('')}</ul></section>` : ''}
      ${ui.rep === 'day' ? `<section class="card"><h3>Galla milayein</h3><div class="grid2" style="margin-top:8px"><label class="field">Subah galle mein<input id="g-open" inputmode="numeric" placeholder="0"></label><label class="field">Abhi gin kar<input id="g-count" inputmode="numeric" placeholder="0"></label></div><p id="g-out" class="empty">Gina hua cash likhein, farq yahan dikhega.</p></section>` : ''}
      <section class="card"><div class="head"><h3>AI ka mashwara</h3><button class="btn small" data-act="advice" ${aiOn() ? '' : 'disabled'}>Mashwara lein</button></div><p class="advice" id="advice">${esc(ui.advice || (aiOn() ? 'Is report par AI se pooch sakte hain.' : 'AI is waqt band hai.'))}</p></section>
      <div class="row">${waButton(text, '', 'WhatsApp pe report')}<button class="btn ghost" data-act="copy" data-text="${esc(text)}">Report copy</button><button class="btn ghost" data-act="csv">Excel (CSV) file</button></div>`;
  }

  function galla() {
    const o = $('#g-open'), c = $('#g-count'), out = $('#g-out');
    if (!out) return;
    if (c.value.trim() === '') return;
    const expect = (Number(o.value) || 0) + E.totals(S().s.entries, ui.day, ui.day).galla;
    const diff = E.round((Number(c.value) || 0) - expect);
    out.textContent = `Hona chahiye ${money(expect)}. ` + (diff === 0 ? 'Galla bilkul barabar hai.' : diff > 0 ? `${money(diff)} zyada hain, koi sale likhna reh gayi hogi.` : `${money(-diff)} kam hain, koi kharcha ya udhaar likhna reh gaya hoga.`);
  }

  /* ---------- forms ---------- */
  function number(text, label) {
    const t = String(text).replace(/,/g, '').trim();
    if (t === '') return '';
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${label} mein sirf number likhein.`);
    return n;
  }
  function entrySheet(type, party) {
    const t = E.TYPES[type];
    const needsParty = t.cust || t.sup, goods = ['sale', 'udhaar', 'kharid', 'udhaar_liya'].includes(type);
    openSheet(`${sheetHead(t.label)}<form id="f-entry" data-type="${type}" style="display:flex;flex-direction:column;gap:10px">
      <label class="field">Raqam (Rs)<input id="e-amt" inputmode="decimal" required autocomplete="off"></label>
      ${needsParty ? `<label class="field">${t.sup ? 'Supplier' : 'Grahak'} ka naam<input id="e-party" list="dl-party" required autocomplete="off" value="${esc(party || '')}"></label>` : ''}
      ${goods ? `<div class="grid2"><label class="field">Cheez (optional)<input id="e-item" list="dl-item" autocomplete="off"></label><label class="field">Miqdaar<input id="e-qty" inputmode="decimal" autocomplete="off"></label></div>` : ''}
      <label class="field">Note (optional)<input id="e-note" maxlength="200" autocomplete="off"></label>
      <label class="field">Tareekh<input type="date" id="e-date" value="${E.ymd()}" max="${E.ymd()}"></label>
      <button class="btn">Save karein</button></form>${partyOptions()}${itemOptions()}`);
    $('#e-amt').focus();
  }

  function productSheet(id) {
    const p = id ? S().get('products', id) : null;
    openSheet(`${sheetHead(p ? p.name : 'Nayi cheez')}<form id="f-product" data-id="${esc(id || '')}" style="display:flex;flex-direction:column;gap:10px">
      <label class="field">Naam<input id="p-name" required value="${esc(p ? p.name : '')}" ${p ? 'readonly' : ''}></label>
      <div class="grid2"><label class="field">Abhi stock<input id="p-qty" inputmode="decimal" value="${esc(p ? p.qty : '')}"></label><label class="field">Unit<input id="p-unit" placeholder="kg, packet" value="${esc(p ? p.unit : '')}"></label>
      <label class="field">Bechne ka rate (Rs)<input id="p-price" inputmode="decimal" value="${esc(p && p.price ? p.price : '')}"></label><label class="field">Kam kab samjhein<input id="p-min" inputmode="decimal" value="${esc(p && p.min ? p.min : '')}"></label></div>
      <button class="btn">Save karein</button>${p ? `<button type="button" class="btn ghost" data-act="product-del" data-id="${esc(p.id)}">Stock se hatayein</button>` : ''}</form>`);
  }

  const billRow = () => `<div class="billrow"><input class="b-item" list="dl-item" placeholder="Cheez" aria-label="Cheez"><input class="b-qty" inputmode="decimal" placeholder="Qty" aria-label="Miqdaar"><input class="b-rate" inputmode="decimal" placeholder="Rate" aria-label="Rate"><button type="button" class="mini" data-act="bill-del" aria-label="Line hatayein">${icon('x')}</button></div>`;
  function billSheet() {
    openSheet(`${sheetHead('Naya bill')}<div id="b-rows">${billRow()}${billRow()}</div><button class="btn small ghost" data-act="bill-add">Aur cheez</button>
      <div class="total"><b>Total</b><span class="num" id="b-total">Rs 0</span></div>
      <label class="field">Grahak ka naam (udhaar ke liye zaroori)<input id="b-party" list="dl-party" autocomplete="off"></label>
      <div class="row"><button class="btn" data-act="bill-save" data-type="sale">Naqad mil gaye</button><button class="btn ghost" data-act="bill-save" data-type="udhaar">Udhaar likhein</button></div>${partyOptions()}${itemOptions()}`);
  }
  function billLines() {
    return [...document.querySelectorAll('#b-rows .billrow')].map(r => {
      const name = $('.b-item', r).value.trim(), qty = Number($('.b-qty', r).value) || 0, rate = Number($('.b-rate', r).value) || 0;
      const p = name ? S().findProduct(name) : null;
      return { name, qty, rate, unit: p ? p.unit : '' };
    }).filter(l => l.name && l.qty > 0 && l.rate > 0);
  }
  function billTotal() { const el = $('#b-total'); if (el) el.textContent = money(billLines().reduce((a, l) => a + l.qty * l.rate, 0)); }
  function billSave(type) {
    const lines = billLines(), party = $('#b-party').value.trim();
    if (!lines.length) return toast('Har cheez ka naam, qty aur rate likhein.');
    if (type === 'udhaar' && !party) return toast('Udhaar bill ke liye grahak ka naam likhein.');
    const amount = E.round(lines.reduce((a, l) => a + l.qty * l.rate, 0));
    const s = S();
    const { journal } = s.batch(() => s.addEntry({ type, amount, party, lines, note: 'Bill: ' + lines.map(l => `${l.name} ${l.qty}`).join(', ') }));
    const text = [(s.s.settings.shop || 'Bill'), new Date().toLocaleString('en-GB'), ...lines.map(l => `${l.name}: ${l.qty} x ${l.rate} = ${money(l.qty * l.rate)}`), 'Total: ' + money(amount), type === 'udhaar' ? E.balanceLine(s, party) : 'Naqad ada. Shukriya.'].join('\n');
    const p = party ? s.findParty(party) : null;
    openSheet(`${sheetHead('Bill save ho gaya')}<pre class="card" style="white-space:pre-wrap;margin:0;font:inherit">${esc(text)}</pre><div class="row">${waButton(text, p && p.phone, 'WhatsApp pe bill')}<button class="btn ghost" data-act="copy" data-text="${esc(text)}">Bill copy</button></div>`);
    toast('Bill khate mein likh diya', journal);
  }

  function settingsSheet() {
    const st = S().s.settings;
    openSheet(`${sheetHead('Settings')}<form id="f-settings" style="display:flex;flex-direction:column;gap:10px">
      <label class="field">Dukaan ka naam<input id="s-shop" maxlength="60" value="${esc(st.shop)}"></label>
      <label class="field">Aap ka naam<input id="s-owner" maxlength="60" value="${esc(st.owner)}"></label>
      <label class="field">AI assistant<select id="s-ai"><option value="1" ${st.aiOn !== false ? 'selected' : ''}>AI on (har zaban samajhta hai)</option><option value="0" ${st.aiOn === false ? 'selected' : ''}>AI off (built-in Roman Urdu, foran)</option></select></label>
      <label class="field">Voice ki zaban<select id="s-lang">${[['ur', 'Urdu'], ['hi', 'Hindi'], ['en', 'English'], ['', 'Phone/browser wali']].map(([v, l]) => `<option value="${v}" ${st.lang === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn">Save karein</button></form>
      <section class="card"><h3>Data</h3><div class="row" style="margin-top:8px"><button class="btn ghost" data-act="backup">Backup file</button><button class="btn ghost" data-act="restore">Backup wapas laayein</button><button class="btn ghost" data-act="csv-all">Sari entries CSV</button><button class="btn ghost" data-act="${demo ? 'demo-off' : 'demo'}">${demo ? 'Demo band karein' : 'Demo dukaan'}</button><button class="btn ghost" data-act="wipe">Sara data mitayein</button></div></section>
      <claude-share></claude-share>`);
  }

  function csv(entries, name) {
    const cell = v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(t) && typeof v !== 'number') t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
    const rows = [['Tareekh', 'Qisam', 'Raqam', 'Naam', 'Cheez', 'Miqdaar', 'Unit', 'Note']].concat(entries.slice().sort((a, z) => a.t - z.t).map(e => [e.d, E.TYPES[e.type].label, e.amount, e.party, e.item, e.qty || '', e.unit, e.note]));
    download(name, '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n'));
  }

  /* ---------- register photo ---------- */
  let scanned = [];
  async function scanFile(file) {
    openSheet(`${sheetHead('Register parh raha hoon')}<p class="empty">Isme ek minute tak lag sakta hai.</p>`);
    try {
      scanned = await AI.scan(sample, S(), file);
      if (!scanned.length) return openSheet(`${sheetHead('Kuch nahi parha gaya')}<p>Saaf roshni mein seedhi photo le kar dobara try karein.</p>`);
      openSheet(`${sheetHead('Check karke save karein')}<p class="empty">Jin par shak hai un par tick nahi laga. Naam aur raqam theek kar sakte hain.</p><div>${scanned.map((x, i) => `<div class="scanrow"><input type="checkbox" id="sc${i}" ${x.sure === false ? '' : 'checked'} aria-label="Ye entry save karein"><input id="sn${i}" value="${esc(x.party || '')}" placeholder="Naam" aria-label="Naam"><input id="sa${i}" inputmode="decimal" value="${esc(x.amount)}" aria-label="Raqam"><small>${esc(E.TYPES[x.type].label)}${x.note ? ' · ' + esc(x.note) : ''}${x.date ? ' · ' + esc(x.date) : ''}${x.sure === false ? ' · saaf nahi' : ''}</small></div>`).join('')}</div><button class="btn" data-act="scan-save">Tick wali entries save karein</button>`);
    } catch (e) {
      const why = e && e.code === 'rate_limited' ? 'AI ki limit aa gayi. Thori der baad try karein.' : e && e.code === 'image_rejected' ? 'Ye photo nahi chali. Doosri photo lein.' : 'Photo parhi nahi gayi. Dobara try karein.';
      openSheet(`${sheetHead('Photo scan')}<p>${why}</p>`);
    }
  }
  function scanSave() {
    const s = S();
    let n = 0, skipped = 0;
    const { journal } = s.batch(() => scanned.forEach((x, i) => {
      if (!$('#sc' + i).checked) return;
      try { s.addEntry({ type: x.type, party: $('#sn' + i).value.trim(), amount: Number($('#sa' + i).value), date: x.date, note: x.note }); n++; }
      catch (e) { skipped++; }
    }));
    closeSheet();
    toast(`${n} entries save hui${skipped ? `, ${skipped} mein naam ya raqam nahi thi` : ''}`, journal);
  }

  /* ---------- assistant chat ---------- */
  let msgs = [], busy = false, abort = null;
  const greeting = 'Ji, bataiye. Udhaar, wasooli, sale, kharcha, stock ya order, jo bhi ho seedha likh dein ya bol dein.';
  function renderChat() {
    const box = $('#msgs');
    const all = [{ role: 'assistant', content: greeting }].concat(msgs);
    box.innerHTML = all.map((m, i) => {
      if (m.role === 'user') return `<div class="msg user">${esc(m.content)}</div>`;
      const saved = (m.saved || []).filter(l => !l.query);
      const answers = (m.saved || []).filter(l => l.query).map(l => l.text);
      const body = [m.content, ...answers].filter(Boolean).join('\n');
      return `<div class="msg bot"><img src="bot.png" alt=""><div style="min-width:0">${saved.map(l => `<div class="saved ${l.err ? 'err' : ''} ${m.undone && !l.err ? 'undone' : ''}" style="white-space:pre-wrap">${esc(l.text)}</div>`).join('')}
        ${body || m.pending ? `<div class="bubble">${esc(body || 'Soch raha hoon...')}</div>` : ''}
        ${m.journals && m.journals.some(j => j.length) && !m.pending ? (m.undone ? '<small class="empty">Wapas le liya</small>' : `<button class="undo" data-act="undo" data-i="${i - 1}">Wapas lo</button>`) : ''}</div></div>`;
    }).join('');
    box.scrollTop = box.scrollHeight;
    $('#send').innerHTML = busy ? icon('x') : icon('send');
    $('#send').setAttribute('aria-label', busy ? 'Rokein' : 'Bhejein');
  }
  function localReply(text, msg) {
    const s = S();
    const { actions, unknown } = E.parse(text, { today: E.ymd(), parties: s.list('parties') });
    if (actions.length) {
      const r = E.run(s, actions, { today: E.ymd() });
      msg.saved = r.lines; msg.journals = [r.journal];
    }
    if (unknown.length) msg.content = [msg.content, `Ye samajh nahi aaya: "${unknown.join('; ')}"\nAise likhein: "Ali ko 500 udhaar", "Ali ne 200 wapas diye", "sale 3000", "bijli bill 2500", "cheeni khatam".\nJo hua nahi ("nahi diya", "kal dunga") wo save nahi hota.`].filter(Boolean).join('\n');
  }
  async function send(text) {
    text = String(text || '').trim();
    if (!text || busy) return;
    if (dictation && dictation.active()) dictation.stop().catch(() => {});
    const turns = msgs.map(m => ({ role: m.role, content: m.role === 'user' ? m.content : [...(m.saved || []).map(l => l.text), m.content].filter(Boolean).join('\n') + (m.undone ? '\n(Dukandar ne ye wapas le liya)' : '') }));
    msgs.push({ role: 'user', content: text });
    const msg = { role: 'assistant', content: '', saved: [], journals: [], pending: true, store: S() };
    msgs.push(msg);
    busy = true; renderChat();
    if (aiOn()) {
      abort = new AbortController();
      try {
        msg.content = await AI.ask(sample, S(), text, turns, {
          signal: abort.signal,
          onText: t => { msg.content = t; renderChat(); },
          done: r => { msg.saved.push(...r.lines); msg.journals.push(r.journal); renderChat(); },
        });
      } catch (e) {
        const code = e && e.code;
        if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'].includes(code)) { aiBlocked = true; paintMode(); }
        if (msg.journals.some(j => j.length)) msg.content = (e && e.text ? e.text + '\n' : '') + 'Jawab poora nahi hua, lekin upar wali cheezen save ho chuki hain.';
        else if (code === 'cancelled') msg.content = 'Rok diya.';
        else if (code === 'refused') msg.content = 'Is par jawab nahi de sakta.';
        else {
          msg.content = code === 'rate_limited' ? 'AI ki limit aa gayi, built-in engine se kaam kiya.' : 'AI abhi nahi chala, built-in engine se kaam kiya.';
          localReply(text, msg);
        }
      }
    } else localReply(text, msg);
    msg.pending = false; busy = false; abort = null;
    renderChat();
  }

  /* ---------- painting ---------- */
  function paintStatus() {
    const el = $('#sync');
    const s = demo ? 'demo' : saveFailed && cloud.status !== 'cloud' ? 'unsaved' : cloud.status;
    el.dataset.s = s;
    el.lastElementChild.textContent = { loading: 'Khul raha hai', cloud: 'Mehfooz', saving: 'Save ho raha', local: 'Sirf is device mein', waiting: 'Internet ka intezar', readonly: 'Cloud save band', full: 'Jagah bhar gayi', unsaved: 'Save nahi hua!', demo: 'Demo' }[s];
  }
  function paintMode() {
    $('#mode').textContent = (aiOn() ? 'AI on' : 'AI ke baghair: seedha Roman Urdu mein likhein') + (dictation || webSpeech ? '' : ' · Bolne ke liye keyboard ka mic dabayein');
  }
  function paintNav() {
    const tabs = [['home', 'home', 'Aaj'], ['khata', 'book', 'Khata'], ['chat', 'mic', 'Bolo'], ['maal', 'box', 'Maal'], ['report', 'chart', 'Report']];
    $('#nav').innerHTML = tabs.map(([k, i, l]) => `<button data-tab="${k}" class="${k === 'chat' ? 'talk' : ''}" ${ui.tab === k ? 'aria-current="page"' : ''}>${k === 'chat' ? `<span class="orb">${icon(i)}</span>` : icon(i)}${l}</button>`).join('');
  }
  let shownTab = '';
  function render() {
    const main = $('#main');
    const view = ui.tab === 'chat' ? (shownTab || 'home') : ui.tab;
    const keep = {};
    let focus = '';
    if (view === shownTab) for (const id of ['todo-in', 'order-in', 'g-open', 'g-count', 'q']) { const el = $('#' + id, main); if (el) { keep[id] = el.value; if (document.activeElement === el) focus = id; } }
    const scroll = view === shownTab ? main.scrollTop : 0;
    main.innerHTML = `<div class="wrap">${{ home: viewHome, khata: viewKhata, maal: viewMaal, report: viewReport }[view]()}</div>`;
    for (const id in keep) { const el = $('#' + id, main); if (el) el.value = keep[id]; }
    if (focus && $('#' + focus)) $('#' + focus).focus();
    main.scrollTop = scroll;
    shownTab = view;
    $('#app').dataset.tab = ui.tab;
    $('#banner').hidden = !demo;
    paintNav(); paintStatus(); paintMode(); galla();
  }
  let raf = 0;
  function refresh() {
    if (raf) return;
    raf = setTimeout(() => {
      raf = 0; render();
      const open = $('#sheet').dataset.party;
      if (!$('#overlay').hidden && open && $('#f-phone') && document.activeElement !== $('#phone')) partySheet(open);
    }, 30);
  }
  const grow = () => { const el = $('#say'); el.style.height = 'auto'; el.style.height = Math.min(110, el.scrollHeight + 2) + 'px'; };
  function go(tab) {
    if (tab !== ui.tab) ui.q = '';
    ui.tab = tab; render();
    if (tab === 'chat') renderChat();
  }

  /* ---------- demo shop (memory only) ---------- */
  function startDemo() {
    const d = new E.Store(E.emptyState(), () => refresh());
    d.s.settings.shop = 'Al-Madina Kiryana';
    const today = E.ymd();
    [['Cheeni', 40, 'kg', 10, 165], ['Atta', 55, 'kg', 20, 130], ['Ghee', 24, 'packet', 6, 560], ['Chawal', 35, 'kg', 10, 320], ['Chai Patti', 9, 'packet', 8, 480], ['Sabun', 40, 'piece', 12, 90], ['Doodh', 18, 'liter', 5, 220]]
      .forEach(([name, qty, unit, min, price]) => d.stock({ name, action: 'set', qty, unit, min, price }));
    d.saveParty({ name: 'Metro Traders', kind: 'supplier' });
    for (let i = 20; i >= 0; i--) {
      const date = E.addDays(today, -i);
      d.addEntry({ type: 'sale', amount: 7200 + ((i * 37) % 11) * 640, date });
      if (i % 3 === 0) d.addEntry({ type: 'udhaar', amount: 600 + (i % 5) * 250, party: ['Aslam', 'Bilal', 'Rukhsana Baji', 'Chacha Rafiq'][(i / 3) % 4], date });
      if (i % 5 === 1) d.addEntry({ type: 'wasooli', amount: 500, party: i % 2 ? 'Aslam' : 'Bilal', date });
      if (i % 4 === 0) d.addEntry({ type: 'kharcha', amount: 250 + (i % 3) * 120, note: 'Chai pani aur transport', date });
      if (i % 7 === 2) d.addEntry({ type: 'kharid', amount: 18500, note: 'Haftawar maal', date });
    }
    d.addEntry({ type: 'udhaar_liya', amount: 24000, party: 'Metro Traders', date: E.addDays(today, -6) });
    d.addEntry({ type: 'adaigi', amount: 10000, party: 'Metro Traders', date: E.addDays(today, -2) });
    d.addEntry({ type: 'sale', amount: 825, item: 'Cheeni', qty: 5, unit: 'kg' });
    d.stock({ name: 'Doodh', action: 'finished' });
    d.stock({ name: 'Chai Patti', action: 'remove', qty: 4 });
    d.todo({ text: 'Metro Traders ko call karna', due: today });
    demo = d; msgs = []; closeSheet(); go('home'); renderChat();
  }
  function stopDemo() { demo = null; msgs = []; closeSheet(); go('home'); renderChat(); }

  /* ---------- events ---------- */
  document.addEventListener('click', ev => {
    if (ev.target.id === 'overlay') return closeSheet();
    const tabBtn = ev.target.closest('[data-tab]');
    if (tabBtn && tabBtn.closest('#nav')) return go(tabBtn.dataset.tab);
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const s = S(), id = b.dataset.id, act = b.dataset.act;
    const withUndo = (fn, msg) => toast(msg, s.batch(fn).journal);
    if (act === 'close') closeSheet();
    else if (act === 'settings') settingsSheet();
    else if (act === 'entry') entrySheet(b.dataset.type, b.dataset.party);
    else if (act === 'bill') billSheet();
    else if (act === 'bill-add') $('#b-rows').insertAdjacentHTML('beforeend', billRow());
    else if (act === 'bill-del') { b.closest('.billrow').remove(); billTotal(); }
    else if (act === 'bill-save') billSave(b.dataset.type);
    else if (act === 'scan') { if (aiOn() && canImage) $('#photo').click(); else toast('Photo parhne ke liye AI chahiye, jo abhi yahan available nahi.'); }
    else if (act === 'scan-save') scanSave();
    else if (act === 'party') partySheet(b.dataset.name);
    else if (act === 'product') productSheet(id);
    else if (act === 'product-del') { closeSheet(); withUndo(() => s.remove('products', id), 'Cheez hata di'); }
    else if (act === 'stk') { const p = s.get('products', id); if (p) s.stock({ name: p.name, action: Number(b.dataset.d) > 0 ? 'add' : 'remove', qty: 1 }); }
    else if (act === 'del-entry') toast('Entry mita di', s.deleteEntry(id));
    else if (act === 'todo-done') { const x = s.get('todos', id); if (x) withUndo(() => s.put('todos', Object.assign({}, x, { done: true })), 'Kaam mukammal'); }
    else if (act === 'order-done') {
      const o = s.get('orders', id);
      if (!o) return;
      const p = s.findProduct(o.name);
      const fits = !p || !p.qty || E.convert(o.qty, o.unit, p.unit) !== null;
      withUndo(() => (o.qty && fits ? s.stock({ name: o.name, action: 'add', qty: o.qty, unit: o.unit }) : s.put('orders', Object.assign({}, o, { done: true }))),
        !fits ? `${o.name} aa gaya. Stock ${p.unit} mein hai, khud add karein.` : o.qty ? `${o.name}: ${o.qty} ${o.unit} stock mein add` : `${o.name} aa gaya`);
    }
    else if (act === 'order-del') withUndo(() => s.remove('orders', id), 'List se hata diya');
    else if (act === 'seg') { ui[b.dataset.k] = b.dataset.v; ui.q = ''; ui.advice = ''; render(); }
    else if (act === 'go-khata') { ui.khata = b.dataset.v; go('khata'); }
    else if (act === 'go-order') { ui.maal = 'order'; go('maal'); }
    else if (act === 'say') { go('chat'); send(b.dataset.text); }
    else if (act === 'copy') copy(b.dataset.text);
    else if (act === 'csv') { const [from, to] = range(); csv(s.list('entries').filter(e => e.d >= from && e.d <= to), `karobar-${from}.csv`); }
    else if (act === 'csv-all') csv(s.list('entries'), 'karobar-entries.csv');
    else if (act === 'backup') download(`karobar-backup-${E.ymd()}.json`, JSON.stringify({ app: 'karobar-ai', v: 1, state: s.s })).then(ok => { if (ok && !demo) { backedUp(); refresh(); } });
    else if (act === 'restore') { if (demo) toast('Pehle demo band karein.'); else $('#restore').click(); }
    else if (act === 'wipe') openSheet(`${sheetHead('Sara data mitayein?')}<p>${demo ? 'Demo data band ho jayega.' : 'Tamam entries, stock, order aur kaam mit jayenge. Pehle backup file le lein.'}</p><div class="row"><button class="btn warn" data-act="wipe-yes">Haan, mitayein</button><button class="btn ghost" data-act="close">Nahi</button></div>`);
    else if (act === 'wipe-yes') { if (demo) return stopDemo(); closeSheet(); for (const c of E.COLLS) for (const r of real.list(c)) real.remove(c, r.id); msgs = []; renderChat(); toast('Data mita diya'); }
    else if (act === 'demo') startDemo();
    else if (act === 'demo-off') stopDemo();
    else if (act === 'toast-undo') { if (toastUndo) toastUndo.store.undo(toastUndo.journal); $('#toast').hidden = true; toastUndo = null; }
    else if (act === 'undo') { const m = msgs[Number(b.dataset.i)]; if (m && !m.undone) { for (let i = m.journals.length - 1; i >= 0; i--) m.store.undo(m.journals[i]); m.undone = true; renderChat(); } }
    else if (act === 'advice') {
      const [from, to, label] = range();
      b.disabled = true; ui.advice = 'Soch raha hoon...'; $('#advice').textContent = ui.advice;
      const show = t => { ui.advice = t; const el = $('#advice'); if (el) el.textContent = t; };
      AI.advice(sample, s, from, to, label, show).then(show, e => show(e && e.code === 'rate_limited' ? 'AI ki limit aa gayi. Thori der baad try karein.' : 'Mashwara abhi nahi mil saka. Dobara try karein.')).finally(() => { b.disabled = false; render(); });
    } else if (act === 'mic') toggleMic();
  });

  document.addEventListener('submit', ev => {
    ev.preventDefault();
    const f = ev.target, s = S(), v = id => { const el = $('#' + id); return el ? el.value.trim() : ''; };
    try {
      if (f.id === 'composer') { if (busy) { if (abort) abort.abort(); return; } const t = v('say'); $('#say').value = ''; grow(); send(t); }
      else if (f.id === 'f-todo') { const t = v('todo-in'); if (!t) return; $('#todo-in').value = ''; s.todo({ text: t }); }
      else if (f.id === 'f-order') {
        const t = v('order-in'); if (!t) return;
        const m = t.match(/^(\d+(?:\.\d+)?)\s*(kg|kilo|packet|peti|carton|bori|darjan|liter|piece|bottle|dabba)?\s+(.+)$/i);
        $('#order-in').value = '';
        s.order(m ? { name: m[3], qty: Number(m[1]), unit: (m[2] || '').toLowerCase().replace('kilo', 'kg') } : { name: t });
      } else if (f.id === 'f-entry') {
        const amount = number(v('e-amt'), 'Raqam');
        const qty = Number(number(v('e-qty'), 'Miqdaar'));
        const { journal } = s.batch(() => s.addEntry({ type: f.dataset.type, amount, party: v('e-party'), item: v('e-item'), qty, unit: (s.findProduct(v('e-item')) || {}).unit, note: v('e-note'), date: v('e-date') }));
        closeSheet(); toast(`${E.TYPES[f.dataset.type].label}: ${money(amount)} save ho gaya`, journal);
      } else if (f.id === 'f-phone') { s.saveParty({ name: f.dataset.name, phone: v('phone') }); $('#phone').blur(); toast('Number save ho gaya'); partySheet(f.dataset.name); }
      else if (f.id === 'f-product') {
        const old = f.dataset.id ? s.get('products', f.dataset.id) : null;
        const qty = number(v('p-qty'), 'Stock');
        s.stock({ name: v('p-name'), action: qty === '' ? 'none' : 'set', qty, unit: v('p-unit'), price: number(v('p-price'), 'Rate') || 0, min: number(v('p-min'), 'Kam ki had') || 0, reunit: true });
        closeSheet(); toast(old ? 'Cheez update ho gayi' : 'Cheez add ho gayi');
      } else if (f.id === 'f-settings') { saveSettings({ shop: v('s-shop'), owner: v('s-owner'), aiOn: v('s-ai') === '1', lang: $('#s-lang').value }); langFailed = false; closeSheet(); toast('Settings save ho gayi'); }
    } catch (e) { toast(e.message); }
  });

  document.addEventListener('input', ev => {
    const el = ev.target;
    if (el.id === 'say') grow();
    else if (el.id === 'q') { ui.q = el.value; const k = $('#khata-rows'), st = $('#stock-rows'); if (k) k.innerHTML = khataRows(); if (st) st.innerHTML = stockRows(); }
    else if (el.id === 'g-open' || el.id === 'g-count') galla();
    else if (el.classList.contains('b-item')) { const p = S().findProduct(el.value); const rate = el.closest('.billrow').querySelector('.b-rate'); if (p && p.price && !rate.value) rate.value = p.price; billTotal(); }
    else if (el.classList.contains('b-qty') || el.classList.contains('b-rate')) billTotal();
  });
  document.addEventListener('change', ev => {
    const el = ev.target;
    if (el.id === 'day' && el.value) { ui.day = el.value; ui.advice = ''; render(); }
    else if (el.id === 'month' && el.value) { ui.month = el.value; ui.advice = ''; render(); }
    else if (el.id === 'photo' && el.files[0]) { scanFile(el.files[0]); el.value = ''; }
    else if (el.id === 'restore' && el.files[0]) {
      const file = el.files[0]; el.value = '';
      file.text().then(t => {
        const o = JSON.parse(t);
        if (!o || o.app !== 'karobar-ai' || !o.state) throw new Error('bad');
        const { added, bad } = E.restore(real, o.state);
        const st = o.state.settings || {};
        if (!real.s.settings.shop && typeof st.shop === 'string' && st.shop) saveSettings({ shop: st.shop, owner: String(st.owner || '') });
        closeSheet(); toast(`Backup se ${added} records wapas aa gaye${bad ? `, ${bad} kharab thay` : ''}`);
      }).catch(() => toast('Ye Karobar AI ki backup file nahi hai.'));
    }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') closeSheet();
    if (ev.key === 'Enter' && !ev.shiftKey && ev.target.id === 'say') { ev.preventDefault(); if (!busy) $('#composer').requestSubmit(); }
  });

  let today = E.ymd();
  function newDay() {
    const now = E.ymd();
    if (now === today) return;
    if (ui.day === today) ui.day = now;
    if (ui.month === today.slice(0, 7)) ui.month = now.slice(0, 7);
    today = now; refresh();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); else newDay(); });
  window.addEventListener('pagehide', saveNow);
  window.addEventListener('storage', e => {
    if (e.key !== LS || !e.newValue) return;
    try {
      const o = JSON.parse(e.newValue);
      if (o && o.state && (o.uid || '') === (cloud.uid || cachedUid) && E.merge(real.s, o.state)) refresh();
    } catch (x) { /* ignore a half written copy */ }
  });

  /* ---------- start ---------- */
  $('#gear').innerHTML = icon('gear');
  $('#cam').innerHTML = icon('cam');
  $('#mic').innerHTML = icon('mic');
  $('#mic').dataset.act = 'mic';
  $('#suggest').innerHTML = ['Aaj ki report', 'Kis kis ka udhaar hai?', 'Kya mangwana hai?', 'Is mahine ki report', 'Dukaan ke liye mashwara do'].map(x => `<button type="button" data-act="say" data-text="${esc(x)}">${esc(x)}</button>`).join('');
  loadLocal();
  /* ask the browser not to throw the khata away when space runs low */
  if (!window.claude && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  render();
  if (damaged) toast('Purana data parha nahi gaya. Uski copy mehfooz rakhi hai, mitayein mat.');
  renderChat();
  initCloud();
  initCapabilities();
})();
