import {
  buildModel, evaluate, searchCourses, matchFilter, firstClash, fmtRange, DAY_SHORT, DAY_NAME,
  hasWeek, weekCount, compactFromTable,
} from './model.js';

const LS_KEY = 'xep-tkb:v1';
const HUES = [150, 212, 28, 278, 345, 188, 46, 250, 8, 96, 318, 168];
const SHOW_MAX = 120;
const ORDER = { placed: 0, free: 1, blocked: 2 };
const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
// Phương án mẫu (nạp ở lần mở đầu tiên): slot "MãHP|phần" -> mã lớp
const PRESET = {
  name: 'Cách 19',
  placed: {
    'MI1121E|LT': '176804', 'PE2501|LT': '774793', 'IT3090E|LT': '178507', 'IT3090E|TN': '774648',
    'PE2201|LT': '774030', 'PE1025|LT': '773895', 'MI2020E|LT': '176824', 'IT3190E|LT': '178509',
    'EM1180|LT': '176800', 'SSH1131|LT': '181045', 'IT2022E|LT': '178511',
  },
};

const $ = (id) => document.getElementById(id);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const uniq = (a) => [...new Set(a.filter(Boolean))];

let model = null;
let store = loadStore();
const ui = { open: new Set(), preview: null, week: 0, past: [], future: [], ev: null, results: [], sel: -1 };

/* ---------------- lưu trữ ---------------- */
function loadStore() {
  let s = window.claude?.hot?.data;
  if (!s?.plans) {
    try { s = JSON.parse(localStorage.getItem(LS_KEY)); } catch { s = null; }
  }
  if (!s?.plans?.length) return null;
  s.settings = { useWeeks: true, showBlocked: false, ...s.settings };
  if (!s.plans.some((p) => p.id === s.cur)) s.cur = s.plans[0].id;
  return s;
}
function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(store)); } catch { /* trình duyệt chặn lưu: vẫn chạy được */ }
}
const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const blankPlan = (name) => ({ id: newId(), name, picked: [], placed: {}, colors: {}, filters: {} });
const plan = () => store.plans.find((p) => p.id === store.cur);
const hue = (hp) => HUES[(plan().colors[hp] ?? 0) % HUES.length];

function assignColor(p, hp) {
  if (hp in p.colors) return;
  const used = new Set(Object.values(p.colors));
  let i = 0;
  while (used.has(i) && i < HUES.length) i++;
  p.colors[hp] = i % HUES.length;
}
function pick(p, hp) {
  if (!p.picked.includes(hp)) p.picked.push(hp);
  assignColor(p, hp);
}

function presetPlan() {
  const p = blankPlan(PRESET.name);
  for (const [slot, id] of Object.entries(PRESET.placed)) {
    const o = model.options.get(id);
    if (o && o.slot === slot) { pick(p, o.hp); p.placed[slot] = id; }
  }
  return p;
}

// Bỏ những môn/lớp không còn trong dữ liệu hiện tại.
function sanitize(p) {
  p.picked ||= []; p.placed ||= {}; p.colors ||= {}; p.filters ||= {};
  p.picked = p.picked.filter((hp) => model.courses.has(hp));
  let dropped = 0;
  const placed = {};
  for (const [slot, id] of Object.entries(p.placed)) {
    const o = model.options.get(id);
    if (o) { placed[o.slot] = id; pick(p, o.hp); } else dropped++;
  }
  p.placed = placed;
  return dropped;
}

/* ---------------- lịch sử (hoàn tác) ---------------- */
function commit(fn, msg) {
  const p = plan();
  const before = JSON.stringify(p);
  fn(p);
  if (JSON.stringify(p) === before) return;
  ui.past.push(before);
  if (ui.past.length > 100) ui.past.shift();
  ui.future = [];
  save();
  render();
  const m = typeof msg === 'function' ? msg() : msg;
  if (m) toast(m, true);
}
function swapPlan(snap) {
  const i = store.plans.findIndex((x) => x.id === store.cur);
  store.plans[i] = JSON.parse(snap);
  save();
  render();
}
function undo() {
  if (!ui.past.length) return;
  ui.future.push(JSON.stringify(plan()));
  swapPlan(ui.past.pop());
}
function redo() {
  if (!ui.future.length) return;
  ui.past.push(JSON.stringify(plan()));
  swapPlan(ui.future.pop());
}

