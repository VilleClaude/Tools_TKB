// Chạy: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildModel, evaluate, parseTime, parseWeeks, weeksOverlap, searchCourses, matchFilter, compactFromTable } from '../js/model.js';

const raw = JSON.parse(readFileSync(new URL('../data/tkb.json', import.meta.url), 'utf8'));
const model = buildModel(raw);

test('đọc giờ và tuần', () => {
  assert.deepEqual(parseTime('0645-0815'), [405, 495]);
  assert.equal(parseTime(''), null);
  const a = parseWeeks('22,26,28,30,33,35,37,39'), b = parseWeeks('25,27,29,31,34,36,38,40');
  assert.equal(weeksOverlap(a, b), false);
  assert.equal(weeksOverlap(a, parseWeeks('22,25-31, 33-40')), true);
  assert.equal(parseWeeks('').all, true);
});

test('ghép lớp LT với BT kèm', () => {
  const gt = model.courses.get('MI1121E');
  const ids = gt.comps.get('LT').map((o) => o.id).sort();
  assert.deepEqual(ids, ['176801', '176804', '176805', '176807']);
  assert.deepEqual(model.options.get('176804').parts.map((p) => p.id), ['176803', '176804']);
  assert.ok(model.courses.get('IT3090E').comps.has('TN'), 'CSDL có phần thí nghiệm riêng');
});

test('đặt một lớp thì loại các lớp trùng giờ của môn khác', () => {
  const plan = { picked: ['MI1121E', 'PE2501'], placed: { 'MI1121E|LT': '176807' } }; // BT T4 10h15–11h45, LT T2 8h25–10h05
  const ev = evaluate(model, plan);
  const pe = ev.courses.find((c) => c.co.hp === 'PE2501').comps[0];
  const mon8h = pe.items.filter((i) => i.o.sessions.some((s) => s.d === 2 && s.s === 480));
  assert.ok(mon8h.length > 0);
  assert.ok(mon8h.every((i) => i.state === 'blocked'), 'Cầu lông T2 8h00 trùng LT 8h25–10h05');
  const fri645 = pe.items.filter((i) => i.o.sessions.every((s) => s.d === 6 && s.s === 405));
  assert.ok(fri645.length > 0 && fri645.every((i) => i.state === 'free'));
  // các lớp cùng môn (cùng phần) không bị loại mà là lựa chọn thay thế
  const gt = ev.courses.find((c) => c.co.hp === 'MI1121E').comps[0];
  assert.ok(gt.items.every((i) => i.state !== 'blocked'));
});

test('LT và BT học tuần xen kẽ không tính là trùng', () => {
  const plan = { picked: ['SSH1131'], placed: { 'SSH1131|LT': '181045' } };
  const ev = evaluate(model, plan);
  assert.equal(ev.placedClash.size, 0);
});

test('phương án Cách 19 không có trùng giờ', () => {
  const placed = {
    'MI1121E|LT': '176804', 'PE2501|LT': '774793', 'IT3090E|LT': '178507', 'IT3090E|TN': '774648', 'PE2201|LT': '774030',
    'PE1025|LT': '773895', 'MI2020E|LT': '176824', 'IT3190E|LT': '178509', 'EM1180|LT': '176800', 'SSH1131|LT': '181045', 'IT2022E|LT': '178511',
  };
  const picked = [...new Set(Object.keys(placed).map((k) => k.split('|')[0]))];
  const ev = evaluate(model, { picked, placed });
  assert.equal(ev.placed.length, 11);
  assert.equal(ev.placedClash.size, 0);
  assert.equal(ev.tc, 3 + 0 + 3 + 0 + 0 + 2 + 3 + 2 + 2 + 3);
});

test('tìm môn và lọc lớp', () => {
  assert.equal(searchCourses(model, 'mi1121e')[0].hp, 'MI1121E');
  assert.ok(searchCourses(model, 'giai tich').some((c) => c.hp === 'MI1121E'));
  const o = model.options.get('176804');
  assert.ok(matchFilter(o, 'k71 elitech'));
  assert.ok(!matchFilter(o, '-k71'));
});

test('compactFromTable khớp với bản Python', () => {
  const header = ['Kỳ', 'Mã_lớp', 'Mã_lớp_kèm', 'Mã_HP', 'Tên_HP', 'Thứ', 'Thời_gian', 'Tuần', 'Loại_lớp', 'Trạng_thái'];
  const t = compactFromTable([['TKB TEST'], [], header, ['20262', '1', 'NULL', 'X1', 'Môn X', '2', '0645-0815', '22-30', 'LT', 'Đăng ký'], ['20262', '2', '1', 'X1', 'Môn X', '4', '0645-0815', '22-30', 'BT', 'Đăng ký']]);
  assert.equal(t.title, 'TKB TEST');
  const m = buildModel(t);
  assert.deepEqual([...m.options.keys()], ['2']);
});
