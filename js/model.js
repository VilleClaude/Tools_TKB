// Logic thuần (không dùng DOM): đọc dữ liệu, ghép lớp LT/BT, kiểm tra trùng giờ.
// Dùng chung cho giao diện (app.js) và bài test (tests/model.test.mjs).

export const DAY_SHORT = { 2: 'T2', 3: 'T3', 4: 'T4', 5: 'T5', 6: 'T6', 7: 'T7', 8: 'CN' };
export const DAY_NAME = { 2: 'Thứ 2', 3: 'Thứ 3', 4: 'Thứ 4', 5: 'Thứ 5', 6: 'Thứ 6', 7: 'Thứ 7', 8: 'Chủ nhật' };

// Mỗi học phần có thể cần nhiều "phần" đăng ký riêng: LT/BT là một phần, TN là phần khác...
const COMP_OF = { LT: 'LT', BT: 'LT', 'LT+BT': 'LT' };
export const COMP_LABEL = {
  LT: 'Lý thuyết / Bài tập', TN: 'Thí nghiệm', TH: 'Thực hành', TT: 'Thực tập', 'ĐA': 'Đồ án',
  'ĐATN': 'Đồ án tốt nghiệp', TTTN: 'Thực tập tốt nghiệp', KLTN: 'Khoá luận tốt nghiệp',
  TTKT: 'Thực tập kỹ thuật', TTKS: 'Thực tập kỹ sư',
};
const COMP_ORDER = ['LT', 'TN', 'TH', 'TT', 'ĐA'];
export const compOf = (loai) => COMP_OF[loai] || loai || 'LT';
export const compLabel = (c) => COMP_LABEL[c] || c;

export const fold = (s) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

export function parseTime(s) {
  const m = /^(\d{1,2})[:h]?(\d{2})\s*-\s*(\d{1,2})[:h]?(\d{2})$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
  return b > a ? [a, b] : null;
}

export const fmtTime = (min) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
export const fmtRange = (s) => `${fmtTime(s.s)}–${fmtTime(s.e)}`;

// Tuần học lưu dạng bitmask 64 bit (2 số 32 bit) để kiểm tra giao nhau nhanh.
const ALL_WEEKS = { a: -1, b: -1, all: true };
export function parseWeeks(str) {
  const txt = String(str ?? '').replace(/\s+/g, '');
  const w = { a: 0, b: 0 };
  for (const part of txt.split(',')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    let x = +m[1], y = m[2] ? +m[2] : x;
    if (y < x) [x, y] = [y, x];
    for (let k = x; k <= y && k < 64; k++) {
      if (k < 32) w.a |= 1 << k; else w.b |= 1 << (k - 32);
    }
  }
  return w.a || w.b ? w : ALL_WEEKS;
}
export const weeksOverlap = (p, q) => ((p.a & q.a) | (p.b & q.b)) !== 0;
export const hasWeek = (w, k) => (k < 32 ? (w.a >>> k) & 1 : (w.b >>> (k - 32)) & 1) === 1;
export function weekCount(w) {
  if (w.all) return 64;
  let n = 0;
  for (let k = 0; k < 64; k++) n += hasWeek(w, k) ? 1 : 0;
  return n;
}

export function sessionsClash(x, y, useWeeks = true) {
  if (x.d == null || y.d == null || x.d !== y.d) return false;
  if (x.s >= y.e || y.s >= x.e) return false;
  return useWeeks ? weeksOverlap(x.w, y.w) : true;
}

export function firstClash(o1, o2, useWeeks = true) {
  for (const a of o1.sessions) for (const b of o2.sessions) if (sessionsClash(a, b, useWeeks)) return [a, b];
  return null;
}