/* ---------------- thao tác ---------------- */
function addCourse(hp) {
  ui.open.add(hp);
  commit((p) => pick(p, hp));
  document.getElementById('c-' + hp)?.scrollIntoView({ block: 'nearest' });
}
function removeCourse(hp) {
  ui.open.delete(hp);
  commit((p) => {
    p.picked = p.picked.filter((x) => x !== hp);
    for (const k of Object.keys(p.placed)) if (k.startsWith(hp + '|')) delete p.placed[k];
    delete p.colors[hp];
    delete p.filters[hp];
  }, `Đã bỏ môn ${hp}`);
}
function placeOption(id) {
  const o = model.options.get(id);
  if (!o) return;
  if (plan().placed[o.slot] === id) return unplace(o.slot);
  const removed = [];
  ui.preview = null;
  commit((p) => {
    pick(p, o.hp);
    for (const [slot, pid] of Object.entries(p.placed)) {
      if (slot === o.slot) continue;
      const q = model.options.get(pid);
      if (q && firstClash(o, q, store.settings.useWeeks)) { delete p.placed[slot]; removed.push(q); }
    }
    p.placed[o.slot] = id;
  }, () => removed.length ? `Đã đặt ${o.hp} ${o.id} và gỡ ${removed.map((q) => `${q.hp} ${q.id}`).join(', ')} vì trùng giờ` : null);
}
function unplace(slot) {
  const id = plan().placed[slot];
  commit((p) => { delete p.placed[slot]; }, `Đã gỡ ${slot.split('|')[0]} ${id}`);
}

/* ---------------- vẽ giao diện ---------------- */
function render() {
  if (!model) return;
  ui.ev = evaluate(model, plan(), store.settings.useWeeks);
  renderPlanBar();
  renderCourses();
  renderBoard();
  renderSummary();
  $('undo').disabled = !ui.past.length;
  $('redo').disabled = !ui.future.length;
}

function renderPlanBar() {
  $('planSel').innerHTML = store.plans.map((p) => `<option value="${esc(p.id)}"${p.id === store.cur ? ' selected' : ''}>${esc(p.name || 'Không tên')}</option>`).join('');
  if (document.activeElement !== $('planName')) $('planName').value = plan().name || '';
}

function courseStatus(c) {
  const n = c.comps.length;
  const done = c.comps.filter((x) => x.placed).length;
  const dead = c.comps.filter((x) => !x.placed && !x.free);
  if (dead.length) return ['bad', n > 1 ? `Hết lớp: ${dead.map((d) => d.label).join(', ')}` : 'Hết lớp'];
  if (done === n) return ['ok', 'Đã xếp'];
  if (done) return ['', `Đã xếp ${done}/${n} phần`];
  return ['', `Còn ${c.comps.reduce((s, x) => s + x.free, 0)} lớp`];
}

function renderCourses() {
  const box = $('courses');
  if (!ui.ev.courses.length) {
    box.innerHTML = `<div class="empty-state"><p>Phương án này chưa có môn nào. Gõ mã hoặc tên môn vào ô “Thêm môn” phía trên.</p><button type="button" data-act="preset">Nạp phương án mẫu</button></div>`;
    return;
  }
  box.innerHTML = ui.ev.courses.map(courseCard).join('');
}

function courseCard(c) {
  const { co } = c;
  const open = ui.open.has(co.hp);
  const [cls, txt] = courseStatus(c);
  const parts = c.comps.length > 1 ? ' · ' + c.comps.map((x) => x.label).join(' + ') : '';
  return `<article class="course" id="c-${esc(co.hp)}" style="--h:${hue(co.hp)}" data-hp="${esc(co.hp)}">
  <div class="chead">
    <button type="button" class="ctoggle" data-act="toggle" aria-expanded="${open}">
      <span class="ccode">${esc(co.hp)}</span><span class="cname">${esc(co.ten)}</span>
      <span class="cmeta">${esc(co.kl || '?')} · ${co.nOpts} lựa chọn${esc(parts)}</span>
    </button>
    <span class="pill ${cls}">${esc(txt)}</span>
    <button type="button" class="x" data-act="remove" aria-label="Bỏ môn ${esc(co.hp)}" title="Bỏ môn">×</button>
  </div>
  ${open ? `<div class="cbody">
    <input class="cfilter" value="${esc(plan().filters[co.hp] || '')}" placeholder="Lọc lớp: K71, ELITECH, -K70, D3…" aria-label="Lọc lớp ${esc(co.hp)}">
    <div class="optlist">${optList(c)}</div>
  </div>` : ''}
</article>`;
}

