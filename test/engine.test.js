const E = require('../src/engine.js');
const assert = require('assert');

const today = '2026-12-10';
const ctx = { today, parties: [{ name: 'Metro Traders', kind: 'supplier' }, { name: 'Aslam', kind: 'customer' }] };
let pass = 0, fail = 0;
const pick = (a) => { const o = {}; for (const k of ['op', 'type', 'action', 'q', 'amount', 'party', 'name', 'item', 'qty', 'unit']) if (a[k] !== undefined && a[k] !== '' && a[k] !== null && a[k] !== 0) o[k] = a[k]; return o; };
function t(input, want) {
  const got = E.parse(input, ctx).actions.map(pick);
  const norm = want.map(w => w);
  const ok = got.length === norm.length && norm.every((w, i) => Object.entries(w).every(([k, v]) => String(got[i][k]).toLowerCase() === String(v).toLowerCase()));
  if (ok) pass++; else { fail++; console.log('FAIL:', input, '\n   got ', JSON.stringify(got), '\n   want', JSON.stringify(want)); }
}

/* udhaar */
t('Ali ko 500 udhaar diya', [{ op: 'entry', type: 'udhaar', amount: 500, party: 'ali' }]);
t('ali bhai ne 1200 ka udhaar liya', [{ type: 'udhaar', amount: 1200, party: 'ali bhai' }]);
t('Bilal ka 2 hazar udhar likh do', [{ type: 'udhaar', amount: 2000, party: 'bilal' }]);
t('Aslam ke khate mein dhai sau likho', [{ type: 'udhaar', amount: 250, party: 'Aslam' }]);
t('Ahmed ko 2 kilo cheeni udhaar 300 ki', [{ type: 'udhaar', amount: 300, party: 'ahmed', item: 'cheeni', qty: 2, unit: 'kg' }]);
t('Rs. 1,500 udhaar Kamran ko', [{ type: 'udhaar', amount: 1500, party: 'kamran' }]);
t('Sajid ko 700 diye', [{ type: 'udhaar', amount: 700, party: 'sajid' }]);
t('Ali ko 500 udhaar, Bilal ko 300', [{ type: 'udhaar', amount: 500, party: 'ali' }, { type: 'udhaar', amount: 300, party: 'bilal' }]);
/* wasooli */
t('Ali ne 300 wapas diye', [{ type: 'wasooli', amount: 300, party: 'ali' }]);
t('Aslam se 1000 wasool hue', [{ type: 'wasooli', amount: 1000, party: 'Aslam' }]);
t('bilal ne paanch sau jama karwaye', [{ type: 'wasooli', amount: 500, party: 'bilal' }]);
/* supplier */
t('Metro Traders se 15000 ka maal udhaar liya', [{ type: 'udhaar_liya', amount: 15000, party: 'metro traders' }]);
t('Metro Traders ko 5000 diye', [{ type: 'adaigi', amount: 5000, party: 'metro traders' }]);
t('Hamza ko 4000 payment di', [{ type: 'adaigi', amount: 4000, party: 'hamza' }]);
/* sale */
t('aaj ki sale 12000 hui', [{ type: 'sale', amount: 12000 }]);
t('2 kilo cheeni 300 ki bechi', [{ type: 'sale', amount: 300, item: 'cheeni', qty: 2, unit: 'kg' }]);
t('saade teen hazar ki bikri', [{ type: 'sale', amount: 3500 }]);
t('sale 8k', [{ type: 'sale', amount: 8000 }]);
t('3 kg atta becha', [{ op: 'sold', name: 'atta', qty: 3, unit: 'kg' }]);
/* kharcha, kharid */
t('bijli ka bill 3500 diya', [{ type: 'kharcha', amount: 3500 }]);
t('chai pani pe 200 kharcha', [{ type: 'kharcha', amount: 200 }]);
t('dukaan ka kiraya 15 hazar', [{ type: 'kharcha', amount: 15000 }]);
t('5000 ka maal khareeda', [{ type: 'kharid', amount: 5000 }]);
/* stock and order */
t('cheeni khatam ho gayi', [{ op: 'stock', action: 'finished', name: 'cheeni' }]);
t('cheeni aur atta khatam hai', [{ action: 'finished', name: 'cheeni' }, { action: 'finished', name: 'atta' }]);
t('ghee kam reh gaya hai', [{ action: 'low', name: 'ghee' }]);
t('20 kilo cheeni aayi hai', [{ op: 'stock', action: 'add', name: 'cheeni', qty: 20, unit: 'kg' }]);
t('10 packet chai patti mangwani hai', [{ op: 'order', name: 'chai patti', qty: 10, unit: 'packet' }]);
t('surf lana hai', [{ op: 'order', name: 'surf' }]);
t('cheeni ka rate 150', [{ op: 'stock', action: 'price', name: 'cheeni' }]);
/* todo */
t('kal supplier ko call karna hai', [{ op: 'todo' }]);
t('yaad dilana bank jana', [{ op: 'todo' }]);
/* queries */
t('Aslam ka kitna udhaar hai?', [{ op: 'query', q: 'balance', party: 'Aslam' }]);
t('kis kis ka udhaar hai', [{ op: 'query', q: 'udhaarList' }]);
t('aaj ki report do', [{ op: 'query', q: 'day' }]);
t('aaj kitni sale hui', [{ op: 'query', q: 'day' }]);
t('is mahine ki report', [{ op: 'query', q: 'month' }]);
t('kya mangwana hai', [{ op: 'query', q: 'orderList' }]);
t('supplier ko kitne dene hain', [{ op: 'query', q: 'supplierList' }]);
/* must not guess */
t('hello kaise ho', []);
t('Ali ko 500 udhaar diya 300 wapas', []);

