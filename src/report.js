/* Monthly report: the numbers for one month, and a PDF of them.
   The PDF is written by hand (no libraries): A4, Helvetica, plain drawing commands.
   Names with Urdu or Hindi letters cannot be drawn in Helvetica and show as "?", so names are best written in Roman. */
const RPT = (() => {
  'use strict';
  const E = KE;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const pad = n => String(n).padStart(2, '0');
  const monthName = ym => MONTHS[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4);
  const prevMonth = ym => { let y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1; if (m < 1) { m = 12; y--; } return y + '-' + pad(m); };
  const lastDay = ym => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
  const dayLabel = d => Number(d.slice(8)) + ' ' + MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3);
  const live = store => store.s.entries.filter(e => !e.del);

  /* every month that has at least one entry, newest first (the running month is always included) */
  function monthsWithData(store, today = E.ymd()) {
    const set = new Set([today.slice(0, 7)]);
    for (const e of live(store)) set.add(e.d.slice(0, 7));
    return [...set].sort().reverse();
  }

  /* the month as numbers */
  function data(store, ym, today = E.ymd()) {
    const from = ym + '-01', n = lastDay(ym), to = ym + '-' + pad(n);
    const all = live(store);
    const mine = all.filter(e => e.d >= from && e.d <= to);
    const t = E.totals(all, from, to);
    const pm = prevMonth(ym);
    const p = E.totals(all, pm + '-01', pm + '-31');
    const perDay = new Array(n).fill(0);
    for (const e of mine) if (e.type === 'sale' || e.type === 'udhaar') perDay[Number(e.d.slice(8)) - 1] = E.round(perDay[Number(e.d.slice(8)) - 1] + e.amount);
    const best = perDay.reduce((bi, v, i) => (v > perDay[bi] ? i : bi), 0);
    const elapsed = today.slice(0, 7) === ym ? Number(today.slice(8)) : today < from ? 0 : n;
    const who = e => e.party || (e.lines && e.lines.length ? e.lines.map(l => l.name).join(', ') : e.item) || e.note || '';
    const purchases = mine.filter(e => e.type === 'kharid' || e.type === 'udhaar_liya').sort((a, z) => a.d.localeCompare(z.d) || a.t - z.t)
      .map(e => ({ d: e.d, who: who(e), kind: e.type === 'kharid' ? 'Naqad' : 'Udhaar', amount: e.amount }));
    const groups = new Map();
    for (const e of mine) {
      if (e.type !== 'kharcha') continue;
      const label = String(e.item || e.note || 'Kharcha').trim().replace(/\s+/g, ' ');
      const k = label.toLowerCase();
      const g = groups.get(k) || { label: label.charAt(0).toUpperCase() + label.slice(1), amount: 0, count: 0 };
      g.amount = E.round(g.amount + e.amount); g.count++;
      groups.set(k, g);
    }
    const expenses = [...groups.values()].sort((a, z) => z.amount - a.amount);
    const bal = E.balances(all.filter(e => e.d <= to));
    const products = store.list('products');
    return {
      ym, name: monthName(ym), from, to, days: n, elapsed, t, prev: p, prevName: monthName(pm),
      perDay, best: { day: from.slice(0, 8) + pad(best + 1), v: perDay[best] },
      salesDays: perDay.filter(v => v > 0).length, entries: mine.length,
      purchases, expenses,
      top: E.topItems(all, from, to, 10),
      cust: bal.cust.filter(x => x.bal > 0), sup: bal.sup.filter(x => x.bal > 0), lene: bal.lene, dene: bal.dene,
      low: E.lowStock(products).map(x => x.name), orders: store.list('orders').filter(o => !o.done).map(o => o.name + (o.qty ? ` ${o.qty} ${o.unit}`.trimEnd() : '')),
      shop: store.s.settings.shop || '', owner: store.s.settings.owner || '',
    };
  }

  const pct = (cur, old) => { const v = Math.round((cur - old) / Math.abs(old) * 100); return v === 0 ? 'barabar' : Math.abs(v) + '% ' + (v > 0 ? 'zyada' : 'kam'); };

  /* the short version for a chat message */
  function summaryText(d) {
    const m = E.money, t = d.t;
    return [
      (d.shop ? d.shop + ' - ' : '') + 'Mahana report: ' + d.name,
      'Kul bikri: ' + m(t.karobar) + ' (naqad ' + m(t.sale) + ', udhaar ' + m(t.udhaar) + ')',
      'Maal aaya: ' + m(t.kharid + t.udhaar_liya) + ' (naqad ' + m(t.kharid) + ', udhaar ' + m(t.udhaar_liya) + ')',
      'Kharcha: ' + m(t.kharcha),
      'Wasooli: ' + m(t.wasooli),
      'Andazan bachat: ' + m(t.bachat),
      'Galla (naqad aaya - gaya): ' + m(t.galla),
      'Mahine ke aakhir mein lene hain: ' + m(d.lene) + ' | dene hain: ' + m(d.dene),
    ].join('\n');
  }

  /* ---------- the PDF ---------- */
  const W = {
    r: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
    b: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,556,556,778,556,556,500,389,280,389,584],
  };
  const COL = {
    ink: [0.027, 0.145, 0.102], forest: [0.024, 0.224, 0.122], green: [0.059, 0.478, 0.216], leaf: [0.275, 0.741, 0.235],
    muted: [0.337, 0.412, 0.369], line: [0.851, 0.898, 0.855], mint: [0.902, 0.953, 0.91], paper: [0.953, 0.969, 0.953],
    lene: [0.631, 0.302, 0.024], dene: [0.702, 0.149, 0.118], white: [1, 1, 1], pale: [0.749, 0.89, 0.776],
  };

  function pdf(d, now = new Date()) {
    const PW = 595, PH = 842, M = 40, CW = PW - 2 * M, FOOT = 46;
    const m = E.money, t = d.t;
    let lost = false;
    const pages = [];
    let ops = null, y = 0;

    const clean = s => String(s == null ? '' : s)
      .replace(/₨/g, 'Rs').replace(/[‐-―−]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...')
      .replace(/\s+/g, ' ').replace(/[^\x20-\x7e]/g, () => { lost = true; return '?'; });
    const esc = s => s.replace(/[\\()]/g, c => '\\' + c);
    const num = n => (Math.round(n * 100) / 100).toString();
    const rgb = c => c.map(n => n.toFixed(3)).join(' ');
    const width = (s, size, bold) => { let w = 0; const tab = bold ? W.b : W.r; for (let i = 0; i < s.length; i++) w += tab[s.charCodeAt(i) - 32] || 556; return w * size / 1000; };
    const fit = (s, size, bold, max) => {
      s = clean(s);
      if (width(s, size, bold) <= max) return s;
      while (s.length > 1 && width(s + '...', size, bold) > max) s = s.slice(0, -1);
      return s.trimEnd() + '...';
    };
    const wrap = (s, size, bold, max) => {
      const lines = []; let cur = '';
      for (const word of clean(s).split(' ')) {
        const next = cur ? cur + ' ' + word : word;
        if (cur && width(next, size, bold) > max) { lines.push(cur); cur = word; } else cur = next;
      }
      if (cur) lines.push(cur);
      return lines;
    };
    const text = (x, yy, s, size, o = {}) => {
      s = clean(s);
      const w = width(s, size, o.bold);
      const px = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
      ops.push(`BT /${o.bold ? 'F2' : 'F1'} ${size} Tf ${rgb(o.color || COL.ink)} rg ${num(px)} ${num(PH - yy)} Td (${esc(s)}) Tj ET`);
    };
    const rect = (x, yy, w, h, c) => ops.push(`${rgb(c)} rg ${num(x)} ${num(PH - yy - h)} ${num(w)} ${num(h)} re f`);
    const frame = (x, yy, w, h, c) => ops.push(`${rgb(c)} RG 0.8 w ${num(x)} ${num(PH - yy - h)} ${num(w)} ${num(h)} re S`);
    const hline = (x1, x2, yy, c = COL.line, wd = 0.6) => ops.push(`${rgb(c)} RG ${wd} w ${num(x1)} ${num(PH - yy)} m ${num(x2)} ${num(PH - yy)} l S`);

    const newPage = first => {
      ops = []; pages.push(ops); y = M;
      if (!first) {
        text(M, 30, (d.shop ? d.shop + ' | ' : '') + 'Mahana report | ' + d.name, 9, { color: COL.muted });
        hline(M, PW - M, 38); y = 56;
      }
    };
    const ensure = h => { if (y + h > PH - FOOT) newPage(false); };
    const heading = (s, h = 0) => { ensure(60 + h); text(M, y + 12, s, 13, { bold: true }); y += 22; };
    const money0 = v => (Math.abs(v) < 0.005 ? 'Rs 0' : m(v));
    const tone = v => (v < 0 ? COL.dene : COL.ink);

    /* page 1: header band */
    newPage(true);
    rect(0, 0, PW, 96, COL.forest); rect(0, 96, PW, 4, COL.leaf);
    text(M, 36, 'MAHANA REPORT', 11, { bold: true, color: COL.pale });
    text(M, 70, d.name, 28, { bold: true, color: COL.white });
    text(PW - M, 42, d.shop || 'Meri dukaan', 14, { bold: true, color: COL.white, align: 'right' });
    text(PW - M, 62, [d.owner, 'Karobar AI'].filter(Boolean).join(' | '), 10, { color: COL.pale, align: 'right' });
    y = 122;

    /* six headline tiles */
    const tiles = [
      ['Kul bikri', t.karobar, 'Naqad ' + money0(t.sale) + ' | Udhaar ' + money0(t.udhaar), COL.ink],
      ['Maal aaya', t.kharid + t.udhaar_liya, 'Naqad ' + money0(t.kharid) + ' | Udhaar ' + money0(t.udhaar_liya), COL.ink],
      ['Kharcha', t.kharcha, d.expenses.length + ' qisam ke kharche', COL.ink],
      ['Wasooli', t.wasooli, 'Udhaar wapas aaya', COL.green],
      ['Andazan bachat', t.bachat, 'bikri - maal - kharcha', t.bachat < 0 ? COL.dene : COL.green],
      ['Galla (naqad)', t.galla, 'aaya ' + money0(t.cashIn) + ' | gaya ' + money0(t.cashOut), tone(t.galla)],
    ];
    const tw = (CW - 20) / 3, th = 64;
    tiles.forEach(([label, v, sub, c], i) => {
      const x = M + (i % 3) * (tw + 10), yy = y + Math.floor(i / 3) * (th + 10);
      rect(x, yy, tw, th, COL.paper); frame(x, yy, tw, th, COL.line);
      text(x + 10, yy + 16, label, 9, { color: COL.muted, bold: true });
      text(x + 10, yy + 40, fit(money0(v), 17, true, tw - 20), 17, { bold: true, color: c });
      text(x + 10, yy + 55, fit(sub, 7.5, false, tw - 20), 7.5, { color: COL.muted });
    });
    y += 2 * th + 10 + 20;

    /* a few plain sentences */
    const notes = [];
    if (d.prev.karobar > 0) notes.push(`${d.prevName} ke muqable: bikri ${pct(t.karobar, d.prev.karobar)} (${m(d.prev.karobar)} se ${m(t.karobar)})` + (d.prev.bachat ? `, bachat ${t.bachat >= d.prev.bachat ? 'behtar' : 'kam'} (${m(d.prev.bachat)} se ${m(t.bachat)}).` : '.'));
    if (d.entries) notes.push(`Is mahine ${d.entries} entries likhi gayin, ${d.salesDays} din bikri hui` + (d.elapsed > 0 && t.karobar ? `, roz ki ausat bikri ${m(Math.round(t.karobar / d.elapsed))}.` : '.'));
    if (d.best.v > 0) notes.push(`Sab se acha din ${dayLabel(d.best.day)} raha: ${m(d.best.v)} ki bikri.`);
    for (const line of notes) for (const [i, w] of wrap(line, 10, false, CW - 12).entries()) { ensure(16); if (i === 0) rect(M, y + 4, 4, 4, COL.leaf); text(M + 12, y + 11, w, 10); y += 15; }
    y += 8;

    /* the whole account, line by line */
    heading('Hisaab ki tafseel');
    const rows = [
      ['Naqad sale', t.sale], ['Udhaar diya (bikri)', t.udhaar], ['Kul bikri', t.karobar, 'sum'],
      ['Wasooli (udhaar wapas aaya)', t.wasooli],
      ['Maal kharida (naqad)', t.kharid], ['Udhaar maal liya', t.udhaar_liya], ['Kul maal aaya', t.kharid + t.udhaar_liya, 'sum'],
      ['Supplier ko adaigi', t.adaigi], ['Kharcha', t.kharcha],
      ['Galla (naqad aaya - naqad gaya)', t.galla, 'sum'], ['Andazan bachat', t.bachat, 'sum'],
    ];
    for (const [label, v, kind] of rows) {
      ensure(20);
      if (kind) { rect(M, y, CW, 19, COL.mint); }
      text(M + 8, y + 13, label, 10, { bold: !!kind });
      text(PW - M - 8, y + 13, money0(v), 10, { bold: true, align: 'right', color: kind && v < 0 ? COL.dene : COL.ink });
      hline(M, PW - M, y + 19); y += 19;
    }
    y += 16;

    /* a bar for every day */
    ensure(200);
    heading('Roz ki bikri (naqad + udhaar)');
    const ch = 110, max = Math.max(...d.perDay, 0);
    if (!max) { text(M, y + 12, 'Is mahine bikri ki entry nahi hai.', 10, { color: COL.muted }); y += 26; }
    else {
      const bw = CW / d.days, top = y + 16;
      text(M, y + 8, 'Sab se bara din: ' + m(max) + ' (gehra hara bar)', 8, { color: COL.muted });
      for (let i = 0; i < d.days; i++) {
        const v = d.perDay[i];
        if (v <= 0) continue;
        const bh = Math.max(1.5, v / max * ch);
        rect(M + i * bw + 1, top + ch - bh, Math.max(1, bw - 2), bh, i + 1 === Number(d.best.day.slice(8)) ? COL.green : COL.leaf);
      }
      hline(M, PW - M, top + ch, COL.muted, 0.8);
      for (const day of [1, 5, 10, 15, 20, 25, d.days]) if (day <= d.days && (day === d.days || d.days - day > 2)) text(M + (day - 0.5) * bw, top + ch + 12, String(day), 8, { align: 'center', color: COL.muted });
      y = top + ch + 30;
    }

    /* goods that came in */
    heading('Maal jo aaya', 40);
    if (!d.purchases.length) { text(M, y + 12, 'Is mahine maal kharidne ki entry nahi likhi gayi.', 10, { color: COL.muted }); y += 24; }
    else {
      const head = () => { rect(M, y, CW, 18, COL.forest); text(M + 8, y + 12, 'Tareekh', 8.5, { bold: true, color: COL.white }); text(M + 70, y + 12, 'Kis se / kya', 8.5, { bold: true, color: COL.white }); text(M + 360, y + 12, 'Qisam', 8.5, { bold: true, color: COL.white }); text(PW - M - 8, y + 12, 'Raqam', 8.5, { bold: true, color: COL.white, align: 'right' }); y += 18; };
      head();
      const show = d.purchases.slice(0, 60);
      for (const r of show) {
        if (y + 17 > PH - FOOT) { newPage(false); head(); }
        text(M + 8, y + 12, dayLabel(r.d), 9); text(M + 70, y + 12, fit(r.who || '-', 9, false, 280), 9); text(M + 360, y + 12, r.kind, 9, { color: r.kind === 'Udhaar' ? COL.lene : COL.ink }); text(PW - M - 8, y + 12, m(r.amount), 9, { align: 'right', bold: true });
        hline(M, PW - M, y + 17); y += 17;
      }
      ensure(20);
      if (d.purchases.length > show.length) { text(M + 8, y + 13, `...aur ${d.purchases.length - show.length} entries (poori list Excel CSV mein)`, 9, { color: COL.muted }); y += 18; }
      rect(M, y, CW, 19, COL.mint); text(M + 8, y + 13, 'Kul maal aaya', 10, { bold: true }); text(PW - M - 8, y + 13, m(t.kharid + t.udhaar_liya), 10, { bold: true, align: 'right' }); y += 19;
    }
    y += 16;

    /* where the money went */
    heading('Kharcha kahan hua', 40);
    if (!d.expenses.length) { text(M, y + 12, 'Is mahine kharcha nahi likha gaya.', 10, { color: COL.muted }); y += 24; }
    else {
      const top = d.expenses.slice(0, 12), rest = d.expenses.slice(12);
      const lines = top.map(x => [x.label, x.amount, x.count]);
      if (rest.length) lines.push(['Baqi ' + rest.length + ' qisam', E.round(rest.reduce((a, x) => a + x.amount, 0)), rest.reduce((a, x) => a + x.count, 0)]);
      for (const [label, v, c] of lines) {
        ensure(20);
        const share = t.kharcha ? v / t.kharcha : 0;
        text(M + 8, y + 13, fit(label, 10, false, 200), 10);
        rect(M + 220, y + 6, 150 * share, 8, COL.leaf);
        text(M + 380, y + 13, Math.round(share * 100) + '%  (' + c + (c === 1 ? ' baar)' : ' baar)'), 8.5, { color: COL.muted });
        text(PW - M - 8, y + 13, m(v), 10, { bold: true, align: 'right' });
        hline(M, PW - M, y + 19); y += 19;
      }
    }
    y += 16;

    /* what sold best */
    if (d.top.length) {
      heading('Zyada bikne wali cheezen', 40);
      d.top.forEach((x, i) => {
        ensure(20);
        text(M + 8, y + 13, (i + 1) + '.', 10, { color: COL.muted }); text(M + 28, y + 13, fit(x.name, 10, false, 330), 10); text(PW - M - 8, y + 13, x.qty + (x.unit ? ' ' + x.unit : ''), 10, { bold: true, align: 'right' });
        hline(M, PW - M, y + 19); y += 19;
      });
      y += 16;
    }

    /* who owes whom at the end of the month */
    heading('Lene hain (mahine ke aakhir mein)', 40);
    if (!d.cust.length) { text(M, y + 12, 'Kisi grahak ka udhaar baqi nahi.', 10, { color: COL.muted }); y += 24; }
    else {
      for (const x of d.cust.slice(0, 15)) {
        ensure(20);
        text(M + 8, y + 13, fit(x.name, 10, false, 260), 10); text(M + 300, y + 13, x.last ? 'aakhri len-den ' + dayLabel(x.last) : '', 8.5, { color: COL.muted }); text(PW - M - 8, y + 13, m(x.bal), 10, { bold: true, align: 'right', color: COL.lene });
        hline(M, PW - M, y + 19); y += 19;
      }
      ensure(20);
      if (d.cust.length > 15) { text(M + 8, y + 13, `...aur ${d.cust.length - 15} grahak`, 9, { color: COL.muted }); y += 18; }
      rect(M, y, CW, 19, COL.mint); text(M + 8, y + 13, 'Kul lene hain', 10, { bold: true }); text(PW - M - 8, y + 13, m(d.lene), 10, { bold: true, align: 'right', color: COL.lene }); y += 19;
    }
    y += 16;
    heading('Dene hain (suppliers ko)', 40);
    if (!d.sup.length) { text(M, y + 12, 'Kisi supplier ka paisa baqi nahi.', 10, { color: COL.muted }); y += 24; }
    else {
      for (const x of d.sup.slice(0, 10)) {
        ensure(20);
        text(M + 8, y + 13, fit(x.name, 10, false, 260), 10); text(PW - M - 8, y + 13, m(x.bal), 10, { bold: true, align: 'right', color: COL.dene });
        hline(M, PW - M, y + 19); y += 19;
      }
      ensure(20);
      rect(M, y, CW, 19, COL.mint); text(M + 8, y + 13, 'Kul dene hain', 10, { bold: true }); text(PW - M - 8, y + 13, m(d.dene), 10, { bold: true, align: 'right', color: COL.dene }); y += 19;
    }
    y += 16;

    /* stock and orders as they stand when the report is made */
    const stamp = `${now.getDate()} ${MONTHS[now.getMonth()].slice(0, 3)} ${now.getFullYear()}`;
    heading('Stock aur order (' + stamp + ' ki halat)', 60);
    for (const [label, list, empty] of [['Kam ya khatam stock', d.low, 'Koi cheez kam nahi.'], ['Mangwana hai', d.orders, 'Order list khali hai.']]) {
      const body = list.length ? list.join(', ') : empty;
      const lines = wrap(body, 10, false, CW - 16);
      ensure(16 + lines.length * 14);
      text(M + 8, y + 12, label, 10, { bold: true, color: COL.green }); y += 17;
      for (const l of lines) { ensure(14); text(M + 8, y + 10, l, 10, { color: list.length ? COL.ink : COL.muted }); y += 14; }
      y += 8;
    }

    /* how to read it */
    y += 4;
    const fine = ['Bachat ka andaza: kul bikri (naqad aur udhaar) minus kharida hua maal (naqad aur udhaar) minus kharcha. Bacha hua stock aur maal ki asli lagat alag se shamil nahi, isliye ye andaza hai, tax ya account ka hisaab nahi.', 'Galla sirf naqad ka hisaab hai: sale aur wasooli minus kharcha, naqad maal aur supplier ko adaigi.'];
    if (lost) fine.push('Kuch naam Urdu ya Hindi huroof mein hain, wo PDF mein "?" dikhte hain. Naam Roman mein likhein.');
    const fineLines = fine.flatMap(f => wrap(f, 8.5, false, CW - 16));
    ensure(14 + fineLines.length * 12);
    for (const l of fineLines) { text(M + 8, y + 9, l, 8.5, { color: COL.muted }); y += 12; }

    /* footers, now that the page count is known */
    const total = pages.length;
    pages.forEach((p, i) => {
      ops = p;
      hline(M, PW - M, PH - 34);
      text(M, PH - 22, 'Karobar AI' + (d.shop ? ' | ' + d.shop : '') + ' | banai gayi ' + stamp, 8, { color: COL.muted });
      text(PW - M, PH - 22, 'Safha ' + (i + 1) + ' / ' + total, 8, { color: COL.muted, align: 'right' });
    });

    /* assemble the file */
    let out = '%PDF-1.4\n%âãÏÓ\n';
    const offs = [];
    const add = body => { offs.push(out.length); out += `${offs.length} 0 obj\n${body}\nendobj\n`; };
    const kids = pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ');
    add('<< /Type /Catalog /Pages 2 0 R >>');
    add(`<< /Type /Pages /Kids [${kids}] /Count ${total} >>`);
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    add(`<< /Title (${esc(clean('Karobar AI report ' + d.name))}) /Producer (Karobar AI) /CreationDate (D:${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}00) >>`);
    pages.forEach((p, i) => {
      const body = p.join('\n');
      add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`);
      add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    });
    const xref = out.length;
    out += `xref\n0 ${offs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${offs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
    return bytes;
  }

  return { MONTHS, monthName, prevMonth, monthsWithData, data, summaryText, pdf };
})();
if (typeof module !== 'undefined') module.exports = RPT;