function optList(c) {
  const f = plan().filters[c.co.hp] || '';
  const showBlocked = store.settings.showBlocked;
  return c.comps.map((cp) => {
    const matched = cp.items.filter((i) => !f || matchFilter(i.o, f));
    const hidden = showBlocked ? 0 : matched.filter((i) => i.state === 'blocked').length;
    const items = (showBlocked ? matched : matched.filter((i) => i.state !== 'blocked'))
      .sort((a, b) => ORDER[a.state] - ORDER[b.state]);
    const dead = !cp.placed && !cp.free;
    let foot = '';
    if (items.length > SHOW_MAX) foot += `<p class="more">Còn ${items.length - SHOW_MAX} lớp nữa — gõ vào ô lọc để thu hẹp.</p>`;
    if (hidden) foot += `<p class="more">Đã ẩn ${hidden} lớp bị loại vì trùng giờ. <button type="button" class="linkbtn" data-act="showblocked">Hiện</button></p>`;
    if (f && matched.length < cp.items.length) foot += `<p class="more">${cp.items.length - matched.length} lớp không khớp bộ lọc.</p>`;
    if (!items.length && !foot) foot = '<p class="more">Không có lớp nào.</p>';
    return `<div class="comp">
  <h4>${esc(cp.label)} <small class="${dead ? 'bad' : ''}">${dead ? 'Không còn lớp nào xếp được' : `${cp.free} lớp xếp được`}${cp.blocked ? ` · ${cp.blocked} bị loại` : ''}</small></h4>
  <div class="pieces">${items.slice(0, SHOW_MAX).map(piece).join('')}</div>${foot}
</div>`;
  }).join('');
}

const sessText = (s) => (s.d ? `${DAY_SHORT[s.d]} ${fmtRange(s)}` : 'không có lịch');
const shortWeeks = (s) => weekCount(s.w) < 12;

function piece(i) {
  const { o, state, blockers } = i;
  const m = o.main;
  const sl = m.max ? `${m.sldk || 0}/${m.max}` : '';
  const right = state === 'placed'
    ? '<span class="on">Đang xếp</span>'
    : `<span class="tag">${esc([m.tt, sl].filter(Boolean).join(' · '))}</span>`;
  const sess = o.sessions.map((s) => `<li>${s.d ? `<b>${DAY_SHORT[s.d]}</b>${fmtRange(s)}` : '<b>–</b>Không có lịch cố định'}${s.room ? ' · ' + esc(s.room) : ''} · ${esc(s.loai)}${shortWeeks(s) ? ` <span class="wkl">· tuần ${esc(s.wk)}</span>` : ''}</li>`).join('');
  const note = uniq([...o.parts.map((p) => p.ghichu), m.ql, m.hinhthuc]).join(' · ');
  const chuy = uniq(o.parts.map((p) => p.chuy)).join(' · ');
  const why = blockers.length
    ? `<div class="why">${state === 'placed' ? 'Đang trùng' : 'Trùng'}: ${blockers.map((b) => `${esc(b.by.hp)} ${esc(b.by.id)} (${sessText(b.b)})`).join('; ')}</div>`
    : '';
  const title = state === 'placed' ? 'Bấm để gỡ khỏi lưới' : state === 'blocked' ? 'Bấm để đặt đè (gỡ lớp đang trùng)' : 'Bấm hoặc kéo vào lưới để đặt';
  return `<div class="piece ${state}" draggable="true" tabindex="0" role="button" aria-pressed="${state === 'placed'}" data-opt="${esc(o.id)}" title="${title}">
  <div class="ptop"><b>${esc(o.id)}</b>${o.parts.length > 1 ? `<span class="kem">kèm ${esc(o.parts[0].id)}</span>` : ''}${right}</div>
  <ul class="sess">${sess}</ul>
  ${note ? `<div class="note">${esc(note)}</div>` : ''}${chuy ? `<div class="chuy">Chú ý: ${esc(chuy)}</div>` : ''}${why}
</div>`;
}

function layoutLanes(items) {
  items.sort((a, b) => a.s.s - b.s.s || a.s.e - b.s.e);
  let cluster = [], laneEnds = [], end = -1;
  const flush = () => { for (const it of cluster) it.n = laneEnds.length; cluster = []; laneEnds = []; };
  for (const it of items) {
    if (cluster.length && it.s.s >= end) flush();
    let lane = laneEnds.findIndex((e) => e <= it.s.s);
    if (lane < 0) { lane = laneEnds.length; laneEnds.push(0); }
    laneEnds[lane] = it.s.e;
    it.lane = lane;
    cluster.push(it);
    end = Math.max(end, it.s.e);
  }
  if (cluster.length) flush();
}

