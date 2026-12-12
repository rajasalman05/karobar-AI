/* Karobar AI core: records, hisaab and the built-in Roman Urdu engine.
   Pure logic, no DOM, so it can be tested in Node and reused on a server. */
(function (root, factory) {
  const E = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = E;
  else root.KE = E;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPES = {
    sale:        { label: 'Naqad sale',       cash: 1,  cust: 0,  sup: 0 },
    udhaar:      { label: 'Udhaar diya',      cash: 0,  cust: 1,  sup: 0 },
    wasooli:     { label: 'Wasooli',          cash: 1,  cust: -1, sup: 0 },
    kharcha:     { label: 'Kharcha',          cash: -1, cust: 0,  sup: 0 },
    kharid:      { label: 'Maal kharida',     cash: -1, cust: 0,  sup: 0 },
    udhaar_liya: { label: 'Udhaar maal liya', cash: 0,  cust: 0,  sup: 1 },
    adaigi:      { label: 'Supplier ko diya', cash: -1, cust: 0,  sup: -1 },
  };
  const COLLS = ['entries', 'products', 'orders', 'todos', 'parties'];

  /* ---------- small helpers ---------- */
  const pad = n => String(n).padStart(2, '0');
  const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  let lastStamp = 0;
  const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1));
  const round = n => Math.round((Number(n) || 0) * 100) / 100;
  const money = n => (n < 0 ? '-' : '') + 'Rs ' + Math.abs(round(n)).toLocaleString('en-US');
  const isDate = s => {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return !!m && ymd(new Date(+m[1], m[2] - 1, +m[3])) === m[0];
  };
  /* units that can be converted into each other; anything else must match exactly */
  const UNIT_SIZE = { kg: ['weight', 1000], gram: ['weight', 1], darjan: ['count', 12], piece: ['count', 1] };
  function convert(qty, from, to) {
    if (!from || !to || from === to) return qty;
    const a = UNIT_SIZE[from], b = UNIT_SIZE[to];
    return a && b && a[0] === b[0] ? Math.round(qty * a[1] / b[1] * 10000) / 10000 : null;
  }

  const HONOR = new Set(['bhai', 'bhaijan', 'sahab', 'saab', 'sahib', 'sb', 'ji', 'jee', 'baji', 'uncle', 'aunty']);
  function keyOf(s) {
    const t = String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const core = t.filter(w => !HONOR.has(w));
    return (core.length ? core : t).join(' ');
  }
  const ITEM_SYN = { chini: 'cheeni', cheni: 'cheeni', sugar: 'cheeni', shakar: 'cheeni', ata: 'atta', aata: 'atta', aatta: 'atta', flour: 'atta', chaawal: 'chawal', rice: 'chawal', oil: 'tel', dudh: 'doodh', milk: 'doodh', ande: 'anday', anda: 'anday', eggs: 'anday', soap: 'sabun', saabun: 'sabun', salt: 'namak', dal: 'daal' };
  const itemKey = s => keyOf(s).split(' ').map(w => ITEM_SYN[w] || w).join(' ');
  const title = s => String(s || '').trim().replace(/\s+/g, ' ').slice(0, 60).replace(/(^|\s)(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase());

  function emptyState() {
    return { entries: [], products: [], orders: [], todos: [], parties: [], settings: { m: 0, shop: '', owner: '', aiOn: true, lang: 'ur' } };
  }

  /* ---------- store ---------- */
  class Store {
    constructor(state, onChange) {
      this.s = state || emptyState();
      this.onChange = onChange || (() => {});
      this.journal = null;
    }
    list(c) { return this.s[c].filter(r => !r.del); }
    get(c, id) { return this.s[c].find(r => r.id === id && !r.del) || null; }
    put(c, rec) {
      const arr = this.s[c];
      const i = arr.findIndex(r => r.id === rec.id);
      const prev = i >= 0 ? arr[i] : null;
      const next = Object.assign({}, rec, { m: stamp() });
      if (this.journal) this.journal.push({ c, id: rec.id, prev, next });
      if (i >= 0) arr[i] = next; else arr.push(next);
      this.onChange(c, next);
      return next;
    }
    remove(c, id) { const r = this.get(c, id); if (r) this.put(c, Object.assign({}, r, { del: true })); }
    batch(fn) {
      const outer = this.journal;
      const j = [];
      this.journal = j;
      try { return { result: fn(), journal: j }; }
      finally { this.journal = outer; if (outer) outer.push(...j); }
    }
    undo(journal) {
      /* stock of entries made here and deleted since was already returned by deleteEntry */
      const returned = [];
      for (const { c, id, prev } of journal) {
        if (c !== 'entries' || prev) continue;
        const e = this.s.entries.find(r => r.id === id);
        if (e && e.del) returned.push(...(e.stk || []).map(x => Object.assign({}, x)));
      }
      for (let i = journal.length - 1; i >= 0; i--) {
        const { c, id, prev, next } = journal[i];
        const cur = this.s[c].find(r => r.id === id);
        if (!cur) continue;
        if (c === 'products' && prev) {
          /* take back only this change, so later stock movements survive */
          let change = round(next.qty - prev.qty);
          const at = returned.findIndex(x => x.pid === id && x.delta === change);
          if (at >= 0) { returned.splice(at, 1); change = 0; }
          const back = Object.assign({}, cur, { qty: Math.max(0, round(cur.qty - change)), del: prev.del });
          if (next.price !== prev.price) back.price = prev.price;
          if (next.min !== prev.min) back.min = prev.min;
          this.put(c, back);
        } else {
          this.put(c, prev ? Object.assign({}, prev, { del: !!prev.del }) : Object.assign({}, cur, { del: true }));
        }
      }
    }

    findProduct(name) { const k = itemKey(name); return k ? this.list('products').find(p => itemKey(p.name) === k) || null : null; }
    findParty(name) { const k = keyOf(name); return k ? this.list('parties').find(p => keyOf(p.name) === k) || null : null; }

    saveParty({ name, phone, kind }) {
      const ex = this.findParty(name);
      if (ex) return this.put('parties', Object.assign({}, ex, phone != null ? { phone: String(phone) } : {}, kind ? { kind } : {}));
      const n = title(name);
      if (!n) throw new Error('Naam batayein');
      return this.put('parties', { id: uid(), name: n, phone: phone ? String(phone) : '', kind: kind || 'customer' });
    }

    addEntry(f) {
      const t = TYPES[f.type];
      if (!t) throw new Error('Entry ki qisam samajh nahi aayi');
      const amount = round(f.amount);
      if (!(amount > 0) || amount > 1e10) throw new Error('Raqam (amount) batayein');
      let party = f.party ? title(f.party) : '';
      if ((t.cust || t.sup) && !party) throw new Error('Kis ka naam likhun?');
      return this.batch(() => {
        if (party) {
          const ex = this.findParty(party);
          party = ex ? ex.name : this.saveParty({ name: party, kind: t.sup ? 'supplier' : 'customer' }).name;
        }
        const lines = Array.isArray(f.lines) && f.lines.length ? f.lines
          : (f.item && Number(f.qty) > 0 ? [{ name: f.item, qty: f.qty, unit: f.unit }] : []);
        const dir = (f.type === 'sale' || f.type === 'udhaar') ? -1 : (f.type === 'kharid' || f.type === 'udhaar_liya') ? 1 : 0;
        const stk = [], skipped = [];
        if (dir) for (const l of lines) {
          const q = Number(l.qty);
          if (!(q > 0) || !l.name) continue;
          const p = this.findProduct(l.name);
          if (!p && dir < 0) continue;
          if (p && p.qty && convert(q, l.unit, p.unit) === null) { skipped.push(p.name); continue; }
          const before = p ? p.qty : 0;
          const after = this.stock({ name: l.name, action: dir > 0 ? 'add' : 'remove', qty: q, unit: l.unit });
          stk.push({ pid: after.id, delta: round(after.qty - before) });
        }
        return this.put('entries', {
          id: uid(), d: isDate(f.date) ? f.date : ymd(), t: Date.now(), type: f.type, amount, party,
          item: f.item ? title(f.item) : '', qty: Number(f.qty) > 0 ? Number(f.qty) : 0, unit: f.unit || '',
          note: String(f.note || '').slice(0, 200), lines: lines.map(l => ({ name: title(l.name), qty: Number(l.qty) || 0, unit: l.unit || '', rate: Number(l.rate) || 0 })), stk, ...(skipped.length ? { skipped } : {}),
        });
      }).result;
    }

    deleteEntry(id) {
      const e = this.get('entries', id);
      if (!e) return [];
      return this.batch(() => {
        for (const s of e.stk || []) {
          const p = this.get('products', s.pid);
          if (p) this.put('products', Object.assign({}, p, { qty: Math.max(0, round(p.qty - s.delta)) }));
        }
        this.remove('entries', id);
      }).journal;
    }

    stock({ name, action, qty, unit, min, price, reunit }) {
      const nm = title(name);
      if (!nm) throw new Error('Cheez ka naam batayein');
      return this.batch(() => {
        const ex = this.findProduct(nm);
        const base = ex || { id: uid(), name: nm, qty: 0, unit: unit || '', min: 0, price: 0 };
        const next = Object.assign({}, base);
        let q = Math.max(0, Number(qty) || 0);
        const counts = action === 'add' || action === 'remove' || action === 'set';
        let perUnit = 1;
        if (unit && unit !== base.unit && (reunit || !base.unit || action === 'none')) next.unit = unit;
        else if (unit && unit !== base.unit && (counts || action === 'price')) {
          const c = convert(1, unit, base.unit);
          if (c !== null) { q = round(q * c); perUnit = c; }
          else if (!base.qty && action !== 'remove') next.unit = unit;
          else throw new Error(`${base.name} ka stock ${base.unit} mein hai, ${unit} se hisaab nahi lagta. ${base.unit} mein likhein.`);
        }
        if (min != null && min !== '') next.min = Math.max(0, Number(min) || 0);
        if (price != null && price !== '') next.price = round(Math.max(0, Number(price) || 0) / perUnit);
        if (action === 'add') next.qty = round(base.qty + q);
        else if (action === 'remove') next.qty = Math.max(0, round(base.qty - q));
        else if (action === 'set') next.qty = q;
        else if (action === 'finished') next.qty = 0;
        const p = this.put('products', next);
        const ranLow = action === 'remove' && p.min > 0 && p.qty <= p.min;
        if (action === 'finished' || action === 'low' || ranLow) this.order({ name: p.name, unit: p.unit });
        if (action === 'add' && q > 0) {
          for (const o of this.list('orders')) if (!o.done && itemKey(o.name) === itemKey(p.name)) this.put('orders', Object.assign({}, o, { done: true }));
        }
        return p;
      }).result;
    }

    order({ name, qty, unit }) {
      const nm = title(name);
      if (!nm) throw new Error('Kya mangwana hai?');
      const ex = this.list('orders').find(o => !o.done && itemKey(o.name) === itemKey(nm));
      const q = Number(qty) > 0 ? Number(qty) : 0;
      if (ex) return (q && q !== ex.qty) || (unit && unit !== ex.unit) ? this.put('orders', Object.assign({}, ex, { qty: q || ex.qty, unit: unit || ex.unit })) : ex;
      return this.put('orders', { id: uid(), name: nm, qty: q, unit: unit || '', done: false, d: ymd() });
    }

    todo({ text, due }) {
      const tx = String(text || '').trim().slice(0, 200);
      if (!tx) throw new Error('Kaam likhein');
      return this.put('todos', { id: uid(), text: tx.charAt(0).toUpperCase() + tx.slice(1), due: isDate(due) ? due : '', done: false, t: Date.now() });
    }
  }

  /* ---------- hisaab ---------- */
  function totals(entries, from, to) {
    const r = { sale: 0, udhaar: 0, wasooli: 0, kharcha: 0, kharid: 0, udhaar_liya: 0, adaigi: 0, count: 0 };
    for (const e of entries) {
      if (e.del || (from && e.d < from) || (to && e.d > to) || !TYPES[e.type]) continue;
      r[e.type] = round(r[e.type] + e.amount);
      r.count++;
    }
    r.cashIn = round(r.sale + r.wasooli);
    r.cashOut = round(r.kharcha + r.kharid + r.adaigi);
    r.galla = round(r.cashIn - r.cashOut);
    r.karobar = round(r.sale + r.udhaar);
    r.bachat = round(r.karobar - r.kharid - r.udhaar_liya - r.kharcha);
    return r;
  }

  function balances(entries) {
    const cust = new Map(), sup = new Map();
    const add = (map, e, v) => {
      const k = keyOf(e.party);
      const x = map.get(k) || { key: k, name: e.party, bal: 0, last: '' };
      x.bal = round(x.bal + v);
      if (e.d > x.last) x.last = e.d;
      map.set(k, x);
    };
    for (const e of entries) {
      const t = TYPES[e.type];
      if (e.del || !t || !e.party) continue;
      if (t.cust) add(cust, e, t.cust * e.amount);
      if (t.sup) add(sup, e, t.sup * e.amount);
    }
    const sorted = m => [...m.values()].sort((a, b) => b.bal - a.bal);
    const c = sorted(cust), s = sorted(sup);
    return {
      cust: c, sup: s,
      lene: round(c.reduce((a, x) => a + Math.max(0, x.bal), 0)),
      dene: round(s.reduce((a, x) => a + Math.max(0, x.bal), 0)),
    };
  }

  const lowStock = products => products.filter(p => !p.del && p.qty <= (p.min || 0));

  function topItems(entries, from, to, n = 5) {
    const m = new Map();
    for (const e of entries) {
      if (e.del || (e.type !== 'sale' && e.type !== 'udhaar') || (from && e.d < from) || (to && e.d > to)) continue;
      for (const l of e.lines || []) {
        const k = itemKey(l.name) + '|' + (l.unit || '');
        const x = m.get(k) || { name: l.name, unit: l.unit || '', qty: 0 };
        x.qty = round(x.qty + l.qty);
        m.set(k, x);
      }
    }
    return [...m.values()].sort((a, b) => b.qty - a.qty).slice(0, n);
  }

  function reportText(store, from, to, heading) {
    const t = totals(store.s.entries, from, to);
    const b = balances(store.s.entries);
    const orders = store.list('orders').filter(o => !o.done);
    const shop = store.s.settings.shop;
    return [
      (shop ? shop + ' - ' : '') + heading,
      'Naqad sale: ' + money(t.sale),
      'Udhaar diya: ' + money(t.udhaar),
      'Wasooli: ' + money(t.wasooli),
      'Kharcha: ' + money(t.kharcha),
      'Maal kharida (naqad): ' + money(t.kharid),
      'Supplier ko diya: ' + money(t.adaigi),
      'Galla (aaya - gaya): ' + money(t.galla),
      'Andazan bachat: ' + money(t.bachat),
      'Kul lene hain: ' + money(b.lene) + ' | Kul dene hain: ' + money(b.dene),
      orders.length ? 'Mangwana hai: ' + orders.map(o => o.name + (o.qty ? ` ${o.qty} ${o.unit}`.trimEnd() : '')).join(', ') : '',
    ].filter(Boolean).join('\n');
  }

  /* ---------- Roman Urdu engine ---------- */
  const UNITS = { kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', gram: 'gram', grams: 'gram', g: 'gram', liter: 'liter', liters: 'liter', litre: 'liter', ltr: 'liter', packet: 'packet', packets: 'packet', pkt: 'packet', pack: 'packet', darjan: 'darjan', dozen: 'darjan', bori: 'bori', borian: 'bori', bag: 'bori', bags: 'bori', peti: 'peti', petian: 'peti', carton: 'carton', cartons: 'carton', karton: 'carton', bottle: 'bottle', bottles: 'bottle', botal: 'bottle', piece: 'piece', pieces: 'piece', pcs: 'piece', adad: 'piece', dana: 'piece', daane: 'piece', dabba: 'dabba', dabbay: 'dabba', dabbe: 'dabba', box: 'dabba' };
  const WORDNUM = { ek: 1, aik: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chay: 6, che: 6, chhe: 6, saat: 7, aath: 8, ath: 8, nau: 9, das: 10, dus: 10, gyara: 11, gyarah: 11, bara: 12, barah: 12, tera: 13, choda: 14, chodah: 14, pandra: 15, pandrah: 15, sola: 16, satra: 17, athara: 18, unees: 19, bees: 20, bis: 20, pachees: 25, pachis: 25, tees: 30, tis: 30, paintees: 35, chalees: 40, chalis: 40, paintalees: 45, pachas: 50, pachaas: 50, pachpan: 55, saath: 60, sattar: 70, pichattar: 75, assi: 80, pachasi: 85, nabbe: 90, nawe: 90 };
  const NEEDS_CONTEXT = new Set(['ek', 'aik', 'do', 'saath', 'bara', 'tera', 'chay', 'tin', 'bis', 'tis', 'ath']);
  const MULT = { sau: 100, so: 100, hazar: 1000, hazaar: 1000, hzar: 1000, thousand: 1000, lakh: 100000, lac: 100000 };
  const FIXED = { dedh: 1.5, derh: 1.5, dhai: 2.5, dhaai: 2.5, adhai: 2.5, aadha: 0.5, adha: 0.5, aadhi: 0.5, adhi: 0.5 };
  const MODS = { sawa: 0.25, sadhe: 0.5, saadhe: 0.5, saade: 0.5, saray: 0.5, sare: 0.5, paune: -0.25, pone: -0.25 };

  /* 1,500 and 1,00,000 are one number */
  const ungroup = s => s.replace(/\b\d{1,3}(?:,\d{2,3})*,\d{3}\b/g, m => m.replace(/,/g, ''));

  function normalize(s) {
    let t = ' ' + ungroup(String(s).toLowerCase()) + ' ';
    t = t.replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[०-९]/g, d => '०१२३४५६७८९'.indexOf(d));
    t = t.replace(/\/-/g, ' ').replace(/₨|\bpkr\b|\brs\.?(?=\s|\d)/g, ' rupay ');
    t = t.replace(/(\d+(?:\.\d+)?)\s*k\b/g, (m, n) => String(Number(n) * 1000));
    t = t.replace(/(\d)(?=(kg|kilo|gram|g|ltr|litre|liter|pkt|packet|pcs|so|sau|hazar|hazaar|lakh|rupay|rupees|ka|ki|ke)\b)/g, '$1 ');
    t = t.replace(/\.(?!\d)/g, ' ').replace(/[?!:"'’(),\-–—]/g, ' ').replace(/\s+/g, ' ');
    const R = [
      [/ (ke|k|kay) (liye|liay|lye) /g, ' wastay '],
      [/ (udhar|udhaar|udhhar|udar|udaar|udhr) /g, ' udhaar '],
      [/ (khtm|khatm|khatam|khattam|katam|khtam) /g, ' khatam '],
      [/ (hisab|hisaab|hesab) /g, ' hisaab '],
      [/ (wapis|wapas|waapis|wapsi) /g, ' wapas '],
      [/ (diya|diye|diay|dia|diyay|dye|di|dedia|dediya|dediye|dedie) /g, ' diya '],
      [/ (liya|liye|lia|liay|liyay|leliya|lelia|leliye|li) /g, ' liya '],
      [/ (mein|main|mai|me) /g, ' mein '],
      [/ (rupaye|rupees|rupee|rupya|rupiya|rupe|rupaya|rupia|rupye) /g, ' rupay '],
      [/ (he|h|hy|hay) /g, ' hai '],
      [/ (gya|gaya|giya) /g, ' gaya '],
      [/ (gyi|gayi|gai) /g, ' gayi '],
      [/ (k|kay) /g, ' ke '],
      [/ nay /g, ' ne '],
      [/ (sy|say) /g, ' se '],
      [/ aj /g, ' aaj '],
      [/ (hoi|huwi|huva|hova) /g, ' hui '],
      [/ (nahin|nhi|nahii|nahe|nae) /g, ' nahi '],
      [/ (lotaye|lotaya|lautaye|lautaya|lautae|lota diye|lauta diye) /g, ' wapas diya '],
    ];
    for (const [re, to] of R) { t = t.replace(re, to); t = t.replace(re, to); }
    return t.trim();
  }

  function numerize(tok) {
    const out = [];
    let i = 0;
    const isNum = w => /^\d+(\.\d+)?$/.test(w);
    while (i < tok.length) {
      let j = i, total = 0, cur = null, mod = 0, used = false;
      while (j < tok.length) {
        const w = tok[j], next = tok[j + 1];
        if (isNum(w)) { if (cur !== null) break; cur = Number(w); }
        else if ((w === 'pao' || w === 'paao') && (next === 'kg' || next === 'kilo')) { if (cur !== null) break; cur = 0.25; }
        else if (w in FIXED) { if (cur !== null) break; cur = FIXED[w]; }
        else if (w in MODS && (next in WORDNUM || next in MULT || isNum(next || ''))) { mod = MODS[w]; }
        else if (w in WORDNUM) {
          const ok = !NEEDS_CONTEXT.has(w) || total > 0 || next in MULT || next in UNITS || next === 'rupay';
          if (!ok || cur !== null || (w === 'saath' && tok[j - 1] === 'ke')) break;
          cur = WORDNUM[w];
        } else if (w in MULT) {
          if (cur === null && (w === 'so' || (total > 0 && !mod))) break;
          total += ((cur === null ? 1 : cur) + mod) * MULT[w];
          cur = null; mod = 0;
        } else break;
        used = true;
        j++;
      }
      if (used) {
        if (cur !== null) total += cur + mod;
        else if (mod && !total) total = 1 + mod;
        out.push(String(round(total)));
        i = j;
      } else { out.push(tok[i]); i++; }
    }
    return out;
  }

  const set = s => new Set(s.split(' '));
  const STOP = set('aaj kal parson parso abhi phir hai hain ho hoga hogaya hogayi gaya gayi gaye tha thi thay the ka ki ke ko ne se mein par pe bhi wala wali walay rupay hua hui huay huye kar karo karna karni karne kardo karen karein kia kiya kiye do de dedo likh likho likhna likhdo add stock maal dukaan shop mera meri mere hamara hamari yar yaar please plz zara sir kuch thora thoda bilkul sara saara le naya nayi order list mangwana mangwani mangwane mangwao mangao mangana mangani mangwa mangwado mangwalo mangwaya lana lani lane lao lekar leke aana aaya aayi aaye aya ayi aye khatam kam reh raha rahi rahe bacha bachi becha bechi beche bechay bech bika biki bike bikri sale sold udhaar diya liya kharcha kharch khareeda khareedi khareede kharida kharidi kharide khareed kharid payment adaigi ada wasool wasooli wapas jama total mila mile mili mil paisay paise amount hisaab khata khate baqaya balance karwaya karwaye karaya karaye karwa naqad cash rakh rakha rakho daalo dalo chahiye chahye bata batao wastay mene maine hum humne mujhe isko usko ye yeh wo woh is us nai rate price qeemat keemat daam uthaya bheja bheje chukaya chukaye transfer paid pay recover barha badha dena dene lena lene hone wali pad gaya supplier suppliers grahak customer sab kis kaun kon kitna kitni kitne kya kul report batao dikhao');
  const SELF = set('mein maine mene hum humne apne');
  const nameTok = w => w && !STOP.has(w) && !SELF.has(w) && !(w in UNITS) && !/^\d/.test(w) && w !== 'aur' && w !== 'or';

  function extract(tok) {
    let qty = null, unit = '';
    const nums = [];
    for (let i = 0; i < tok.length; i++) {
      if (!/^\d+(\.\d+)?$/.test(tok[i])) continue;
      const v = Number(tok[i]), nx = tok[i + 1];
      if (nx in UNITS && qty === null) { qty = v; unit = UNITS[nx]; i++; }
      else if (nx === 'gaz' || nx === 'din' || nx === 'baje') { continue; }
      else nums.push({ v, tagged: nx === 'rupay' || nx === 'ka' || nx === 'ki' || nx === 'ke' || tok[i - 1] === 'rupay' });
    }
    let amount = null;
    if (nums.length) {
      const tagged = nums.find(n => n.tagged);
      amount = tagged ? tagged.v : Math.max(...nums.map(n => n.v));
    }
    let count = null;
    if (nums.length === 2 && qty === null) {
      const other = nums.find(n => n.v !== amount);
      if (other && other.v < amount) count = other.v;
    }
    return { qty, unit, amount, count, nums };
  }

  function nameBefore(tok, markers) {
    for (const m of markers) {
      for (let i = 0; i < tok.length; i++) {
        if (tok[i] !== m) continue;
        const got = [];
        for (let j = i - 1; j >= 0 && got.length < 3 && nameTok(tok[j]); j--) got.unshift(tok[j]);
        if (got.length) return got.join(' ');
      }
    }
    return '';
  }

  function matchKnown(s, parties) {
    let best = '';
    for (const p of parties || []) {
      const k = keyOf(p.name);
      if (!k) continue;
      const hit = s.includes(' ' + k + ' ') || s.includes(' ' + p.name.toLowerCase() + ' ');
      if (hit && k.length > keyOf(best).length) best = p.name;
    }
    return best;
  }

  function parseClause(raw, ctx) {
    const tok = numerize(normalize(raw).split(' ').filter(Boolean));
    if (!tok.length) return [];
    const s = ' ' + tok.join(' ') + ' ';
    const has = re => re.test(s);
    const ex = extract(tok);
    const today = ctx.today || ymd();
    const known = matchKnown(s, ctx.parties);
    const past = has(/ kal /) ? addDays(today, -1) : has(/ (parson|parso) /) ? addDays(today, -2) : today;
    const words = drop => tok.filter(w => !/^\d/.test(w) && !(w in UNITS) && (!STOP.has(w) || w === 'aur' || w === 'or') && !(drop || []).includes(w));
    const items = drop => words(drop).join(' ').split(/(?:^| )(?:aur|or|and)(?: |$)/).map(x => x.trim()).filter(Boolean).map(title);
    const nameToks = n => (n ? n.toLowerCase().split(' ') : []);
    const itemFor = name => words(nameToks(name)).filter(w => w !== 'aur' && w !== 'or' && !HONOR.has(w)).join(' ');
    const entry = (type, extra) => [Object.assign({ op: 'entry', type, amount: ex.amount, date: past }, extra)];
    const goods = name => {
      const item = itemFor(name);
      const q = ex.qty !== null ? ex.qty : ex.count;
      return item && q ? { item: title(item), qty: q, unit: ex.unit } : item ? { note: item } : {};
    };
    const bigNums = ex.nums.filter(n => n.v >= 20).length;

    /* questions */
    const asks = /\?|؟/.test(raw) || has(/ (kitna|kitni|kitne|kitnay|kaun|kon|kis|kya|batao|bataen|batayein|bataein|dikhao|dikhayein|dikha|report) /) || (has(/ list /) && !has(/ (add|daalo|dalo|likho|likh|mein) /));
    if (asks && ex.amount === null) {
      const who = known || nameBefore(tok, ['ka', 'ki', 'ke', 'par', 'pe', 'se', 'ko', 'ne']);
      const general = has(/ (aaj|sale|report|mahine|mahina|month|kharcha|galla|sab|kis|kaun|kon|total|kul) /);
      if (who && has(/ (udhaar|hisaab|baqaya|balance|khata|dena|dene|lena|lene|paisay|paise) /) && (known || !general)) return [{ op: 'query', q: 'balance', party: who }];
      if (has(/ (supplier|suppliers|dene|dena) /)) return [{ op: 'query', q: 'supplierList' }];
      if (has(/ (udhaar|baqaya|lene|lena) /)) return [{ op: 'query', q: 'udhaarList' }];
      if (has(/ (khatam|mangwana|mangwani|order|kam|lana) /)) return [{ op: 'query', q: 'orderList' }];
      if (has(/ stock /)) return [{ op: 'query', q: 'stock' }];
      if (has(/ (mahine|mahina|maheene|month|monthly|mahana) /)) return [{ op: 'query', q: 'month' }];
      if (has(/ (kaam|tasks) /)) return [{ op: 'query', q: 'todos' }];
      if (has(/ (aaj|kal|sale|report|hisaab|kharcha|galla|kamai|munafa|bachat) /)) return [{ op: 'query', q: 'day', date: past }];
      if (known) return [{ op: 'query', q: 'balance', party: known }];
      return [];
    }
    if (asks) return [];

    /* reminders */
    if (has(/^ (yaad|kaam|reminder) /) || has(/ yaad (dila|dilana|dilao|dilaana|rakhna|karwana|karana|karwa) /)) {
      const text = raw.replace(/^\s*(kaam|reminder)\s*[:\-]?\s*/i, '').replace(/\byaad\s+(dilana|dilaana|dilao|dila\s*dena|dila|rakhna|karwana|karana)(\s+(hai|ke|k))?\b/i, '').trim();
      return [{ op: 'todo', text: text || raw.trim(), due: has(/ kal /) ? addDays(today, 1) : has(/ (parson|parso) /) ? addDays(today, 2) : '' }];
    }

    /* never write down what did not happen: "nahi", a delete request, a promise or a request */
    if (has(/ (nahi|mat|delete|mitao|mita|hatao|hata|cancel|galti) /)) return [];
    if (ex.amount !== null && (has(/ (dunga|doonga|dungi|dega|degi|denge|dengay|lunga|lungi|lega|legi|lenge|manga|maanga|mang|maang|mangta|mangti) /) || has(/ (dena|dene|lena|lene) (hai|hain) /))) return [];

    /* "Ali ne sab paise de diye" */
    if (ex.amount === null && has(/ (sab|sara|saara|poora|pura|poore|pure) /) && has(/ ne /) && has(/ (diya|wapas|jama|ada|chukaya|chukaye) /)) {
      const party = known || nameBefore(tok, ['ne']);
      return party ? [{ op: 'settle', party, date: past }] : [];
    }

    /* stock finished or running low */
    if (has(/ khatam (hone|ho raha|ho rahi|ho rahe) /)) return items().map(name => ({ op: 'stock', action: 'low', name }));
    if (has(/ khatam /) && !has(/ (udhaar|hisaab|khata) /)) return items().map(name => ({ op: 'stock', action: 'finished', name }));
    if (has(/ kam (hai|hain|reh|ho|par|pad|hone|bacha|bachi) /) && ex.amount === null) return items().map(name => ({ op: 'stock', action: 'low', name }));

    /* things to order */
    if (has(/ (mangwana|mangwani|mangwane|mangwao|mangao|mangana|mangani|mangwa|mangwado|mangwalo|chahiye|chahye) /) || has(/ (lana|lani|lane|lao) /) || has(/ order (karna|karni|list|mein|do|karo|dena|diya) /) || has(/ order list /)) {
      const names = items();
      const qty = ex.qty !== null ? ex.qty : ex.amount;
      return names.map(name => ({ op: 'order', name, qty: names.length === 1 ? qty : 0, unit: names.length === 1 ? ex.unit : '' }));
    }

    if (bigNums > 1) return []; /* two amounts in one sentence: ask instead of guessing */

    /* price of an item */
    if (has(/ (rate|price|qeemat|keemat|daam) /) && ex.amount !== null) {
      const names = items();
      return names.length === 1 ? [{ op: 'stock', action: 'price', name: names[0], price: ex.amount, unit: ex.unit }] : [];
    }

    /* goods taken on credit from a supplier */
    if (has(/ se /) && has(/ udhaar /) && has(/ (liya|aaya|aayi|uthaya|mangwaya|maal) /) && ex.amount !== null) {
      const party = known || nameBefore(tok, ['se']);
      if (party) return entry('udhaar_liya', Object.assign({ party }, goods(party)));
    }

    /* money coming back from a customer */
    if (ex.amount !== null && (!has(/ udhaar liya /) || has(/ (wapas|wasool|wasooli|jama) /))) {
      /* "Ali ko 500 wapas" means money went out: ask, don't record it as received */
      if (has(/ wapas /) && has(/ ko /) && !has(/ (ne|se) /)) return [];
      let party = '';
      const byNe = nameBefore(tok, ['ne']);
      if (byNe && !has(/ ko /) && has(/ (diya|wapas|jama|ada|bheje|bheja|chukaya|chukaye|transfer|paid|pay) /)) party = byNe;
      if (!party && has(/ se /) && has(/ (wasool|wasooli|mile|mila|mil|liya|aaye|aaya|recover) /) && !has(/ (maal|khareeda|kharida|khareedi) /)) party = nameBefore(tok, ['se']);
      if (!party && has(/ (wasool|wasooli|wapas) /)) party = known || nameBefore(tok, ['se', 'ne', 'ka', 'ki']) || tok.filter(nameTok).slice(0, 2).join(' ');
      if (!party && has(/ jama /)) party = known || nameBefore(tok, ['ne', 'ke', 'ka', 'se']);
      if (party) return entry('wasooli', { party: known || party });
    }

    /* "Ali ke 500 baqi hain, likh lo" */
    if (ex.amount !== null && has(/ (baqi|baqaya) /) && has(/ (likh|likho|likhlo|likhdo) /)) {
      const party = known || nameBefore(tok, ['ke', 'ka', 'ki', 'pe', 'par']);
      return party ? entry('udhaar', { party }) : [];
    }

    /* credit given */
    if (has(/ udhaar /) || has(/ (khate|khata) (mein|par|pe) /)) {
      if (ex.amount === null) return [];
      let party = known || nameBefore(tok, ['ko', 'ne', 'ka', 'ke', 'ki']);
      if (!party) {
        const first = tok.findIndex(nameTok);
        if (first >= 0) party = HONOR.has(tok[first + 1]) ? tok[first] + ' ' + tok[first + 1] : tok[first];
      }
      return party ? entry('udhaar', Object.assign({ party }, goods(party))) : [];
    }

    /* paying a supplier, or a plain "X ko 500 diye" */
    if (ex.amount !== null && has(/ ko /) && has(/ (diya|ada|bheja|bheje|payment|adaigi) /)) {
      const party = known || nameBefore(tok, ['ko']);
      if (party && (known || !/^(bijli|gas|internet|mazdoor|mazdur|mulazim|naukar|chowkidar)( |$)/.test(party))) {
        const sup = has(/ (payment|adaigi|ada|supplier) /) || (ctx.parties || []).some(p => p.kind === 'supplier' && keyOf(p.name) === keyOf(party));
        return entry(sup ? 'adaigi' : 'udhaar', { party });
      }
    }

    const sold = has(/ (sale|bikri|bika|biki|bike|becha|bechi|beche|bechay|bech|sold) /);

    /* expenses */
    const exp = s.match(/ (kharcha|kharch|bill|kiraya|kiraye|rent|tankhwah|tankha|tankhwa|salary|petrol|diesel|transport|rickshaw|mazdoor|mazdur|mulazim|naukar|chowkidar|mazdoori|mazdori|safai|bijli|gas|internet|chai (?:pani|pe|par|wale|ka)) /);
    if (exp && ex.amount !== null && !sold) {
      const note = tok.filter(w => !/^\d/.test(w) && !set('aaj kal ka ki ke ko ne pe par mein hai tha rupay diya liya hua kiya wastay de bhar kar wale wala lagaye lagaya lagay').has(w)).join(' ');
      return entry('kharcha', { note: title(note) });
    }

    /* buying goods */
    if (has(/ (khareeda|khareedi|khareede|kharida|kharidi|kharide|khareed|kharid) /) || has(/ maal (aaya|liya|mangwaya|aya) /)) {
      const party = nameBefore(tok, ['se']);
      if (ex.amount !== null) return entry('kharid', Object.assign({ party }, goods(party)));
      const names = items(nameToks(party));
      return ex.qty !== null && names.length === 1 ? [{ op: 'stock', action: 'add', name: names[0], qty: ex.qty, unit: ex.unit }] : [];
    }

    /* selling */
    if (sold) {
      if (ex.amount !== null) return entry('sale', goods(''));
      const names = items();
      return ex.qty !== null && names.length === 1 ? [{ op: 'sold', name: names[0], qty: ex.qty, unit: ex.unit, date: past }] : [];
    }

    /* stock counting */
    const q = ex.qty !== null ? ex.qty : ex.amount;
    if (q !== null && has(/ (aaya|aayi|aaye|aya|ayi|aye|add|stock|daalo|dalo|rakho|rakha|barha|badha) /)) {
      const names = items();
      const counting = has(/ stock .*(hai|hain) $/) && !has(/ (add|daalo|dalo|aaya|aayi|aaye) /);
      return names.length === 1 ? [{ op: 'stock', action: counting ? 'set' : 'add', name: names[0], qty: q, unit: ex.unit }] : [];
    }

    /* other work to do */
    if (has(/ (karna|karni|karne|bhejna|bhejni|dena|lena|jana|jaana|milna|bulana|poochna) /) || has(/ (call|phone) /)) {
      return [{ op: 'todo', text: raw.trim(), due: has(/ kal /) ? addDays(today, 1) : has(/ (parson|parso) /) ? addDays(today, 2) : '' }];
    }
    return [];
  }

  function parse(text, ctx = {}) {
    const clean = ungroup(String(text || ''));
    const segs = clean.split(/(?:[\n;۔।]+|\.(?!\d))/).map(x => x.trim()).filter(Boolean);
    const actions = [], unknown = [];
    for (const seg of segs) {
      const parts = seg.split(/\s*,\s*|\s+(?:aur|or|phir)\s+/i).filter(Boolean);
      let res = null;
      if (parts.length > 1) {
        const each = parts.map(p => parseClause(p, ctx));
        for (let i = 1; i < each.length; i++) {
          const prev = each[i - 1][0];
          if (each[i].length || !prev || prev.op !== 'entry' || !prev.party) continue;
          const tok = numerize(normalize(parts[i]).split(' ').filter(Boolean));
          const ex = extract(tok);
          const who = nameBefore(tok, ['ko', 'ne', 'ka', 'se']);
          if (who && ex.amount !== null && ex.nums.length === 1) each[i] = [{ op: 'entry', type: prev.type, amount: ex.amount, party: who, date: prev.date }];
        }
        for (let i = each.length - 2; i >= 0; i--) {
          const next = each[i + 1][0];
          if (each[i].length || !next || next.op !== 'entry' || next.type !== 'udhaar') continue;
          const tok = numerize(normalize(parts[i]).split(' ').filter(Boolean));
          const ex = extract(tok);
          const who = nameBefore(tok, ['ko']);
          if (who && ex.amount !== null && ex.nums.length === 1 && !tok.some(w => w === 'nahi')) each[i] = [{ op: 'entry', type: 'udhaar', amount: ex.amount, party: who, date: next.date }];
        }
        if (each.every(a => a.length)) res = each.flat();
      }
      if (!res) res = parseClause(seg, ctx);
      if (res.length) actions.push(...res); else unknown.push(seg);
    }
    return { actions, unknown };
  }

  /* ---------- applying actions and answering ---------- */
  const qtyText = (q, u) => (q ? `${q}${u ? ' ' + u : ''}` : '');

  function balanceLine(store, name) {
    const b = balances(store.s.entries), k = keyOf(name);
    const c = b.cust.find(x => x.key === k), s = b.sup.find(x => x.key === k);
    const out = [];
    if (c) out.push(c.bal > 0 ? `${c.name} se ${money(c.bal)} lene hain.` : c.bal < 0 ? `${c.name} ke ${money(-c.bal)} aap ke paas advance hain.` : `${c.name} ka hisaab barabar hai.`);
    if (s) out.push(s.bal > 0 ? `${s.name} ko ${money(s.bal)} dene hain.` : s.bal < 0 ? `${s.name} ko ${money(-s.bal)} advance diya hua hai.` : `${s.name} ko kuch dena baqi nahi.`);
    return out.join(' ') || `${title(name)} ka koi khata nahi mila.`;
  }

  function answer(store, a, ctx) {
    const today = ctx.today || ymd();
    const b = balances(store.s.entries);
    const list = (arr, head, none) => {
      const open = arr.filter(x => x.bal > 0);
      return open.length ? head + '\n' + open.slice(0, 15).map(x => `${x.name}: ${money(x.bal)}`).join('\n') + (open.length > 15 ? `\n...aur ${open.length - 15}` : '') : none;
    };
    if (a.q === 'balance') return balanceLine(store, a.party);
    if (a.q === 'udhaarList') return list(b.cust, `Kul ${money(b.lene)} lene hain:`, 'Kisi grahak ka udhaar baqi nahi.');
    if (a.q === 'supplierList') return list(b.sup, `Kul ${money(b.dene)} dene hain:`, 'Kisi supplier ko kuch dena nahi.');
    if (a.q === 'orderList') {
      const o = store.list('orders').filter(x => !x.done);
      return o.length ? 'Ye mangwana hai:\n' + o.map(x => x.name + (x.qty ? ' - ' + qtyText(x.qty, x.unit) : '')).join('\n') : 'Order list khali hai.';
    }
    if (a.q === 'stock') {
      const p = store.list('products');
      return p.length ? p.slice(0, 20).map(x => `${x.name}: ${x.qty} ${x.unit}`.trim()).join('\n') : 'Abhi stock mein koi cheez nahi likhi.';
    }
    if (a.q === 'todos') {
      const t = store.list('todos').filter(x => !x.done);
      return t.length ? 'Baqi kaam:\n' + t.map(x => '- ' + x.text).join('\n') : 'Koi kaam baqi nahi.';
    }
    if (a.q === 'month') {
      const m = today.slice(0, 7);
      return reportText(store, m + '-01', m + '-31', 'Is mahine ki report');
    }
    const d = a.date || today;
    return reportText(store, d, d, d === today ? 'Aaj ki report' : d + ' ki report');
  }

  function applyAction(store, a, ctx = {}) {
    if (a.op === 'entry') {
      const e = store.addEntry(a);
      let text = `${TYPES[e.type].label}: ${money(e.amount)}`;
      if (e.party) text += ` - ${e.party}`;
      if (e.item) text += ` (${[qtyText(e.qty, e.unit), e.item].filter(Boolean).join(' ')})`;
      else if (e.note) text += ` (${e.note})`;
      if (e.d !== (ctx.today || ymd())) text += ` [${e.d}]`;
      const t = TYPES[e.type];
      if (t.cust || t.sup) text += '\n' + balanceLine(store, e.party);
      if (e.skipped) text += `\n${e.skipped.join(', ')} ka stock nahi badla (unit alag hai). Maal mein khud theek karein.`;
      return { text };
    }
    if (a.op === 'settle') {
      const c = balances(store.s.entries).cust.find(x => x.key === keyOf(a.party));
      if (!c || !(c.bal > 0)) throw new Error(`${title(a.party)} ka koi udhaar baqi nahi.`);
      return applyAction(store, { op: 'entry', type: 'wasooli', amount: c.bal, party: c.name, date: a.date }, ctx);
    }
    if (a.op === 'sold') {
      const p = store.findProduct(a.name);
      const inStockUnit = p ? convert(a.qty, a.unit, p.unit) : a.qty;
      if (p && inStockUnit === null) throw new Error(`${p.name} ${p.unit} mein bikti hai. ${p.unit} mein likhein, ya raqam ke saath likhein.`);
      if (p && p.price > 0) return applyAction(store, { op: 'entry', type: 'sale', amount: round(p.price * inStockUnit), item: p.name, qty: a.qty, unit: a.unit || p.unit, date: a.date }, ctx);
      const x = store.stock({ name: a.name, action: 'remove', qty: a.qty, unit: a.unit });
      return { text: `Stock se ${qtyText(a.qty, a.unit)} ${x.name} kam kiya. Baqi: ${x.qty} ${x.unit}\nSale ki raqam bhi likhni ho to batayein.`.trim() };
    }
    if (a.op === 'stock') {
      const p = store.stock(a);
      if (a.action === 'finished') return { text: `${p.name} khatam. Order list mein daal diya.` };
      if (a.action === 'low') return { text: `${p.name} kam hai. Order list mein daal diya.` };
      if (a.action === 'price') return { text: `${p.name} ka rate ${money(p.price)} rakh diya.` };
      return { text: `${p.name} ka stock ab ${p.qty} ${p.unit}`.trim() };
    }
    if (a.op === 'order') {
      const o = store.order(a);
      return { text: `Order list: ${o.name}${o.qty ? ' - ' + qtyText(o.qty, o.unit) : ''}` };
    }
    if (a.op === 'todo') {
      const t = store.todo(a);
      return { text: `Kaam yaad rakh liya: ${t.text}${t.due ? ' [' + t.due + ']' : ''}` };
    }
    if (a.op === 'query') return { text: answer(store, a, ctx), query: true };
    throw new Error('Ye kaam abhi nahi aata');
  }

  function run(store, actions, ctx = {}) {
    const lines = [];
    const { journal } = store.batch(() => {
      for (const a of actions) {
        try { lines.push(applyAction(store, a, ctx)); }
        catch (e) { lines.push({ text: e.message, err: true }); }
      }
    });
    return { lines, journal };
  }

  /* ---------- storage mapping and merge (newest record wins) ---------- */
  const docKey = (c, r) => (c === 'entries' ? 'e-' + r.d : c);
  function docBody(state, key) {
    if (key === 'settings') return Object.assign({}, state.settings);
    if (key.startsWith('e-')) return { items: state.entries.filter(r => 'e-' + r.d === key) };
    return { items: state[key] };
  }
  function absorb(state, key, body) {
    if (!body) return false;
    if (key === 'settings') {
      if ((body.m || 0) > (state.settings.m || 0)) { state.settings = Object.assign({}, state.settings, body); return true; }
      return false;
    }
    const c = key.startsWith('e-') ? 'entries' : key;
    if (!COLLS.includes(c) || !Array.isArray(body.items)) return false;
    const at = new Map(state[c].map((r, i) => [r.id, i]));
    let changed = false;
    for (const r of body.items) {
      if (!r || !r.id) continue;
      const i = at.get(r.id);
      if (i === undefined) { at.set(r.id, state[c].length); state[c].push(Object.assign({}, r)); changed = true; }
      else if ((r.m || 0) > (state[c][i].m || 0)) { state[c][i] = Object.assign({}, r); changed = true; }
    }
    return changed;
  }

  /* merge another copy of the data (another tab) into this one, newest record wins */
  function merge(state, other) {
    let changed = false;
    for (const c of COLLS) if (absorb(state, c, { items: other[c] })) changed = true;
    if (absorb(state, 'settings', other.settings)) changed = true;
    return changed;
  }

  /* bring back a backup without ever replacing newer live data */
  const text = v => typeof v === 'string' && v.trim() !== '';
  const VALID = {
    entries: r => !!TYPES[r.type] && isDate(r.d) && Number.isFinite(r.amount) && r.amount > 0 && (r.party == null || typeof r.party === 'string'),
    products: r => text(r.name) && Number.isFinite(r.qty),
    orders: r => text(r.name),
    todos: r => text(r.text),
    parties: r => text(r.name),
  };
  function restore(store, data) {
    let added = 0, bad = 0;
    for (const c of COLLS) for (const r of Array.isArray(data[c]) ? data[c] : []) {
      if (r && r.del) continue;
      if (!r || typeof r.id !== 'string' || !VALID[c](r)) { bad++; continue; }
      const cur = store.s[c].find(x => x.id === r.id);
      if (cur && !cur.del && (cur.m || 0) >= (r.m || 0)) continue;
      store.put(c, r); added++;
    }
    return { added, bad };
  }

  return { convert, merge, restore, isDate, TYPES, COLLS, Store, emptyState, totals, balances, lowStock, topItems, reportText, parse, normalize, numerize, run, applyAction, answer, balanceLine, docKey, docBody, absorb, ymd, addDays, money, round, keyOf, itemKey, title, uid, stamp };
});