// raw: object do tools/xlsx_to_json.py (hoặc compactFromTable) tạo ra.
export function buildModel(raw) {
  const ci = Object.fromEntries(raw.cols.map((c, i) => [c, i]));
  const cc = Object.fromEntries((raw.courseCols || ['ten', 'en', 'kl', 'khoa']).map((c, i) => [c, i]));
  const g = (r, k) => (ci[k] == null ? '' : String(r[ci[k]] ?? ''));
  const courses = new Map(), classes = new Map(), weeks = new Set();
  let cancelled = 0;

  const course = (hp) => {
    let c = courses.get(hp);
    if (!c) {
      const a = (raw.courses && raw.courses[hp]) || [];
      const kl = a[cc.kl] || '';
      c = { hp, ten: a[cc.ten] || hp, en: a[cc.en] || '', kl, khoa: a[cc.khoa] || '', tc: parseInt(kl, 10) || 0, comps: new Map(), nOpts: 0 };
      c.key = fold(`${hp} ${c.ten} ${c.en}`);
      courses.set(hp, c);
    }
    return c;
  };

  for (const r of raw.rows) {
    const id = g(r, 'lop');
    if (!id) continue;
    if (fold(g(r, 'tt')).startsWith('huy')) { cancelled++; continue; }
    let c = classes.get(id);
    if (!c) {
      c = {
        id, kem: g(r, 'kem'), hp: g(r, 'hp'), loai: g(r, 'loai'), ghichu: g(r, 'ghichu'), ql: g(r, 'ql'),
        tt: g(r, 'tt'), sldk: g(r, 'sldk'), max: g(r, 'max'), hinhthuc: g(r, 'hinhthuc'), chuy: g(r, 'chuy'), sessions: [],
      };
      classes.set(id, c);
    }
    const t = parseTime(g(r, 'tg'));
    const d = parseInt(g(r, 'thu'), 10);
    const w = parseWeeks(g(r, 'tuan'));
    if (!w.all) for (let k = 0; k < 64; k++) if (hasWeek(w, k)) weeks.add(k);
    c.sessions.push({
      cls: id, loai: c.loai, room: g(r, 'phong'), wk: g(r, 'tuan').replace(/\s+/g, ''), w,
      d: t && d >= 2 && d <= 8 ? d : null, s: t ? t[0] : 0, e: t ? t[1] : 0,
    });
  }

  // Lớp BT có Mã_lớp_kèm trỏ tới lớp LT: mỗi cặp (LT, BT) là một lựa chọn.
  const isChild = (c) => c.kem && c.kem !== c.id && classes.has(c.kem);
  const kids = new Map();
  for (const c of classes.values()) if (isChild(c)) (kids.get(c.kem) || kids.set(c.kem, []).get(c.kem)).push(c);

  const options = new Map();
  const addOpt = (parts, main) => {
    const co = course(main.hp);
    const comp = compOf(parts[0].loai);
    const o = {
      id: main.id, hp: co.hp, comp, slot: `${co.hp}|${comp}`, parts, main,
      sessions: parts.flatMap((p) => p.sessions),
    };
    o.key = fold([o.id, ...parts.map((p) => [p.id, p.loai, p.ghichu, p.ql, p.chuy, p.hinhthuc, p.tt, p.sessions.map((s) => s.room).join(' ')].join(' '))].join(' '));
    let arr = co.comps.get(comp);
    if (!arr) co.comps.set(comp, (arr = []));
    arr.push(o);
    co.nOpts++;
    options.set(o.id, o);
  };
  for (const c of classes.values()) {
    if (isChild(c)) continue;
    const list = kids.get(c.id);
    if (list) for (const k of list) addOpt([c, k], k);
    else addOpt([c], c);
  }

  const firstKey = (o) => {
    const s = o.sessions.find((x) => x.d != null);
    return s ? s.d * 10000 + s.s : 99999;
  };
  for (const co of courses.values()) {
    for (const arr of co.comps.values()) arr.sort((a, b) => firstKey(a) - firstKey(b) || a.id.localeCompare(b.id));
    co.comps = new Map([...co.comps].sort((a, b) => rank(a[0]) - rank(b[0])));
  }
  for (const [hp, co] of courses) if (!co.nOpts) courses.delete(hp);

  return { courses, classes, options, weeks: [...weeks].sort((a, b) => a - b), cancelled, title: raw.title || '', ky: raw.ky || '', source: raw.source || '' };
}
const rank = (c) => { const i = COMP_ORDER.indexOf(c); return i < 0 ? 99 : i; };

// plan: { picked: [maHP], placed: { slot: optionId } }
export function evaluate(model, plan, useWeeks = true) {
  const placed = [];
  for (const [slot, id] of Object.entries(plan.placed || {})) {
    const o = model.options.get(id);
    if (o && o.slot === slot) placed.push(o);
  }
  const clashesOf = (o) => {
    const res = [];
    for (const p of placed) {
      if (p.slot === o.slot) continue;
      const c = firstClash(o, p, useWeeks);
      if (c) res.push({ by: p, a: c[0], b: c[1] });
    }
    return res;
  };
  const placedClash = new Map();
  for (const p of placed) { const c = clashesOf(p); if (c.length) placedClash.set(p.id, c); }

  const courses = [];
  for (const hp of plan.picked || []) {
    const co = model.courses.get(hp);
    if (!co) continue;
    const comps = [];
    for (const [comp, opts] of co.comps) {
      const pid = plan.placed?.[`${hp}|${comp}`];
      let free = 0, blocked = 0, placedItem = null;
      const items = opts.map((o) => {
        if (o.id === pid) return (placedItem = { o, state: 'placed', blockers: placedClash.get(o.id) || [] });
        const b = clashesOf(o);
        b.length ? blocked++ : free++;
        return { o, state: b.length ? 'blocked' : 'free', blockers: b };
      });
      comps.push({ comp, label: compLabel(comp), items, placed: placedItem, free, blocked });
    }
    courses.push({ co, comps });
  }
  const tc = courses.reduce((n, c) => n + (c.comps.some((x) => x.placed) ? c.co.tc : 0), 0);
  return { placed, placedClash, courses, tc };
}