function renderBoard() {
  const ev = ui.ev, p = plan(), wk = ui.week;
  const inWeek = (s) => !wk || hasWeek(s.w, wk);
  const prev = ui.preview ? model.options.get(ui.preview) : null;
  const previewing = prev && !ev.placed.includes(prev);

  const confl = new Set();
  for (const list of ev.placedClash.values()) for (const c of list) confl.add(c.a);
  const hit = new Set();
  let replaced = null, prevBad = new Set();
  if (previewing) {
    replaced = p.placed[prev.slot] || null;
    for (const q of ev.placed) {
      if (q.slot === prev.slot) continue;
      for (const a of prev.sessions) for (const b of q.sessions) {
        if (firstClash({ sessions: [a] }, { sessions: [b] }, store.settings.useWeeks)) { hit.add(q.id); prevBad.add(a); }
      }
    }
  }

  const blocks = [];
  for (const o of ev.placed) for (const s of o.sessions) if (s.d && inWeek(s)) blocks.push({ o, s });
  const ghosts = previewing ? prev.sessions.filter((s) => s.d && inWeek(s)) : [];
  const all = [...blocks.map((b) => b.s), ...ghosts];
  let t0 = 390, t1 = 1065;
  for (const s of all) { t0 = Math.min(t0, s.s); t1 = Math.max(t1, s.e); }
  t0 = Math.floor(t0 / 30) * 30;
  t1 = Math.ceil(t1 / 30) * 30;
  const days = [2, 3, 4, 5, 6, 7];
  if (all.some((s) => s.d === 8)) days.push(8);

  const ppm = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ppm')) || 1.05;
  const y = (m) => ((m - t0) * ppm).toFixed(1);
  const hgt = (s) => Math.max(18, (s.e - s.s) * ppm - 2).toFixed(1);

  const lines = [];
  for (let m = t0; m <= t1; m += 30) lines.push(`<div class="hl${m % 60 ? ' half' : ''}" style="top:${y(m)}px"></div>`);
  const labels = [];
  for (let m = Math.ceil(t0 / 60) * 60; m <= t1; m += 60) labels.push(`<span style="top:${y(m)}px">${m / 60}h</span>`);
  const lunch = t0 <= 705 && t1 >= 750 ? `<div class="lunch" style="top:${y(705)}px;height:${(45 * ppm).toFixed(1)}px">Nghỉ trưa</div>` : '';

  const cols = days.map((d) => {
    const items = blocks.filter((b) => b.s.d === d);
    layoutLanes(items);
    const html = items.map((it) => {
      const { o, s } = it;
      const co = model.courses.get(o.hp);
      const w = 100 / it.n;
      const cls = ['blk', s.e - s.s < 80 && 'short', confl.has(s) && 'conf', replaced === o.id && 'fade', hit.has(o.id) && 'hit'].filter(Boolean).join(' ');
      const tip = `${o.hp} ${co.ten}\n${s.cls} · ${s.loai} · ${DAY_NAME[s.d]} ${fmtRange(s)}${s.room ? ' · ' + s.room : ''}\nTuần: ${s.wk || 'không ghi'}`;
      return `<div class="${cls}" style="--h:${hue(o.hp)};top:${y(s.s)}px;height:${hgt(s)}px;left:calc(${(it.lane * w).toFixed(3)}% + 2px);width:calc(${w.toFixed(3)}% - 4px)" data-opt="${esc(o.id)}" data-hp="${esc(o.hp)}" title="${esc(tip)}">
  <div class="bt">${fmtRange(s)}</div>
  <div class="bn"><b>${esc(o.hp)}</b> ${esc(co.ten)}</div>
  <div class="bm">${esc(s.cls)}${s.room ? ' · ' + esc(s.room) : ''}${s.loai !== 'LT+BT' ? ' · ' + esc(s.loai) : ''}${shortWeeks(s) ? ' · tuần ' + esc(s.wk) : ''}</div>
  <button type="button" class="bx" data-act="unplace" data-slot="${esc(o.slot)}" aria-label="Gỡ ${esc(o.hp)} ${esc(o.id)}">×</button>
</div>`;
    }).join('');
    const gh = ghosts.filter((s) => s.d === d).map((s) =>
      `<div class="ghost${prevBad.has(s) ? ' bad' : ''}" style="--h:${hue(prev.hp)};top:${y(s.s)}px;height:${hgt(s)}px;left:2px;right:2px">${fmtRange(s)} · ${esc(prev.hp)} ${esc(s.cls)}</div>`).join('');
    return `<div class="day" data-d="${d}">${html}${gh}</div>`;
  }).join('');

  $('grid').innerHTML = `<div class="ghead" style="--days:${days.length}"><div></div>${days.map((d) => `<div>${DAY_NAME[d]}</div>`).join('')}</div>
<div class="gbody" style="--days:${days.length};height:${((t1 - t0) * ppm + 12).toFixed(0)}px">${lines.join('')}${lunch}<div class="tcol">${labels.join('')}</div>${cols}</div>`;

  const nofix = ev.placed.filter((o) => o.sessions.some((s) => !s.d));
  $('nofix').innerHTML = nofix.length
    ? `<span class="muted">Không có lịch cố định:</span>${nofix.map((o) => `<span class="chip" style="--h:${hue(o.hp)}">${esc(o.hp)} ${esc(o.id)}</span>`).join('')}`
    : '';

  const total = ev.courses.reduce((n, c) => n + c.comps.length, 0);
  const done = ev.courses.reduce((n, c) => n + c.comps.filter((x) => x.placed).length, 0);
  const nConf = pairs().length;
  $('stat').innerHTML = `<b>${done}</b>/${total} phần đã xếp · <b>${ev.tc}</b> TC${nConf ? ` · <span class="bad">${nConf} chỗ trùng giờ</span>` : ''}${wk ? ` · đang xem tuần ${wk}` : ''}`;
}