/* money math, stock link, undo and merge */
const s = new E.Store();
s.stock({ name: 'Cheeni', action: 'set', qty: 10, unit: 'kg', min: 3, price: 160 });
s.addEntry({ type: 'sale', amount: 1000, date: today });
s.addEntry({ type: 'udhaar', amount: 500, party: 'Ali bhai', date: today });
s.addEntry({ type: 'wasooli', amount: 200, party: 'ali', date: today });
s.addEntry({ type: 'kharcha', amount: 100, date: today });
s.addEntry({ type: 'udhaar_liya', amount: 900, party: 'Metro', date: today });
s.addEntry({ type: 'adaigi', amount: 400, party: 'Metro', date: today });
const tt = E.totals(s.s.entries, today, today);
assert.strictEqual(tt.galla, 1000 + 200 - 100 - 400);
assert.strictEqual(tt.karobar, 1500);
assert.strictEqual(tt.bachat, 1500 - 900 - 100);
const b = E.balances(s.s.entries);
assert.strictEqual(b.cust.length, 1, 'Ali bhai and ali are one customer');
assert.strictEqual(b.lene, 300);
assert.strictEqual(b.dene, 500);
const sale = s.addEntry({ type: 'sale', amount: 1280, item: 'cheeni', qty: 8, unit: 'kg' });
assert.strictEqual(s.findProduct('chini').qty, 2);
assert.strictEqual(s.list('orders').length, 1, 'low stock goes to order list');
s.stock({ name: 'Cheeni', action: 'add', qty: 20 });
s.deleteEntry(sale.id);
assert.strictEqual(s.findProduct('cheeni').qty, 30, 'deleting a sale returns its stock');
const before = s.list('entries').length;
const r = E.run(s, E.parse('Naveed ko 250 udhaar', { today }).actions, { today });
assert.strictEqual(s.list('entries').length, before + 1);
s.undo(r.journal);
assert.strictEqual(s.list('entries').length, before);
assert.strictEqual(s.findParty('Naveed'), null);
const r2 = E.run(s, [{ op: 'stock', action: 'add', name: 'Cheeni', qty: 5 }], {});
s.stock({ name: 'Cheeni', action: 'remove', qty: 1 });
s.undo(r2.journal);
assert.strictEqual(s.findProduct('cheeni').qty, 29, 'undo keeps later stock changes');
const other = E.emptyState();
for (const key of new Set(s.s.entries.map(e => 'e-' + e.d).concat(['products', 'parties', 'orders']))) E.absorb(other, key, JSON.parse(JSON.stringify(E.docBody(s.s, key))));
assert.strictEqual(E.totals(other.entries).sale, E.totals(s.s.entries).sale, 'cloud round trip keeps totals');
assert.strictEqual(E.balances(other.entries).lene, 300);

console.log(`parser: ${pass} passed, ${fail} failed; hisaab checks passed`);
process.exit(fail ? 1 : 0);
