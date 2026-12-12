const assert = require('assert');
const fs = require('fs');
global.KE = require('../src/engine.js');
const E = KE;
const RPT = require('../src/report.js');

const store = new E.Store(E.emptyState(), () => {});
store.s.settings.shop = 'Al-Madina Kiryana';
store.s.settings.owner = 'Raja Salman';
const add = (type, amount, date, extra = {}) => store.addEntry(Object.assign({ type, amount, date }, extra));
// October: a quiet month; November: the month under test
for (let d = 1; d <= 28; d += 3) add('sale', 5000 + d * 10, `2026-10-${String(d).padStart(2, '0')}`);
add('kharcha', 900, '2026-10-12', { note: 'bijli bill' });
for (let d = 1; d <= 30; d++) {
  const day = `2026-11-${String(d).padStart(2, '0')}`;
  add('sale', 6000 + (d * 137) % 4000, day);
  if (d % 4 === 0) add('udhaar', 700 + d * 20, day, { party: ['Aslam', 'Bilal', 'Rukhsana Baji', 'Chacha Rafiq'][(d / 4) % 4] });
  if (d % 6 === 0) add('wasooli', 800, day, { party: d % 12 ? 'Aslam' : 'Bilal' });
  if (d % 5 === 0) add('kharcha', 300 + d * 10, day, { note: d % 10 ? 'Chai pani' : 'Bijli bill' });
  if (d % 7 === 2) add('kharid', 18500, day, { note: 'Haftawar maal', party: '' });
}
add('udhaar_liya', 24000, '2026-11-06', { party: 'Metro Traders', note: 'Atta aur cheeni' });
add('adaigi', 10000, '2026-11-20', { party: 'Metro Traders' });
add('sale', 825, '2026-11-15', { item: 'Cheeni', qty: 5, unit: 'kg' });
add('kharcha', 120, '2026-11-18', { note: 'Naam الطاف' });
store.stock({ name: 'Cheeni', action: 'set', qty: 2, unit: 'kg', min: 5 });
store.order({ name: 'Surf', qty: 10, unit: 'packet' });

const d = RPT.data(store, '2026-11', '2026-12-02');
const t = E.totals(store.s.entries, '2026-11-01', '2026-11-30');
assert.strictEqual(d.name, 'November 2026');
assert.strictEqual(d.t.karobar, t.karobar);
assert.ok(d.t.bachat === d.t.karobar - d.t.kharid - d.t.udhaar_liya - d.t.kharcha, 'bachat definition');
assert.strictEqual(d.perDay.length, 30);
assert.strictEqual(d.perDay.reduce((a, v) => a + v, 0), E.round(t.karobar), 'daily bars add up to the month');
assert.strictEqual(d.purchases.length, store.s.entries.filter(e => !e.del && /^2026-11/.test(e.d) && (e.type === 'kharid' || e.type === 'udhaar_liya')).length);
assert.ok(d.expenses.find(x => x.label === 'Bijli bill').count >= 2, 'expenses grouped regardless of case');
assert.strictEqual(d.expenses.reduce((a, x) => a + x.amount, 0), E.round(t.kharcha), 'expense groups add up');
assert.strictEqual(d.prevName, 'October 2026');
assert.ok(d.prev.karobar > 0);
assert.ok(d.low.includes('Cheeni') && d.orders.some(o => /Surf/.test(o)));
assert.strictEqual(d.lene, E.balances(store.s.entries.filter(e => e.d <= '2026-11-30')).lene);
assert.deepStrictEqual(RPT.monthsWithData(store, '2026-12-02'), ['2026-12', '2026-11', '2026-10']);
assert.strictEqual(RPT.prevMonth('2026-01'), '2025-12');

const bytes = RPT.pdf(d, new Date(2026, 11, 2, 9, 30));
fs.writeFileSync('/tmp/report-nov.pdf', bytes);
const head = Buffer.from(bytes.slice(0, 8)).toString('latin1');
assert.ok(head.startsWith('%PDF-1.4'), 'pdf header');
assert.ok(Buffer.from(bytes.slice(-6)).toString('latin1').includes('%%EOF'));

// a month with no entries still makes a valid report, and an empty shop too
fs.writeFileSync('/tmp/report-empty.pdf', RPT.pdf(RPT.data(new E.Store(E.emptyState(), () => {}), '2026-12', '2026-12-02'), new Date(2026, 11, 2)));
// a large month spills over to more pages
const big = new E.Store(E.emptyState(), () => {});
for (let i = 1; i <= 140; i++) { const day = `2026-11-${String((i % 28) + 1).padStart(2, '0')}`; big.addEntry({ type: 'kharid', amount: 1000 + i, date: day, note: 'Maal number ' + i }); big.addEntry({ type: 'udhaar', amount: 500 + i, date: day, party: 'Grahak ' + i }); }
fs.writeFileSync('/tmp/report-big.pdf', RPT.pdf(RPT.data(big, '2026-11', '2026-12-02'), new Date(2026, 11, 2)));
console.log('report data and pdf: passed');