function pairs() {
  const seen = new Set(), out = [];
  for (const [id, list] of ui.ev.placedClash) {
    for (const c of list) {
      const k = [id, c.by.id].sort().join('~');
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ o: model.options.get(id), ...c });
    }
  }
  return out;
}

function summaryRows() {
  const rows = [];
  for (const c of ui.ev.courses) {
    c.comps.forEach((cp, k) => {
      const o = cp.placed?.o;
      rows.push({
        c, cp, first: k === 0,
        reg: o ? o.id : '', kem: o && o.parts.length > 1 ? o.parts[0].id : '',
        lich: o ? o.sessions.map((s) => `${sessText(s)}${s.room ? ' ' + s.room : ''}`).join(', ') : '',
        state: o ? 'ok' : cp.free ? 'todo' : 'bad',
      });
    });
  }
  return rows;
}

function renderSummary() {
  const rows = summaryRows();
  const cs = pairs();
  $('warn').innerHTML = cs.length
    ? `<b>Phương án đang có lớp trùng giờ</b>${store.settings.useWeeks ? '' : ' (đang không xét tuần học)'}:<ul>${cs.map((x) => `<li>${esc(x.o.hp)} ${esc(x.o.id)} và ${esc(x.by.hp)} ${esc(x.by.id)}: ${DAY_NAME[x.a.d]} ${fmtRange(x.a)} / ${fmtRange(x.b)}</li>`).join('')}</ul>`
    : '';
  if (!rows.length) { $('sumTable').innerHTML = '<tbody><tr><td class="muted">Chưa có môn nào.</td></tr></tbody>'; return; }
  $('sumTable').innerHTML = `<thead><tr><th>Mã HP</th><th>Tên môn</th><th>Phần</th><th>Mã lớp</th><th>Lớp kèm</th><th>Lịch</th><th>TC</th></tr></thead>
<tbody>${rows.map((r) => `<tr class="${r.state}" style="--h:${hue(r.c.co.hp)}">
  <td class="code">${r.first ? `<span class="sw"></span>${esc(r.c.co.hp)}` : ''}</td>
  <td>${r.first ? esc(r.c.co.ten) : ''}</td>
  <td>${esc(r.cp.label)}</td>
  <td class="code reg">${r.reg ? esc(r.reg) : r.state === 'bad' ? 'Hết lớp' : 'Chưa xếp'}</td>
  <td class="code">${esc(r.kem)}</td>
  <td>${esc(r.lich)}</td>
  <td>${r.first ? r.c.co.tc : ''}</td>
</tr>`).join('')}</tbody>
<tfoot><tr><td colspan="6">${ui.ev.courses.length} môn · ${rows.filter((r) => r.reg).length}/${rows.length} phần đã xếp</td><td>${ui.ev.tc}</td></tr></tfoot>`;
}

/* ---------------- tìm môn ---------------- */
function renderResults() {
  const box = $('results');
  const q = $('q').value.trim();
  if (!q) { box.hidden = true; return; }
  const picked = new Set(plan().picked);
  box.innerHTML = ui.results.length
    ? ui.results.map((co, i) => `<li><button type="button" role="option" data-hp="${esc(co.hp)}" class="${picked.has(co.hp) ? 'added' : ''}${i === ui.sel ? ' on' : ''}" aria-selected="${i === ui.sel}">
  <b>${esc(co.hp)}</b><span>${esc(co.ten)}</span><small>${esc(co.kl || '?')} · ${co.nOpts} lựa chọn${picked.has(co.hp) ? ' · đã thêm' : ''}</small></button></li>`).join('')
    : '<li class="empty">Không tìm thấy môn nào.</li>';
  box.hidden = false;
  box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
}
function chooseResult(hp) {
  $('q').value = '';
  $('results').hidden = true;
  addCourse(hp);
  $('q').focus();
}