export function searchCourses(model, q, limit = 40) {
  const f = fold(q).trim();
  if (!f) return [];
  const toks = f.split(/\s+/);
  const out = [];
  for (const co of model.courses.values()) {
    if (!toks.every((t) => co.key.includes(t))) continue;
    const h = fold(co.hp), n = fold(co.ten);
    const r = h === f ? 0 : h.startsWith(f) ? 1 : n.startsWith(f) ? 2 : n.includes(f) ? 3 : 4;
    out.push([r, co]);
  }
  out.sort((a, b) => a[0] - b[0] || a[1].hp.localeCompare(b[1].hp));
  return out.slice(0, limit).map((x) => x[1]);
}

// "k71 elitech -k70": mọi từ phải có, từ bắt đầu bằng "-" phải không có.
export function matchFilter(o, q) {
  const toks = fold(q).split(/\s+/).filter(Boolean);
  return toks.every((t) => (t[0] === '-' && t.length > 1 ? !o.key.includes(t.slice(1)) : o.key.includes(t)));
}

// Bản JS của tools/xlsx_to_json.py — dùng khi nạp file .xlsx ngay trên trình duyệt.
const ROW_COLS = [
  ['lop', 'Mã_lớp'], ['kem', 'Mã_lớp_kèm'], ['hp', 'Mã_HP'], ['ghichu', 'Ghi_chú'], ['thu', 'Thứ'], ['tg', 'Thời_gian'],
  ['tuan', 'Tuần'], ['phong', 'Phòng'], ['sldk', 'SLĐK'], ['max', 'SL_Max'], ['tt', 'Trạng_thái'], ['loai', 'Loại_lớp'],
  ['ql', 'Mã_QL'], ['hinhthuc', 'TeachingType'], ['chuy', 'Chú ý'],
];
const COURSE_COLS = [['ten', 'Tên_HP'], ['en', 'Tên_HP_Tiếng_Anh'], ['kl', 'Khối_lượng'], ['khoa', 'Trường_Viện_Khoa']];

export function compactFromTable(table, source = '') {
  const clean = (v) => {
    if (v == null) return '';
    const s = String(v).trim().normalize('NFC');
    return s.toUpperCase() === 'NULL' ? '' : s;
  };
  let h = -1, title = '';
  for (let i = 0; i < Math.min(table.length, 40); i++) {
    const cells = (table[i] || []).map(clean);
    if (cells.includes('Mã_lớp')) { h = i; break; }
    if (!title && cells[0]) title = cells[0];
  }
  if (h < 0) throw new Error("Không tìm thấy dòng tiêu đề có cột 'Mã_lớp'.");
  const header = table[h].map(clean);
  const idx = (name) => header.indexOf(name);
  for (const n of ['Mã_lớp', 'Mã_HP', 'Thứ', 'Thời_gian']) if (idx(n) < 0) throw new Error(`Thiếu cột ${n}.`);
  const kyCol = idx('Kỳ');
  const courses = {}, rows = [];
  let ky = '';
  for (let i = h + 1; i < table.length; i++) {
    const cells = (table[i] || []).map(clean);
    const get = (name) => { const j = idx(name); return j >= 0 ? cells[j] ?? '' : ''; };
    if (!get('Mã_lớp')) continue;
    const hp = get('Mã_HP');
    if (!(hp in courses)) courses[hp] = COURSE_COLS.map(([, n]) => get(n));
    if (!ky && kyCol >= 0) ky = cells[kyCol] || '';
    rows.push(ROW_COLS.map(([, n]) => get(n)));
  }
  return { v: 1, title, ky, source, courseCols: COURSE_COLS.map((c) => c[0]), cols: ROW_COLS.map((c) => c[0]), courses, rows };
}