/* ---------------- tiện ích ---------------- */
let toastTimer = 0;
function toast(msg, withUndo = false) {
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${withUndo ? '<button type="button" data-act="undo">Hoàn tác</button>' : ''}`;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 5000);
}
async function copy(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  } catch {
    $('ioText').value = text;
    document.querySelector('.io').open = true;
    $('ioText').select();
    toast('Trình duyệt chặn sao chép tự động — nội dung đã ở trong ô bên dưới, bấm Ctrl+C.');
  }
}
function planJSON() {
  const p = plan();
  return JSON.stringify({ app: 'xep-tkb', v: 1, ky: model.ky, plan: { name: p.name, picked: p.picked, placed: p.placed, colors: p.colors, filters: p.filters } }, null, 1);
}
function importPlan(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return toast('JSON không hợp lệ.'); }
  const src = obj?.plan || obj;
  if (!src || typeof src.placed !== 'object') return toast('Không thấy dữ liệu phương án trong JSON này.');
  const p = { ...blankPlan((src.name || 'Phương án') + ' (nhập)'), picked: [...(src.picked || [])], placed: { ...src.placed }, colors: { ...(src.colors || {}) }, filters: { ...(src.filters || {}) } };
  const dropped = sanitize(p);
  store.plans.push(p);
  store.cur = p.id;
  ui.past = []; ui.future = [];
  save();
  render();
  toast(`Đã nhập “${p.name}”${dropped ? `, bỏ ${dropped} lớp không còn trong dữ liệu` : ''}.`);
}

// IndexedDB: giữ file .xlsx người dùng nạp (quá lớn cho localStorage)
function idb(mode, fn) {
  return new Promise((res, rej) => {
    const r = indexedDB.open('xep-tkb', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction('kv', mode);
      const q = fn(tx.objectStore('kv'));
      tx.oncomplete = () => res(q?.result);
      tx.onerror = () => rej(tx.error);
    };
  });
}
const idbGet = (k) => idb('readonly', (s) => s.get(k));
const idbSet = (k, v) => idb('readwrite', (s) => s.put(v, k));
const idbDel = (k) => idb('readwrite', (s) => s.delete(k));

async function fetchJSON(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!res.body) return res.json();
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
    onProgress(n);
  }
  const buf = new Uint8Array(n);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}

async function loadXLSX(file) {
  toast(`Đang đọc ${file.name}…`);
  if (!window.XLSX) {
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = XLSX_URL;
      s.onload = res;
      s.onerror = () => rej(new Error('không tải được thư viện đọc Excel'));
      document.head.appendChild(s);
    });
  }
  const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
  let raw = null, err = null;
  for (const name of wb.SheetNames) {
    const table = window.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: null });
    try { raw = compactFromTable(table, file.name); break; } catch (e) { err = e; }
  }
  if (!raw) throw err || new Error('file trống');
  setData(raw, 'custom');
  try { await idbSet('custom', raw); } catch { /* không lưu được thì chỉ dùng trong phiên này */ }
  toast(`Đã nạp ${file.name}: ${model.classes.size.toLocaleString('vi-VN')} lớp.`);
}

function setData(raw, src) {
  model = buildModel(raw);
  const upd = /(\d{1,2}[./]\d{1,2}[./]\d{4})/.exec(raw.title || '')?.[1];
  $('dataInfo').textContent = `Kỳ ${model.ky || '?'}${upd ? ` · cập nhật ${upd}` : ''} · ${model.classes.size.toLocaleString('vi-VN')} lớp · ${model.courses.size.toLocaleString('vi-VN')} học phần${src === 'custom' ? ' · file bạn nạp' : ''}`;
  $('srcInfo').textContent = src === 'custom'
    ? `Đang dùng file bạn nạp (${raw.source || 'không tên'}), lưu trên trình duyệt này.`
    : `Đang dùng dữ liệu đi kèm trang: ${raw.title || 'data/tkb.json'}.`;
  $('resetData').hidden = src !== 'custom';
  if (!store) {
    const p = presetPlan();
    store = { v: 1, plans: [p], cur: p.id, settings: { useWeeks: true, showBlocked: false } };
  }
  let dropped = 0;
  for (const p of store.plans) dropped += sanitize(p);
  $('weekSel').innerHTML = `<option value="0">Tất cả tuần</option>${model.weeks.map((k) => `<option value="${k}">Tuần ${k}</option>`).join('')}`;
  if (!model.weeks.includes(ui.week)) ui.week = 0;
  $('weekSel').value = String(ui.week);
  $('useWeeks').checked = store.settings.useWeeks;
  $('showBlocked').checked = store.settings.showBlocked;
  ui.past = []; ui.future = [];
  save();
  render();
  if (dropped) toast(`${dropped} lớp trong phương án không còn trong dữ liệu nên đã được gỡ.`);
}

/* ---------------- sự kiện ---------------- */
function bind() {
  // tìm môn
  $('q').addEventListener('input', () => {
    if (!model) return;
    ui.results = searchCourses(model, $('q').value, 40);
    ui.sel = ui.results.length ? 0 : -1;
    renderResults();
  });
  $('q').addEventListener('keydown', (e) => {
    if ($('results').hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = ui.results.length;
      if (n) { ui.sel = (ui.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; renderResults(); }
    } else if (e.key === 'Enter' && ui.sel >= 0) {
      e.preventDefault();
      chooseResult(ui.results[ui.sel].hp);
    } else if (e.key === 'Escape') {
      $('results').hidden = true;
    }
  });
  $('q').addEventListener('focus', () => { if ($('q').value.trim() && model) renderResults(); });
  $('results').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-hp]');
    if (b) chooseResult(b.dataset.hp);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search')) $('results').hidden = true; });

  // danh sách môn & các mảnh lớp
  const courses = $('courses');
  courses.addEventListener('click', (e) => {
    if (!model) return;
    const act = e.target.closest('[data-act]');
    const hp = e.target.closest('[data-hp]')?.dataset.hp;
    if (act) {
      const a = act.dataset.act;
      if (a === 'toggle') { ui.open.has(hp) ? ui.open.delete(hp) : ui.open.add(hp); renderCourses(); }
      else if (a === 'remove') removeCourse(hp);
      else if (a === 'showblocked') { store.settings.showBlocked = true; $('showBlocked').checked = true; save(); render(); }
      else if (a === 'preset') { const p = presetPlan(); store.plans.push(p); store.cur = p.id; ui.past = []; ui.future = []; save(); render(); }
      return;
    }
    const pc = e.target.closest('.piece');
    if (pc) placeOption(pc.dataset.opt);
  });
  courses.addEventListener('keydown', (e) => {
    const pc = e.target.closest('.piece');
    if (pc && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); placeOption(pc.dataset.opt); }
  });
  courses.addEventListener('input', (e) => {
    if (!e.target.classList.contains('cfilter')) return;
    const hp = e.target.closest('[data-hp]').dataset.hp;
    plan().filters[hp] = e.target.value;
    save();
    const c = ui.ev.courses.find((x) => x.co.hp === hp);
    e.target.closest('.course').querySelector('.optlist').innerHTML = optList(c);
  });
  const setPreview = (id) => { if (ui.preview !== id) { ui.preview = id; renderBoard(); } };
  courses.addEventListener('mouseover', (e) => {
    const pc = e.target.closest('.piece');
    if (pc && pc.dataset.opt !== ui.preview) setPreview(pc.dataset.opt);
  });
  courses.addEventListener('mouseout', (e) => {
    const pc = e.target.closest('.piece');
    if (pc && !pc.contains(e.relatedTarget)) setPreview(null);
  });
  courses.addEventListener('focusin', (e) => { const pc = e.target.closest('.piece'); if (pc) setPreview(pc.dataset.opt); });
  courses.addEventListener('focusout', (e) => { if (e.target.closest('.piece')) setPreview(null); });
  courses.addEventListener('dragstart', (e) => {
    const pc = e.target.closest('.piece');
    if (!pc) return;
    e.dataTransfer.setData('text/plain', pc.dataset.opt);
    e.dataTransfer.effectAllowed = 'copy';
    setPreview(pc.dataset.opt);
  });
  courses.addEventListener('dragend', () => { $('gridwrap').classList.remove('drop'); setPreview(null); });

  // lưới
  const gw = $('gridwrap');
  gw.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; gw.classList.add('drop'); });
  gw.addEventListener('dragleave', (e) => { if (!gw.contains(e.relatedTarget)) gw.classList.remove('drop'); });
  gw.addEventListener('drop', (e) => {
    e.preventDefault();
    gw.classList.remove('drop');
    const id = e.dataTransfer.getData('text/plain');
    if (id) placeOption(id);
  });
  gw.addEventListener('click', (e) => {
    const x = e.target.closest('[data-act="unplace"]');
    if (x) { e.stopPropagation(); return unplace(x.dataset.slot); }
    const b = e.target.closest('.blk');
    if (!b) return;
    const hp = b.dataset.hp;
    ui.open.add(hp);
    renderCourses();
    const card = document.getElementById('c-' + hp);
    if (card) {
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      card.classList.remove('flash');
      void card.offsetWidth;
      card.classList.add('flash');
    }
  });

  // thanh công cụ
  $('weekSel').addEventListener('change', () => { ui.week = +$('weekSel').value; renderBoard(); });
  $('useWeeks').addEventListener('change', () => { store.settings.useWeeks = $('useWeeks').checked; save(); render(); });
  $('showBlocked').addEventListener('change', () => { store.settings.showBlocked = $('showBlocked').checked; save(); render(); });
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  $('clearAll').addEventListener('click', () => model && commit((p) => { p.placed = {}; }, 'Đã gỡ hết lớp khỏi lưới'));
  $('toast').addEventListener('click', (e) => { if (e.target.closest('[data-act="undo"]')) { undo(); $('toast').classList.remove('show'); } });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); }
  });

  // phương án
  const ready = () => !!(model && store);
  $('planSel').addEventListener('change', () => {
    if (!ready()) return; store.cur = $('planSel').value; ui.past = []; ui.future = []; save(); render(); });
  $('planName').addEventListener('input', () => {
    plan().name = $('planName').value;
    save();
    const opt = $('planSel').selectedOptions[0];
    if (opt) opt.textContent = plan().name || 'Không tên';
  });
  $('planNew').addEventListener('click', () => {
    if (!ready()) return;
    const p = blankPlan(`Phương án ${store.plans.length + 1}`);
    store.plans.push(p); store.cur = p.id; ui.past = []; ui.future = []; save(); render();
    $('q').focus();
  });
  $('planDup').addEventListener('click', () => {
    if (!ready()) return;
    const p = { ...JSON.parse(JSON.stringify(plan())), id: newId() };
    p.name = `${p.name} (bản sao)`;
    store.plans.push(p); store.cur = p.id; ui.past = []; ui.future = []; save(); render();
    toast('Đã nhân bản phương án — giờ bạn có thể thử đổi lớp mà không mất bản cũ.');
  });
  let delArmed = 0;
  $('planDel').addEventListener('click', () => {
    if (!ready()) return;
    const b = $('planDel');
    if (!delArmed) {
      b.textContent = 'Xoá thật?';
      delArmed = setTimeout(() => { b.textContent = 'Xoá'; delArmed = 0; }, 3000);
      return;
    }
    clearTimeout(delArmed); delArmed = 0; b.textContent = 'Xoá';
    store.plans = store.plans.filter((p) => p.id !== store.cur);
    if (!store.plans.length) store.plans.push(blankPlan('Phương án 1'));
    store.cur = store.plans[0].id;
    ui.past = []; ui.future = [];
    save(); render();
    toast('Đã xoá phương án.');
  });

  // xuất / nhập
  $('copyTsv').addEventListener('click', () => {
    if (!model) return;
    const rows = summaryRows().map((r) => [r.c.co.hp, r.c.co.ten, r.cp.label, r.reg || 'Chưa xếp', r.kem, r.lich, r.first ? r.c.co.tc : ''].join('\t'));
    copy(['Mã HP\tTên môn\tPhần\tMã lớp\tLớp kèm\tLịch\tTC', ...rows].join('\n'), 'Đã sao chép bảng (dán được vào Excel/Sheets).');
  });
  $('copyCodes').addEventListener('click', () => {
    if (!model) return;
    const codes = summaryRows().filter((r) => r.reg).map((r) => r.reg);
    if (!codes.length) return toast('Chưa có lớp nào được xếp.');
    copy(codes.join('\n'), `Đã sao chép ${codes.length} mã lớp.`);
  });
  $('ioExport').addEventListener('click', () => { if (!model) return; $('ioText').value = planJSON(); $('ioText').select(); });
  $('ioDownload').addEventListener('click', () => {
    if (!model) return;
    try {
      const url = URL.createObjectURL(new Blob([planJSON()], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `${(plan().name || 'phuong-an').replace(/[^\p{L}\p{N}_-]+/gu, '-')}.json` });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Nếu không thấy file tải về, dùng “Xuất ra ô” rồi sao chép.');
    } catch { $('ioText').value = planJSON(); }
  });
  $('ioImport').addEventListener('click', () => model && importPlan($('ioText').value));
  $('ioFile').addEventListener('click', () => $('fileJson').click());
  $('fileJson').addEventListener('change', async () => {
    const f = $('fileJson').files[0];
    if (f && model) importPlan(await f.text());
    $('fileJson').value = '';
  });
  $('xlsxBtn').addEventListener('click', () => $('fileXlsx').click());
  $('fileXlsx').addEventListener('change', async () => {
    const f = $('fileXlsx').files[0];
    $('fileXlsx').value = '';
    if (!f) return;
    try { await loadXLSX(f); } catch (e) { toast(`Không đọc được file: ${e.message}`); }
  });
  $('resetData').addEventListener('click', async () => {
    try { await idbDel('custom'); } catch { /* bỏ qua */ }
    await loadDefault();
    toast('Đã quay về dữ liệu gốc.');
  });
}

async function loadDefault() {
  const raw = await fetchJSON('data/tkb.json', (n) => { $('dataInfo').textContent = `Đang tải dữ liệu… ${(n / 1048576).toFixed(1)} MB`; });
  setData(raw, 'default');
}

async function boot() {
  bind();
  window.claude?.hot?.snapshot?.(() => store);
  $('grid').innerHTML = '<p class="loading">Đang tải thời khoá biểu…</p>';
  let custom = null;
  try { custom = await idbGet('custom'); } catch { /* không có IndexedDB */ }
  try {
    if (custom?.rows) setData(custom, 'custom');
    else await loadDefault();
  } catch (e) {
    $('dataInfo').textContent = 'Chưa có dữ liệu';
    $('grid').innerHTML = `<p class="loading">Không tải được <code>data/tkb.json</code> (${esc(e.message)}).<br>Nếu bạn mở thẳng file index.html trên máy, hãy chạy <code>python -m http.server</code> trong thư mục này rồi mở <code>http://localhost:8000</code>, hoặc nạp file .xlsx ở mục “Nhập / xuất” bên dưới.</p>`;
    document.querySelector('.io').open = true;
  }
}

boot();
