import { clamp, makeCanvas, TAU } from './util.js';
import { extractPalette, analyze, rulePalette, hsl, contrastText } from './color.js';
import { getRecipe, rankRecipes, genericName, recipeColors, recipeLabel } from './recipes.js';
import { openCropper } from './crop.js';
import { loadTex, onTexReady } from './tex.js';
import { GLOW_COLORS, ETCH_PATTERNS, ZOE_ANIMS, ZOE_N, stepLiquid } from './effects.js';
import {
  buildDiscLayer, drawDisc, drawDiscShadow, makeFlakes, GEO,
  MATERIAL_OPTIONS, FIELD_OPTIONS, ADD_OPTIONS, FINISH_OPTIONS, loadFlowerSprites, addParams,
} from './disc.js';
import { renderPhoto, drawCover, newSticker, hitSticker, clampOffset, FILTERS, STICKERS, syncStickerIds } from './cover.js';
import * as P from './projects.js';
import { renderMockup, drawBackground, layoutGeom, LAYOUTS, BGS, ORIENTS, mockupSize } from './mockup.js';
import { LABEL_STYLES } from './label.js';
import { FONT_OPTIONS } from './fonts.js';
import { makeDemoPhoto } from './demo.js';
import { initVideo } from './video.js';
import { Mp4Muxer } from './mp4.js';

const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const ADD_KEYS = ADD_OPTIONS.map((o) => o.v);
const emptyAdd = () => Object.fromEntries(ADD_KEYS.map((k) => [k, false]));
const COLOR_RULES = [
  { v: 'recipe', label: '风格默认' },
  { v: 'main', label: '取主色' },
  { v: 'mix', label: '混色' },
  { v: 'mood', label: '情绪色' },
  { v: 'mono', label: '单色' },
];

const state = {
  img: null,
  srcImg: null, // 裁剪前的原图
  crop: null, // 上次裁剪的位置
  A: null,
  photoVer: 0,
  info: {
    artist: 'YOUR NAME',
    album: 'Untitled',
    tracks: 'Intro\nFirst Light\nMidnight Drive\nNo Signal\nOutro',
    mood: '',
  },
  cover: { zoom: 1, ox: 0, oy: 0, filter: 'none', grain: 0.12, vignette: 0.15, shrink: true, wear: false, stickers: [] },
  disc: {
    recipe: null, modified: false, material: 'translucent', field: 'none', fieldAmt: 0.5, add: emptyAdd(),
    density: 0.5, size: 0.5, amounts: {}, finish: 'none', colors: { base: '#e66666', a1: '#993333', a2: '#ffdddd' },
    colorRule: 'recipe', seed: 20261110, versionName: '', versionAuto: true,
    etch: '', etchPattern: 'etch_42', zoeAnim: 'bloom', glowColor: '#7dffa8',
  },
  labelMode: 'auto',
  labelAuto: { style: 'solid', bg: '#111111', fg: '#ffffff' },
  labelCustom: null,
  mockup: { layout: 'slide', bg: 'white', showName: true, orient: 'landscape' },
  view: 'mockup',
  tab: 'start',
  spinning: true,
  rotation: 0,
  side: 'A', // 有背面蚀刻时可以翻到 B 面
  lightsOff: false, // 夜光：关灯看
  strobe: false, // 动画唱片：频闪播放
  light: -0.8,
  selected: null,
  slot: 'base',
  interacting: false,
};

// ---------------- 缓存 ----------------
const cache = {};
function memo(name, key, build) {
  const c = cache[name];
  if (c && c.key === key) return c.val;
  const val = build();
  cache[name] = { key, val };
  return val;
}
const duo = () => (state.A ? [hsl(state.A.vivid.h, 0.75, 0.24), hsl(state.A.vivid.h, 0.3, 0.94)] : null);
const photoKey = (res) => {
  const c = state.cover;
  return [state.photoVer, res, c.zoom, c.ox, c.oy, c.filter, c.grain, c.vignette].join('|');
};
const getPhoto = (res) => memo(`photo${res}`, photoKey(res), () => renderPhoto(state.img, state.cover, res, duo()));

function labelResolved() {
  const info = state.info, d = state.disc;
  if (state.labelMode === 'custom' && state.labelCustom) {
    const c = state.labelCustom;
    return {
      style: c.style, bg: c.bg, fg: c.fg, accent: c.accent || d.colors.a1,
      artist: c.artist || info.artist, album: c.album || info.album, tracks: c.tracks || info.tracks,
      side: c.side, rpm: c.rpm, showTracks: c.showTracks !== false, zoom: c.zoom || 1.35,
    };
  }
  const a = state.labelAuto;
  return {
    style: a.style, bg: a.bg, fg: a.fg, accent: a.accent || d.colors.a1,
    artist: info.artist, album: info.album, tracks: info.tracks, side: 'A', rpm: '33⅓', showTracks: true, zoom: 1.35,
  };
}

function getDiscLayer(res, side = state.side) {
  res = Math.round(res);
  const d = state.disc, L = labelResolved();
  const key = JSON.stringify([side, d.etchPattern, d.zoeAnim, d.material, d.field, d.fieldAmt, d.veins, d.etch, d.add, d.density, d.size, d.amounts, d.colors, d.seed, L, L.style === 'photo' ? photoKey(640) : '']);
  return memo(`disc${res}${side}`, key, () => buildDiscLayer(d, L, res, getPhoto(res > 900 ? 1500 : 640), side));
}
const getFlakes = () => memo('flakes', JSON.stringify([state.disc.seed, state.disc.colors]), () => makeFlakes(state.disc));
function getCover(res) {
  const c = state.cover;
  const key = photoKey(res) + JSON.stringify([c.stickers, state.info, state.disc.versionName, c.shrink, c.wear]);
  return memo(`cover${res}`, key, () => {
    const cv = makeCanvas(res, res);
    const ctx = cv.getContext('2d');
    ctx.scale(res / 1000, res / 1000);
    drawCover(ctx, getPhoto(res), c, state.info, state.disc.versionName, null);
    return cv;
  });
}

// ---------------- 状态更新 ----------------
function refreshName() {
  const d = state.disc;
  if (!d.versionAuto) return;
  const r = getRecipe(d.recipe);
  d.versionName = r && !d.modified ? r.name(d.colors) : genericName(d);
}
function refreshAutoLabel() {
  const r = getRecipe(state.disc.recipe);
  if (r && state.A) state.labelAuto = recipeLabel(r, state.disc.colors, state.A);
}
function update() {
  refreshName();
  const d = state.disc;
  if (d.add.etch) loadTex('etch');
  if (!d.add.etch) state.side = 'A';
  if (d.finish !== 'glow') state.lightsOff = false;
  if (!d.add.zoetrope) state.strobe = false;
  syncUI();
  updateStageFoot();
  invalidate();
}
const setDisc = (p) => { Object.assign(state.disc, p); update(); };
const setStruct = (p) => { Object.assign(state.disc, p, { modified: true }); update(); };

function discFromRecipe(r) {
  const colors = recipeColors(r, state.A);
  // 每种加料各自一份数量和大小，先都用这个风格的默认值
  const dn = r.disc.density ?? 0.5, sz = r.disc.size ?? 0.5;
  const amounts = Object.fromEntries(ADD_KEYS.map((k) => [k, { density: dn, size: sz }]));
  return {
    amounts,
    recipe: r.id, modified: false, material: 'solid', field: 'none', fieldAmt: 0.5, veins: 0.7, density: 0.5,
    etchPattern: state.disc.etchPattern || 'etch_42', zoeAnim: state.disc.zoeAnim || 'bloom', glowColor: state.disc.glowColor || '#7dffa8', size: 0.5, finish: 'none',
    ...r.disc, add: { ...emptyAdd(), ...(r.disc.add || {}) }, colors,
  };
}
function applyRecipe(r) {
  const d = discFromRecipe(r);
  Object.assign(state.disc, d, { colorRule: 'recipe' });
  state.labelAuto = recipeLabel(r, d.colors, state.A);
  update();
}
function setColorRule(rule) {
  const d = state.disc;
  d.colorRule = rule;
  if (rule === 'recipe') {
    const r = getRecipe(d.recipe);
    if (r) d.colors = recipeColors(r, state.A);
  } else d.colors = rulePalette(rule, state.A);
  refreshAutoLabel();
  update();
}

const keywords = () => `${state.info.mood} ${state.info.album}`;
const photoColors = () => (state.A ? state.A.pal.slice(0, 6).map((c) => c.hex) : []);
const uniq = (list) => [...new Set(list.filter(Boolean).map((c) => c.toLowerCase()))];

function autoTitleColor() {
  const t = state.cover.stickers.find((s) => s.type === 'title');
  if (!t || !state.img) return;
  const c = makeCanvas(40, 10);
  const x = c.getContext('2d');
  const img = state.img;
  const s = Math.min(img.width, img.height);
  x.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s * 0.25, 0, 0, 40, 10);
  const d = x.getImageData(0, 0, 40, 10).data;
  let L = 0;
  for (let i = 0; i < d.length; i += 4) L += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  L /= d.length / 4;
  t.props.color = L > 150 ? '#141414' : '#ffffff';
}

function setPhoto(canvas) {
  state.img = canvas;
  state.photoVer++;
  Object.assign(state.cover, { zoom: 1, ox: 0, oy: 0 });
  state.A = analyze(extractPalette(canvas));
  autoTitleColor();
  applyRecipe(rankRecipes(state.A, keywords())[0]);
  renderCards();
}

// 重新裁剪：换成新的裁剪结果，但保留现在选的风格和配色思路
function replacePhoto(canvas) {
  state.img = canvas;
  state.photoVer++;
  Object.assign(state.cover, { zoom: 1, ox: 0, oy: 0 });
  state.A = analyze(extractPalette(canvas));
  autoTitleColor();
  const d = state.disc;
  if (d.colorRule === 'recipe') {
    const r = getRecipe(d.recipe);
    if (r) d.colors = recipeColors(r, state.A);
  } else {
    d.colors = rulePalette(d.colorRule, state.A) || d.colors;
  }
  refreshAutoLabel();
  renderCards();
  update();
}

async function recrop() {
  const src = state.srcImg || state.img;
  if (!src) return;
  const res = await openCropper(src, state.crop);
  if (!res) return;
  state.srcImg = src;
  state.crop = res.crop;
  replacePhoto(res.canvas);
}

// ---------------- 小组件 ----------------
let REG = [];
const GLOBAL = REG;
const dyn = {};
function onSync(f) { REG.push(f); f(); }
function syncUI() {
  GLOBAL.forEach((f) => f());
  Object.values(dyn).forEach((arr) => arr.forEach((f) => f()));
}
function dynamic(name, container, build) {
  container.innerHTML = '';
  const prev = REG;
  REG = [];
  build(container);
  dyn[name] = REG;
  REG = prev;
}

function section(parent, title, sub) {
  const s = el('div', 'sec');
  if (title) s.appendChild(el('div', 'sec-title', title));
  if (sub) s.appendChild(el('div', 'sec-sub', sub));
  parent.appendChild(s);
  return s;
}
function hint(parent, text) {
  const h = el('div', 'hint', text);
  parent.appendChild(h);
  return h;
}
function label(parent, text) {
  const h = el('div', 'f-label', text);
  parent.appendChild(h);
  return h;
}
function btn(parent, text, onclick, cls = 'btn') {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = onclick;
  parent.appendChild(b);
  return b;
}
function chips(parent, opts, get, set, multi = false) {
  const w = el('div', 'chips');
  parent.appendChild(w);
  const list = opts.map((o) => {
    const b = el('button', 'chip', o.label);
    b.type = 'button';
    b.onclick = () => set(o.v);
    w.appendChild(b);
    return [o.v, b];
  });
  onSync(() => list.forEach(([v, b]) => b.classList.toggle('on', multi ? !!get(v) : get() === v)));
  return w;
}
function defaultFmt(v, min, max, step) {
  if (max <= 1 && min >= 0) return String(Math.round(v * 100));
  if (step >= 1) return `${Math.round(v)}°`;
  return `${v.toFixed(2)}×`;
}
function slider(parent, text, min, max, step, get, set, fmt) {
  const row = el('label', 'slider');
  row.appendChild(el('span', 'sl-label', text));
  const inp = el('input');
  inp.type = 'range';
  inp.min = min;
  inp.max = max;
  inp.step = step;
  const out = el('span', 'sl-val');
  row.append(inp, out);
  parent.appendChild(row);
  const show = () => { out.textContent = (fmt || defaultFmt)(get(), min, max, step); };
  inp.addEventListener('input', () => {
    state.interacting = true;
    set(parseFloat(inp.value));
    show();
  });
  const end = () => { if (state.interacting) { state.interacting = false; invalidate(); } };
  inp.addEventListener('change', end);
  inp.addEventListener('pointerup', end);
  inp.addEventListener('touchend', end);
  onSync(() => { inp.value = get(); show(); });
  return row;
}
function toggle(parent, text, get, set) {
  const row = el('label', 'toggle');
  const inp = el('input');
  inp.type = 'checkbox';
  row.append(el('span', null, text), inp, el('span', 'sw'));
  parent.appendChild(row);
  inp.onchange = () => set(inp.checked);
  onSync(() => { inp.checked = !!get(); });
  return row;
}
function field(parent, text, get, set, { multiline = false, placeholder = '' } = {}) {
  const w = el('label', 'field');
  if (text) w.appendChild(el('span', 'f-label', text));
  const inp = el(multiline ? 'textarea' : 'input');
  if (multiline) inp.rows = 4;
  else inp.type = 'text';
  w.appendChild(inp);
  parent.appendChild(w);
  inp.addEventListener('input', () => set(inp.value));
  onSync(() => {
    if (document.activeElement !== inp) inp.value = get() ?? '';
    inp.placeholder = typeof placeholder === 'function' ? placeholder() : placeholder;
  });
  return inp;
}
function swatchPicker(parent, getList, get, set) {
  const w = el('div', 'swatches');
  parent.appendChild(w);
  const custom = el('label', 'swatch custom');
  custom.title = '自选颜色';
  const ci = el('input');
  ci.type = 'color';
  custom.appendChild(ci);
  ci.addEventListener('input', () => set(ci.value));
  let lastKey = '';
  onSync(() => {
    const list = uniq(getList());
    const key = list.join(',');
    if (key !== lastKey) {
      lastKey = key;
      w.innerHTML = '';
      list.forEach((c) => {
        const b = el('button', 'swatch');
        b.type = 'button';
        b.style.background = c;
        b.dataset.c = c;
        b.onclick = () => set(c);
        w.appendChild(b);
      });
      w.appendChild(custom);
    }
    const cur = String(get() || '').toLowerCase();
    w.querySelectorAll('button.swatch').forEach((b) => b.classList.toggle('on', b.dataset.c === cur));
    if (/^#[0-9a-f]{6}$/.test(cur)) ci.value = cur;
  });
}

// ---------------- 开始 ----------------
let cardsEl = null;
let projEl = null; // 开始页「我的作品」那一排
let rankTimer = 0;
const rerank = () => { clearTimeout(rankTimer); rankTimer = setTimeout(renderCards, 300); };

function thumb(r) {
  return memo(`thumb_${r.id}`, `${state.photoVer}|${state.disc.seed}`, () => {
    const d = { ...discFromRecipe(r), seed: state.disc.seed };
    const lab = recipeLabel(r, d.colors, state.A);
    const L = { ...lab, accent: lab.accent || d.colors.a1, artist: state.info.artist, album: state.info.album, tracks: '', side: 'A', rpm: '33⅓', showTracks: false, zoom: 1.35 };
    const layer = buildDiscLayer(d, L, 240, getPhoto(640));
    const c = makeCanvas(240, 240);
    drawDisc(c.getContext('2d'), 120, 120, 114, layer, d, d.finish === 'glitter' ? makeFlakes(d, 400) : null, { light: -0.8 });
    return c;
  });
}

function renderCards() {
  if (!cardsEl || !state.A) return;
  const ranked = rankRecipes(state.A, keywords());
  dynamic('cards', cardsEl, (box) => {
    ranked.forEach((r, i) => {
      const b = el('button', 'card');
      b.type = 'button';
      const cv = el('canvas');
      cv.width = 240;
      cv.height = 240;
      cv.getContext('2d').drawImage(thumb(r), 0, 0);
      b.append(cv, el('div', 'card-name', r.zh));
      if (i < 4) b.appendChild(el('span', 'badge', '推荐'));
      b.onclick = () => applyRecipe(r);
      box.appendChild(b);
      onSync(() => b.classList.toggle('on', state.disc.recipe === r.id && !state.disc.modified));
    });
  });
}

function buildStart(root) {
  const s0 = section(root, '我的作品', '自动保存在这台设备的浏览器里，刷新、关掉都还在；点一下就能接着改');
  s0.hidden = true;
  projEl = el('div', 'proj-row');
  s0.appendChild(projEl);
  const s1 = section(root, '1  上传照片', '封面就用这张，唱片的颜色也从这张里取；上传新照片会开一个新作品，之前的会留在「我的作品」里');
  btn(s1, '上传照片', () => fileInput.click(), 'btn primary wide');
  hint(s1, '照片只在你自己的手机或电脑上处理，不会上传');
  const s2 = section(root, '2  选一个唱片风格', '按照片的颜色排好了，带「推荐」的最搭');
  field(s2, '想要什么感觉？写几个关键词会更准', () => state.info.mood, (v) => { state.info.mood = v; rerank(); }, { placeholder: '比如：雨、心碎、夏天、花、星星' });
  cardsEl = el('div', 'cards');
  s2.appendChild(cardsEl);
  const s3 = section(root, '3  接着改');
  hint(s3, '「封面」改文字、滤镜和贴纸，「唱片」改材质、纹理和颜色，「中心标贴」改唱片中间的圆形贴纸，改完去「导出」保存');
  root.appendChild(el('div', 'by-gabe start-by', '小红书 @盖比Gabe 制作'));
}

// ---------------- 封面 ----------------
let stickerPanelEl = null;
const selectedSticker = () => state.cover.stickers.find((s) => s.id === state.selected) || null;
function selectSticker(id) {
  state.selected = id;
  if (id && state.tab !== 'cover') setTab('cover');
  renderStickerPanel();
  invalidate();
}

function renderStickerPanel() {
  if (!stickerPanelEl) return;
  dynamic('sticker', stickerPanelEl, (p) => {
    const st = selectedSticker();
    if (!st) {
      hint(p, '点封面上的贴纸可以选中，拖动可以移动');
      return;
    }
    const redraw = () => { syncUI(); invalidate(); };
    const head = el('div', 'sp-head');
    head.appendChild(el('b', null, `正在调整：${STICKERS[st.type].zh}`));
    const acts = el('div', 'sp-actions');
    btn(acts, '放到最上层', () => {
      const arr = state.cover.stickers;
      arr.splice(arr.indexOf(st), 1);
      arr.push(st);
      invalidate();
    }, 'btn tiny');
    btn(acts, '删除', () => {
      state.cover.stickers = state.cover.stickers.filter((s) => s !== st);
      selectSticker(null);
    }, 'btn tiny');
    head.appendChild(acts);
    p.appendChild(head);
    slider(p, '大小', 0.2, 3, 0.01, () => st.s, (v) => { st.s = v; invalidate(); });
    slider(p, '旋转', -45, 45, 1, () => Math.round((st.rot * 180) / Math.PI), (v) => { st.rot = (v * Math.PI) / 180; invalidate(); });
    if (st.type === 'title') {
      label(p, '字体');
      chips(p, FONT_OPTIONS, () => st.props.font, (v) => { st.props.font = v; redraw(); });
      label(p, '颜色');
      swatchPicker(p, () => ['#ffffff', '#141414', ...photoColors()], () => st.props.color, (v) => { st.props.color = v; redraw(); });
      toggle(p, '全部大写', () => st.props.upper, (v) => { st.props.upper = v; redraw(); });
      hint(p, '文字内容在上面的「文字」里改');
    } else if (st.type === 'hype') {
      chips(p, [{ v: 'white', label: '白底' }, { v: 'black', label: '黑底' }, { v: 'color', label: '彩色' }], () => st.props.theme, (v) => { st.props.theme = v; redraw(); });
      label(p, '强调色');
      swatchPicker(p, () => ['#d81e2c', '#ffd400', ...photoColors(), state.disc.colors.a1], () => st.props.color, (v) => { st.props.color = v; redraw(); });
      hint(p, '贴纸上的版本名在「唱片」最下面改，曲目在「文字」里改');
    } else if (st.type === 'pa') {
      hint(p, '别写 PARENTAL ADVISORY、EXPLICIT 这类字，发小红书、抖音容易被审核拦');
      field(p, '第一行', () => st.props.top, (v) => { st.props.top = v; invalidate(); });
      field(p, '中间黑条', () => st.props.mid, (v) => { st.props.mid = v; invalidate(); });
      field(p, '最后一行', () => st.props.bottom, (v) => { st.props.bottom = v; invalidate(); });
    } else if (st.type === 'rpm') {
      field(p, '厂牌名', () => st.props.logo, (v) => { st.props.logo = v; invalidate(); });
      chips(p, [{ v: '33⅓', label: '33⅓ 转' }, { v: '45', label: '45 转' }], () => st.props.rpm, (v) => { st.props.rpm = v; redraw(); });
      field(p, '编号', () => st.props.cat, (v) => { st.props.cat = v; invalidate(); });
    } else if (st.type === 'badge') {
      field(p, '限量数字', () => st.props.n, (v) => { st.props.n = v; invalidate(); });
      swatchPicker(p, () => ['#ffd400', '#ff5a36', '#ffffff', ...photoColors()], () => st.props.color, (v) => { st.props.color = v; redraw(); });
    } else if (st.type === 'obi') {
      hint(p, '中文、日文会竖着排，英文会转过来写；留空就用封面上的专辑名和艺人名');
      field(p, '顶部小字', () => st.props.tag, (v) => { st.props.tag = v; invalidate(); });
      field(p, '主标题', () => st.props.title, (v) => { st.props.title = v; invalidate(); }, { placeholder: () => state.info.album });
      field(p, '副标题', () => st.props.sub, (v) => { st.props.sub = v; invalidate(); }, { placeholder: () => state.info.artist });
      field(p, '编号', () => st.props.cat, (v) => { st.props.cat = v; invalidate(); });
      field(p, '价格', () => st.props.price, (v) => { st.props.price = v; invalidate(); });
      chips(p, [{ v: 'white', label: '白底' }, { v: 'black', label: '黑底' }, { v: 'color', label: '彩色' }], () => st.props.theme, (v) => { st.props.theme = v; redraw(); });
      swatchPicker(p, () => ['#c8102e', '#1d4fa0', '#f2b705', ...photoColors(), state.disc.colors.a1], () => st.props.color, (v) => { st.props.color = v; redraw(); });
      const sides = el('div', 'btn-row');
      p.appendChild(sides);
      btn(sides, '放左边', () => { st.x = 48 * st.s; st.y = 500; st.rot = 0; redraw(); }, 'btn small');
      btn(sides, '放右边', () => { st.x = 1000 - 48 * st.s; st.y = 500; st.rot = 0; redraw(); }, 'btn small');
    } else if (st.type === 'number') {
      field(p, '编号', () => st.props.n, (v) => { st.props.n = v; invalidate(); });
      field(p, '总数（留空就不写）', () => st.props.total, (v) => { st.props.total = v; invalidate(); });
      chips(p, [{ v: 'stamp', label: '手盖印章' }, { v: 'foil', label: '烫金' }, { v: 'sticker', label: '小贴纸' }], () => st.props.style, (v) => { st.props.style = v; redraw(); });
      swatchPicker(p, () => ['#1c1c1c', '#ffffff', '#c8102e', '#1d4fa0', ...photoColors()], () => st.props.color, (v) => { st.props.color = v; redraw(); });
    }
  });
}

function buildCover(root) {
  const s0 = section(root, '文字', '封面标题、限定贴纸、中心标贴都会用到');
  field(s0, '艺人名', () => state.info.artist, (v) => { state.info.artist = v; invalidate(); });
  field(s0, '专辑名', () => state.info.album, (v) => { state.info.album = v; invalidate(); rerank(); });
  field(s0, '曲目（一行一首）', () => state.info.tracks, (v) => { state.info.tracks = v; invalidate(); }, { multiline: true });

  const s1 = section(root, '照片', '在上面的画面里拖动也可以微调位置');
  slider(s1, '缩放', 1, 3, 0.01, () => state.cover.zoom, (v) => { state.cover.zoom = v; clampOffset(state.img, state.cover); invalidate(); });
  const row = el('div', 'btn-row');
  s1.appendChild(row);
  btn(row, '重新裁剪', recrop, 'btn small');
  btn(row, '换一张照片', () => fileInput.click(), 'btn small');

  const s2 = section(root, '滤镜');
  chips(s2, FILTERS, () => state.cover.filter, (v) => { state.cover.filter = v; update(); });
  slider(s2, '颗粒', 0, 1, 0.01, () => state.cover.grain, (v) => { state.cover.grain = v; invalidate(); });
  slider(s2, '暗角', 0, 1, 0.01, () => state.cover.vignette, (v) => { state.cover.vignette = v; invalidate(); });

  const s3 = section(root, '贴纸', '点一下加到封面上');
  const add = el('div', 'chips');
  s3.appendChild(add);
  Object.entries(STICKERS).forEach(([type, info]) => {
    btn(add, `+ ${info.zh}`, () => {
      const pos = { obi: [48, 500], number: [800, 70] }[type] || [500, 500];
      const st = newSticker(type, pos[0], pos[1]);
      if (type === 'title') st.props.color = '#ffffff';
      state.cover.stickers.push(st);
      selectSticker(st.id);
    }, 'chip');
  });
  stickerPanelEl = el('div', 'sticker-panel');
  s3.appendChild(stickerPanelEl);
  renderStickerPanel();

  const s4 = section(root, '质感');
  toggle(s4, '塑封反光', () => state.cover.shrink, (v) => { state.cover.shrink = v; invalidate(); });
  toggle(s4, '封套圆形磨痕', () => state.cover.wear, (v) => { state.cover.wear = v; invalidate(); });
}

// ---------------- 唱片 ----------------
function buildDisc(root) {
  const s0 = section(root, '材质', '透明和半透明的唱片，背景会透过来');
  chips(s0, MATERIAL_OPTIONS, () => state.disc.material, (v) => setStruct({ material: v }));

  const s1 = section(root, '纹理');
  chips(s1, FIELD_OPTIONS, () => state.disc.field, (v) => setStruct({ field: v }));
  const amt = slider(s1, '强度', 0, 1, 0.01, () => state.disc.fieldAmt, (v) => setDisc({ fieldAmt: v }));
  onSync(() => { amt.hidden = state.disc.field === 'none'; });

  const s2 = section(root, '加点料', '可以多选，再点一次取消');
  chips(s2, ADD_OPTIONS, (k) => state.disc.add[k], (k) => {
    state.disc.add = { ...state.disc.add, [k]: !state.disc.add[k] };
    setStruct({});
  }, true);
  // 每种选上的加料下面各有一小块，单独调自己的数量、大小或选项
  const addAmt = (k) => addParams(state.disc, k);
  const setAddAmt = (k, prop) => (v) => {
    state.disc.amounts = { ...state.disc.amounts, [k]: { ...addAmt(k), [prop]: v } };
    update();
  };
  const FX = {
    splatter: (c) => {
      slider(c, '数量', 0, 1, 0.01, () => addAmt('splatter').density, setAddAmt('splatter', 'density'));
      slider(c, '大小', 0, 1, 0.01, () => addAmt('splatter').size, setAddAmt('splatter', 'size'));
    },
    speckle: (c) => {
      slider(c, '密度', 0, 1, 0.01, () => addAmt('speckle').density, setAddAmt('speckle', 'density'));
      slider(c, '点的大小', 0, 1, 0.01, () => addAmt('speckle').size, setAddAmt('speckle', 'size'));
    },
    streaks: (c) => {
      slider(c, '数量', 0, 1, 0.01, () => addAmt('streaks').density, setAddAmt('streaks', 'density'));
      slider(c, '长短', 0, 1, 0.01, () => addAmt('streaks').size, setAddAmt('streaks', 'size'));
    },
    cic: (c) => {
      slider(c, '大小', 0, 1, 0.01, () => addAmt('cic').size, setAddAmt('cic', 'size'));
    },
    flowers: (c) => {
      slider(c, '数量', 0, 1, 0.01, () => addAmt('flowers').density, setAddAmt('flowers', 'density'));
      slider(c, '大小', 0, 1, 0.01, () => addAmt('flowers').size, setAddAmt('flowers', 'size'));
    },
    zoetrope: (c) => {
      chips(c, ZOE_ANIMS, () => state.disc.zoeAnim, (v) => setDisc({ zoeAnim: v }));
      hint(c, '唱片上印一圈连续的小图，点画面下方「频闪播放」，它就会在原地动起来');
    },
    etch: (c) => {
      chips(c, ETCH_PATTERNS, () => state.disc.etchPattern, (v) => setDisc({ etchPattern: v }));
      hint(c, 'B 面没有音轨，刻着磨砂图案，转到有反光的角度才看得清，点画面下方「翻到 B 面」看；成品图选「双碟」版式会同时摆出 A 面和 B 面');
    },
    liquid: (c) => {
      hint(c, '唱片中间是灌了液体和亮片的透明腔，标贴变小放在正中间；液体颜色用下面的「点缀 1」，移动鼠标或晃手机，液体会跟着晃');
    },
  };
  for (const o of ADD_OPTIONS) {
    if (!FX[o.v]) continue;
    const card = el('div', 'fx-card');
    card.appendChild(el('div', 'fx-title', o.label));
    s2.appendChild(card);
    FX[o.v](card);
    onSync(() => { card.hidden = !state.disc.add[o.v]; });
  }

  const s3 = section(root, '质感');
  chips(s3, FINISH_OPTIONS, () => state.disc.finish, (v) => setStruct({ finish: v }));
  hint(s3, '镭射、闪粉、珠光、金属会跟着光线变：电脑上移动鼠标，手机上手指在唱片上滑');
  const gl = el('div');
  s3.appendChild(gl);
  label(gl, '夜光颜色');
  chips(gl, GLOW_COLORS, () => state.disc.glowColor, (v) => setDisc({ glowColor: v }));
  hint(gl, '开灯时看起来是带一点颜色的乳白，点画面下方「关灯看夜光」，就能看到它在黑暗里发光');
  onSync(() => { gl.hidden = state.disc.finish !== 'glow'; });
  const busy = hint(s3, '叠的效果有点多了：真的限定款一般只用一两种做法，少一点更像实物');
  busy.classList.add('warn');
  onSync(() => {
    const d = state.disc;
    const n = (d.field !== 'none' ? 1 : 0) + Object.values(d.add).filter(Boolean).length + (d.finish !== 'none' ? 1 : 0);
    busy.hidden = n < 4;
  });

  const s4 = section(root, '颜色', '先选一种配色思路，再单独换某一个颜色');
  chips(s4, COLOR_RULES, () => state.disc.colorRule, setColorRule);
  const slots = el('div', 'slots');
  s4.appendChild(slots);
  [['base', '底色'], ['a1', '点缀 1'], ['a2', '点缀 2']].forEach(([k, text]) => {
    const b = el('button', 'slot');
    b.type = 'button';
    const dot = el('i');
    b.append(dot, document.createTextNode(text));
    b.onclick = () => { state.slot = k; syncUI(); };
    slots.appendChild(b);
    onSync(() => {
      dot.style.background = state.disc.colors[k];
      b.classList.toggle('on', state.slot === k);
    });
  });
  label(s4, '点一个颜色换掉上面选中的那一格');
  swatchPicker(s4, () => [...photoColors(), '#ffffff', '#f2ede4', '#1a1a1a'], () => state.disc.colors[state.slot], (v) => {
    state.disc.colors = { ...state.disc.colors, [state.slot]: v };
    refreshAutoLabel();
    update();
  });

  const s5 = section(root, '换一版');
  btn(s5, '换一版图案', () => { state.disc.seed = (Math.random() * 1e9) | 0; update(); }, 'btn wide');
  hint(s5, '设置不变，溅射、纹理、压花的位置重新随机');

  const s7 = section(root, '内圈刻字', '刻在标贴外面那圈光滑的地方，真唱片几乎都有，常藏着一句彩蛋');
  field(s7, '', () => state.disc.etch || '', (v) => { state.disc.etch = v; invalidate(); }, { placeholder: () => '留空就自动刻编号，比如：see you in the dark' });
  hint(s7, '字很小、颜色很淡，要凑近或者转到反光的角度才看得清，和实物一样');

  const s6 = section(root, '版本名', '会写在封面的限定贴纸和成品图上');
  field(s6, '', () => state.disc.versionName, (v) => { state.disc.versionName = v; state.disc.versionAuto = false; invalidate(); });
  btn(s6, '自动起名', () => { state.disc.versionAuto = true; update(); }, 'btn small');
}

// ---------------- 中心标贴 ----------------
let labelToggleRow = null;
function buildLabel(root) {
  const s0 = section(root, '中心标贴', '就是唱片正中间那个圆形贴纸');
  labelToggleRow = toggle(s0, '自己编辑中心标贴', () => state.labelMode === 'custom', (v) => {
    if (v && !state.labelCustom) {
      const L = labelResolved();
      state.labelCustom = { style: L.style, bg: L.bg, fg: L.fg, accent: L.accent, artist: '', album: '', tracks: '', side: 'A', rpm: '33⅓', showTracks: true, zoom: 1.35 };
    }
    state.labelMode = v ? 'custom' : 'auto';
    update();
  });
  const note = hint(s0, '');
  onSync(() => {
    note.textContent = state.labelMode === 'custom'
      ? '下面的设置只改中心标贴，不影响封面'
      : '现在是自动模式：标贴跟着唱片风格和封面文字走，打开开关就能自己改';
  });

  const box = el('div', 'label-edit');
  root.appendChild(box);
  onSync(() => { box.hidden = state.labelMode !== 'custom'; });
  const lc = () => state.labelCustom || {};
  const setL = (k) => (v) => { state.labelCustom[k] = v; update(); };

  const s1 = section(box, '样式');
  chips(s1, LABEL_STYLES, () => lc().style, setL('style'));

  const s2 = section(box, '颜色');
  label(s2, '底色');
  swatchPicker(s2, () => ['#141414', '#f4f1ea', '#ffffff', state.disc.colors.base, state.disc.colors.a1, state.disc.colors.a2, ...photoColors()], () => lc().bg, (v) => {
    state.labelCustom.bg = v;
    state.labelCustom.fg = contrastText(v);
    update();
  });
  label(s2, '文字颜色');
  swatchPicker(s2, () => ['#ffffff', '#141414', '#ffd23f', ...photoColors()], () => lc().fg, setL('fg'));
  const tape = el('div');
  s2.appendChild(tape);
  label(tape, '胶带颜色');
  swatchPicker(tape, () => [state.disc.colors.a1, '#2f5fb3', '#d81e2c', '#f3c33d', ...photoColors()], () => lc().accent, setL('accent'));
  onSync(() => { tape.hidden = lc().style !== 'tape'; });

  const s3 = section(box, '文字', '留空就跟封面一样');
  field(s3, '艺人名', () => lc().artist, setL('artist'), { placeholder: () => state.info.artist });
  field(s3, '专辑名', () => lc().album, setL('album'), { placeholder: () => state.info.album });
  chips(s3, [{ v: 'A', label: 'A 面' }, { v: 'B', label: 'B 面' }], () => lc().side, setL('side'));
  chips(s3, [{ v: '33⅓', label: '33⅓ 转' }, { v: '45', label: '45 转' }], () => lc().rpm, setL('rpm'));
  const trk = el('div');
  s3.appendChild(trk);
  toggle(trk, '印上曲目', () => lc().showTracks !== false, setL('showTracks'));
  field(trk, '曲目（一行一首）', () => lc().tracks, setL('tracks'), { multiline: true, placeholder: () => state.info.tracks });
  const noTrk = hint(s3, '照片样式的标贴被照片占满了，只印艺人名、专辑名和转速，不印曲目');
  onSync(() => {
    const photoStyle = lc().style === 'photo';
    trk.hidden = photoStyle;
    noTrk.hidden = !photoStyle;
  });

  const s4 = section(box, '照片');
  onSync(() => { s4.hidden = lc().style !== 'photo'; });
  slider(s4, '缩放', 1, 3, 0.01, () => lc().zoom || 1.35, setL('zoom'));
}

function flashLabelToggle() {
  if (!labelToggleRow) return;
  labelToggleRow.classList.remove('flash');
  void labelToggleRow.offsetWidth;
  labelToggleRow.classList.add('flash');
}

// ---------------- 导出 ----------------
function buildExport(root) {
  const so = section(root, '方向', '竖版适合当小红书封面，在推荐页里占的面积比横版大得多');
  chips(so, ORIENTS, () => state.mockup.orient, (v) => { state.mockup.orient = v; update(); sizeStage(); });
  const s0 = section(root, '版式');
  chips(s0, LAYOUTS, () => state.mockup.layout, (v) => { state.mockup.layout = v; update(); });
  const s1 = section(root, '背景', '透明、半透明的唱片放在天空背景上最好看');
  chips(s1, BGS, () => state.mockup.bg, (v) => { state.mockup.bg = v; update(); });
  toggle(s1, '写上版本名', () => state.mockup.showName, (v) => { state.mockup.showName = v; update(); });
  const s2 = section(root, '保存');
  btn(s2, '保存成品图', () => doExport('mockup'), 'btn primary wide');
  const row = el('div', 'btn-row');
  s2.appendChild(row);
  btn(row, '只要封面', () => doExport('cover'));
  btn(row, '只要唱片（透明底）', () => doExport('disc'));
  btn(s2, '导出转动视频（MP4）', () => exportSpinVideo(), 'btn wide');
  const sizeNote = hint(s2, '');
  onSync(() => {
    const [w, h] = mockupSize(state.mockup.orient);
    sizeNote.textContent = state.mockup.orient === 'portrait'
      ? `成品图是 3:4 竖图，${w}×${h} 像素，唱片从封套下面滑出来，版本名竖着写在两侧`
      : `成品图是 4:3 横图，${w}×${h} 像素，唱片从封套右边滑出来`;
    sizeNote.textContent += `；转动视频是 ${state.mockup.orient === 'portrait' ? '1080×1440' : '1440×1080'}，5 秒，没有声音`;
  });
}

const modal = $('#modal'), modalImg = $('#modalImg'), modalMsg = $('#modalMsg'), modalDl = $('#modalDl');
let lastUrl = null;
function openModal(url, msg, name) {
  modal.hidden = false;
  if (modalVideo && url) { modalVideo.pause(); modalVideo.hidden = true; }
  modalMsg.textContent = msg;
  modalImg.hidden = !url;
  modalDl.hidden = !url;
  if (url) {
    modalImg.src = url;
    modalDl.href = url;
    modalDl.download = name;
  }
}
$('#modalClose').onclick = () => {
  modal.hidden = true;
  spinCancel = true;
  if (modalVideo) { modalVideo.pause(); modalVideo.removeAttribute('src'); modalVideo.hidden = true; }
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = null;
};

// ---------------- 成品转动视频 ----------------
// 唱片按成品页同样的速度转（18 秒一圈），导出 5 秒
let spinCancel = false, modalVideo = null;
function showModalVideo(url, msg, name) {
  if (!modalVideo) {
    modalVideo = document.createElement('video');
    modalVideo.playsInline = true;
    modalVideo.controls = true;
    modalVideo.loop = true;
    modalVideo.muted = true;
    modalVideo.style.cssText = 'max-width:100%;max-height:64vh;border-radius:8px;display:block';
    modalImg.parentNode.appendChild(modalVideo);
  }
  modal.hidden = false;
  modalImg.hidden = true;
  modalVideo.hidden = false;
  modalVideo.src = url;
  modalVideo.play().catch(() => {});
  modalMsg.textContent = msg;
  modalDl.hidden = false;
  modalDl.href = url;
  modalDl.download = name;
}
async function exportSpinVideo() {
  spinCancel = false;
  if (modalVideo) { modalVideo.pause(); modalVideo.hidden = true; }
  openModal(null, '正在准备…');
  modalDl.hidden = true;
  if (!('VideoEncoder' in window)) { openModal(null, '这个浏览器做不了视频，换电脑上的 Chrome 或 Edge 试试'); return; }
  const portrait = state.mockup.orient === 'portrait';
  const W = portrait ? 1080 : 1440, H = portrait ? 1440 : 1080;
  const FPS = 30, SECS = 5, N = FPS * SECS;
  let cfg = null;
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640032']) {
    const c = { codec, width: W, height: H, bitrate: 10_000_000, framerate: FPS, avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(c)).supported) { cfg = c; break; } } catch { /* 试下一个 */ }
  }
  if (!cfg) { openModal(null, '这个浏览器不支持导出 MP4，换电脑上的 Chrome 试试'); return; }
  await new Promise((r) => setTimeout(r, 30));
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const cover = getCover(1500), photo = getPhoto(1500);
  const getLayer = (R, i) => getDiscLayer(clamp(Math.ceil((2 * R) / 100) * 100, 600, 1600), sideFor(i));
  const mux = new Mp4Muxer({ width: W, height: H, fps: FPS, sampleRate: 0, channels: 0 });
  let err = null;
  const enc = new VideoEncoder({ output: (ch, meta) => mux.addVideo(ch, meta), error: (e) => { err = e; } });
  enc.configure(cfg);
  const rot0 = state.rotation;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    if (spinCancel) { enc.close(); return; }
    if (err) break;
    if (state.disc.add.liquid) stepLiquid(1 / FPS, clamp((state.light + 0.8) * 0.6, -0.6, 0.6), TAU / TURN_SECS);
    renderMockup(ctx, W, H, { ...mockOpts(cover, photo, getLayer), rotation: rot0 + (i / FPS) * (TAU / TURN_SECS) });
    const vf = new VideoFrame(c, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(vf, { keyFrame: i % (FPS * 2) === 0 });
    vf.close();
    while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 2));
    if (i % 10 === 0) {
      const el = (performance.now() - t0) / 1000, left = i > 15 ? (el / i) * (N - i) : 0;
      openModal(null, `正在生成转动视频 ${Math.round((i / N) * 100)}%${left > 2 ? `，还要大约 ${Math.ceil(left)} 秒` : ''}（别切到别的页面）`);
      modalDl.hidden = true;
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  if (err) { openModal(null, `出错了：${err.message || err}`); return; }
  await enc.flush();
  enc.close();
  const blob = mux.finalize();
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(blob);
  showModalVideo(lastUrl, `做好了，${(blob.size / 1048576).toFixed(1)} MB，${W}×${H}，5 秒；手机上长按视频保存，电脑上点下载`, 'vinyl-spin.mp4');
}

async function doExport(kind) {
  openModal(null, '正在生成，稍等一下');
  await new Promise((r) => setTimeout(r, 60));
  let c;
  if (kind === 'mockup') {
    const [W, H] = mockupSize(state.mockup.orient);
    c = makeCanvas(W, H);
    renderMockup(c.getContext('2d'), W, H, mockOpts(getCover(1500), getPhoto(1500), (R, i) => getDiscLayer(clamp(Math.ceil((2 * R) / 100) * 100, 600, 1600), sideFor(i))));
  } else if (kind === 'cover') {
    c = getCover(1500);
  } else {
    const S = 1600;
    c = makeCanvas(S, S);
    drawDisc(c.getContext('2d'), S / 2, S / 2, S / 2 - 2, getDiscLayer(1600), state.disc, getFlakes(), { rotation: 0, light: state.light, dark: isDark() });
  }
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (!blob) { openModal(null, '生成失败了，再试一次'); return; }
  lastUrl = URL.createObjectURL(blob);
  openModal(lastUrl, '手机上长按图片保存到相册，电脑上点下载', `vinyl-${kind}.png`);
}

// ---------------- 画面 ----------------
const stage = $('#stage');
const wrap = $('#canvasWrap');
const sctx = stage.getContext('2d');
let dirty = true;
let last = performance.now();
function invalidate() { dirty = true; }

function sizeStage() {
  wrap.style.setProperty('--ar', state.view === 'video' ? 9 / 16 : state.view === 'mockup' ? (state.mockup.orient === 'portrait' ? 3 / 4 : 4 / 3) : 1);
  requestAnimationFrame(() => {
    const r = wrap.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (w && h && (stage.width !== w || stage.height !== h)) {
      stage.width = w;
      stage.height = h;
    }
    invalidate();
  });
}

const stageRes = (R) => (state.interacting ? 420 : clamp(Math.ceil((2 * R) / 100) * 100, 400, 1200));
const isDark = () => state.lightsOff && state.disc.finish === 'glow';
const sideFor = (i) => (state.mockup.layout === 'double' && state.disc.add.etch && i === 0 ? 'B' : state.side);
function mockOpts(cover, photo, getLayer) {
  return {
    cover, photo, getLayer, flakes: getFlakes(), disc: state.disc, light: state.light, dark: isDark(), rotation: shownRotation(),
    layout: state.mockup.layout, bg: state.mockup.bg, showName: state.mockup.showName,
    versionName: state.disc.versionName, info: state.info,
  };
}

function renderStage() {
  const W = stage.width, H = stage.height;
  if (!W || !H || !state.img) return;
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, W, H);
  if (state.view === 'cover') {
    sctx.save();
    sctx.scale(W / 1000, H / 1000);
    drawCover(sctx, getPhoto(state.interacting ? 500 : clamp(Math.ceil(W / 200) * 200, 600, 1200)), state.cover, state.info, state.disc.versionName, state.selected);
    sctx.restore();
  } else if (state.view === 'disc') {
    drawBackground(sctx, W, H, state.mockup.bg, getPhoto(640));
    const R = Math.min(W, H) * 0.45;
    if (isDark()) {
      sctx.fillStyle = 'rgba(3,4,6,0.92)';
      sctx.fillRect(0, 0, W, H);
    } else drawDiscShadow(sctx, W / 2, H / 2, R, state.disc);
    drawDisc(sctx, W / 2, H / 2, R, getDiscLayer(stageRes(R)), state.disc, getFlakes(), { rotation: shownRotation(), light: state.light, dark: isDark() });
  } else if (state.view === 'video') {
    video.drawStage(sctx, W, H);
  } else {
    renderMockup(sctx, W, H, mockOpts(getCover(800), getPhoto(640), (R, i) => getDiscLayer(stageRes(R), sideFor(i))));
  }
}

// 动画唱片频闪：唱片按 33⅓ 转的真实转速转，但只在每转过一格时「闪」一下，
// 每次看到的都是下一格，所以那一圈小图看起来在原地动
const TURN_SECS = 18; // 唱片页、成品页、成品转动视频：18 秒转一圈
const STROBE_SPEED = (33.333 / 60) * TAU;
function shownRotation() {
  if (!state.strobe) return state.rotation;
  const step = TAU / ZOE_N;
  return Math.round(state.rotation / step) * step;
}

function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  let omega = 0;
  if (state.view === 'disc' && state.strobe) {
    omega = STROBE_SPEED;
    const before = shownRotation();
    state.rotation = (state.rotation + dt * omega) % TAU;
    if (shownRotation() !== before) dirty = true;
  } else if ((state.view === 'disc' || state.view === 'mockup') && state.spinning) {
    // 唱片和成品页都慢慢转：18 秒一圈
    omega = TAU / TURN_SECS;
    state.rotation = (state.rotation + dt * omega) % TAU;
    dirty = true;
  }
  // 液体夹层：液面跟着鼠标或手机的倾斜晃，亮片一直在漂
  if (state.disc.add.liquid && state.view !== 'cover') {
    stepLiquid(dt, clamp((state.light + 0.8) * 0.6, -0.6, 0.6), omega);
    dirty = true;
  }
  if (state.view === 'video' && video.tick(dt)) dirty = true;
  if (dirty) {
    dirty = false;
    try { renderStage(); } catch (e) { console.error(e); }
  }
  requestAnimationFrame(frame);
}

// ---------------- 手势 ----------------
const pointers = new Map();
let drag = null;
let pinch = null;
function localPt(e) {
  const r = stage.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
}
function discCenter(p) {
  if (state.view === 'mockup') {
    const g = layoutGeom(p.w, p.h, state.mockup.layout, state.mockup.showName);
    const d = g.discs[g.discs.length - 1];
    return { x: d.cx, y: d.cy, R: d.R };
  }
  return { x: p.w / 2, y: p.h / 2, R: Math.min(p.w, p.h) * 0.45 };
}
function setLight(p) {
  const c = discCenter(p);
  state.light = Math.atan2(p.y - c.y, p.x - c.x);
  invalidate();
}
const toCover = (p) => ({ x: (p.x / p.w) * 1000, y: (p.y / p.h) * 1000 });
const pdist = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };

stage.addEventListener('pointerdown', (e) => {
  if (!state.img) return;
  stage.setPointerCapture(e.pointerId);
  const p = localPt(e);
  pointers.set(e.pointerId, p);
  if (pointers.size === 2) {
    drag = null;
    const st = selectedSticker();
    pinch = { d0: pdist(), st, s0: st ? st.s : state.cover.zoom };
    return;
  }
  if (state.view === 'cover') {
    const q = toCover(p);
    const hit = hitSticker(state.cover.stickers, q.x, q.y);
    if (hit) {
      if (state.selected !== hit.id) selectSticker(hit.id);
      drag = { kind: 'sticker', st: hit, dx: q.x - hit.x, dy: q.y - hit.y };
    } else {
      if (state.selected) selectSticker(null);
      drag = { kind: 'pan', sx: q.x, sy: q.y, ox: state.cover.ox, oy: state.cover.oy };
    }
  } else {
    drag = { kind: 'light', sx: p.x, sy: p.y, moved: false };
    setLight(p);
  }
});

stage.addEventListener('pointermove', (e) => {
  const p = localPt(e);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
  if (pinch && pointers.size >= 2) {
    if (state.view !== 'cover') return;
    const k = pdist() / pinch.d0;
    if (pinch.st) pinch.st.s = clamp(pinch.s0 * k, 0.2, 3);
    else {
      state.interacting = true;
      state.cover.zoom = clamp(pinch.s0 * k, 1, 4);
      clampOffset(state.img, state.cover);
    }
    invalidate();
    return;
  }
  if (!drag) {
    if (e.pointerType === 'mouse' && state.view !== 'cover' && state.img) setLight(p);
    return;
  }
  if (drag.kind === 'light') {
    if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 6) drag.moved = true;
    setLight(p);
    return;
  }
  const q = toCover(p);
  if (drag.kind === 'sticker') {
    drag.st.x = clamp(q.x - drag.dx, 0, 1000);
    drag.st.y = clamp(q.y - drag.dy, 0, 1000);
  } else {
    state.interacting = true;
    state.cover.ox = drag.ox + (q.x - drag.sx) / 1000;
    state.cover.oy = drag.oy + (q.y - drag.sy) / 1000;
    clampOffset(state.img, state.cover);
  }
  invalidate();
});

function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pinch) {
    if (pointers.size < 2) {
      pinch = null;
      drag = null;
      state.interacting = false;
      syncUI();
      invalidate();
    }
    return;
  }
  if (drag && drag.kind === 'light' && !drag.moved && state.view === 'disc') {
    const p = localPt(e);
    const c = discCenter(p);
    if (Math.hypot(p.x - c.x, p.y - c.y) < c.R * GEO.label) {
      setTab('label');
      flashLabelToggle();
    }
  }
  if (drag && drag.kind !== 'light') {
    state.interacting = false;
    syncUI();
    invalidate();
  }
  drag = null;
}
stage.addEventListener('pointerup', endPointer);
stage.addEventListener('pointercancel', endPointer);

stage.addEventListener('wheel', (e) => {
  if (state.view !== 'cover' || !state.img) return;
  e.preventDefault();
  const k = Math.exp(-e.deltaY * 0.0015);
  const st = selectedSticker();
  if (st) st.s = clamp(st.s * k, 0.2, 3);
  else {
    state.cover.zoom = clamp(state.cover.zoom * k, 1, 4);
    clampOffset(state.img, state.cover);
  }
  syncUI();
  invalidate();
}, { passive: false });

// ---------------- 标签页 ----------------
const TAB_VIEW = { start: 'mockup', cover: 'cover', disc: 'disc', label: 'disc', export: 'mockup', video: 'video' };
const coarse = matchMedia('(pointer: coarse)').matches;

function updateStageFoot() {
  const t = {
    cover: `拖动照片调整位置，点贴纸可以选中和移动，${coarse ? '双指缩放' : '滚轮缩放'}`,
    disc: `点中间的标贴可以编辑它，${coarse ? '手指滑动看反光' : '移动鼠标看反光'}`,
    mockup: coarse ? '手指在画面上滑动，看唱片反光' : '移动鼠标，看唱片反光',
    video: '唱片在慢慢转，转速在右边「场景」里调；选好歌点「试听」看字幕',
  }[state.view];
  $('#stageHint').textContent = t;
  const d = state.disc;
  $('#btnSpin').hidden = (state.view !== 'disc' && state.view !== 'mockup') || state.strobe;
  $('#btnSpin').textContent = state.spinning ? '暂停转动' : '转起来';
  $('#btnLights').hidden = d.finish !== 'glow' || state.view === 'cover' || state.view === 'video';
  $('#btnLights').textContent = state.lightsOff ? '开灯' : '关灯看夜光';
  $('#btnFlip').hidden = !d.add.etch || state.view !== 'disc';
  $('#btnFlip').textContent = state.side === 'A' ? '翻到 B 面' : '翻回 A 面';
  $('#btnStrobe').hidden = !d.add.zoetrope || state.view !== 'disc';
  $('#btnStrobe').textContent = state.strobe ? '停止播放' : '频闪播放';
  $('#btnGyro').hidden = !(coarse && 'DeviceOrientationEvent' in window) || state.view === 'cover' || state.view === 'video';
}

function setView(v) {
  if (v !== 'video' && video) video.pause();
  state.view = v;
  document.querySelectorAll('.views button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  updateStageFoot();
  sizeStage();
}

function setTab(t) {
  state.tab = t;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('.tab-body').forEach((b) => { b.hidden = b.id !== `tab-${t}`; });
  if (t !== 'cover' && state.selected) { state.selected = null; renderStickerPanel(); }
  setView(TAB_VIEW[t]);
}

document.querySelectorAll('.tabs button').forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });
document.querySelectorAll('.views button').forEach((b) => { b.onclick = () => setView(b.dataset.view); });
$('#btnSpin').onclick = () => { state.spinning = !state.spinning; updateStageFoot(); };
// 放大预览：收起右边面板，画布占满窗口；再点一下或按 Esc 恢复
const setZoomed = (on) => {
  document.querySelector('.app').classList.toggle('zoomed', on);
  document.body.classList.toggle('zoomed', on);
  $('#btnZoom').textContent = on ? '退出放大' : '放大预览';
  sizeStage();
};
$('#btnZoom').onclick = () => setZoomed(!document.querySelector('.app').classList.contains('zoomed'));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('.app').classList.contains('zoomed')) setZoomed(false);
});
$('#btnLights').onclick = () => { state.lightsOff = !state.lightsOff; updateStageFoot(); invalidate(); };
$('#btnFlip').onclick = () => { state.side = state.side === 'A' ? 'B' : 'A'; updateStageFoot(); invalidate(); };
$('#btnStrobe').onclick = () => { state.strobe = !state.strobe; updateStageFoot(); invalidate(); };
$('#btnGyro').onclick = async () => {
  try {
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') return;
    }
    window.addEventListener('deviceorientation', (e) => {
      state.light = -0.8 + (e.gamma || 0) * 0.05 + ((e.beta || 45) - 45) * 0.03;
      invalidate();
    });
    $('#btnGyro').hidden = true;
  } catch (err) {
    console.warn(err);
  }
};

// ---------------- 上传 ----------------
const fileInput = $('#file');
$('#btnUploadTop').onclick = () => fileInput.click();
fileInput.addEventListener('change', () => {
  const f = fileInput.files && fileInput.files[0];
  if (!f) return;
  const url = URL.createObjectURL(f);
  const im = new Image();
  im.onload = () => {
    const max = 2000;
    const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    const c = makeCanvas(im.naturalWidth * k, im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    // 先裁剪，点「用这张」才换上；取消就保留原来的照片
    openCropper(c, null).then(async (res) => {
      if (!res) return;
      await startNewProject();
      state.srcImg = c;
      state.crop = res.crop;
      setPhoto(res.canvas);
      saveNow(true);
    });
  };
  im.onerror = () => {
    URL.revokeObjectURL(url);
    alert('这张图片打不开，换一张试试');
  };
  im.src = url;
  fileInput.value = '';
});

// ---------------- 视频 ----------------
const video = initVideo({
  state, getDiscLayer, getFlakes, getCover, invalidate, sync: () => syncUI(),
  ui: { section, hint, label, btn, chips, slider, toggle, field, onSync, el },
});

// ---------------- 启动 ----------------
function defaultStickers() {
  const list = [newSticker('title', 500, 115), newSticker('hype', 185, 820), newSticker('pa', 878, 922, {})];
  list[1].s = 0.85;
  list[2].s = 0.7;
  return list;
}
state.cover.stickers = defaultStickers();
state.srcImg = makeDemoPhoto();
setPhoto(state.srcImg);

buildStart($('#tab-start'));

// 真实素材在后台加载，好了以后把已经画好的唱片清掉重画
const redrawAll = () => {
  for (const k of Object.keys(cache)) delete cache[k];
  renderCards();
  invalidate();
};
loadFlowerSprites().then((list) => { if (list.length) redrawAll(); });
onTexReady(() => redrawAll());
// 云雾、大理石最常用，马上加载；其他的等页面稳定后再加载；背面蚀刻的纹样最大，用到才加载
loadTex('smoke');
loadTex('marble');
setTimeout(() => ['splat', 'spray', 'speckle', 'pearl', 'metal', 'glitter'].forEach(loadTex), 1500);
buildCover($('#tab-cover'));
buildDisc($('#tab-disc'));
buildLabel($('#tab-label'));
buildExport($('#tab-export'));
video.build($('#tab-video'));
renderCards();
setTab('start');
new ResizeObserver(() => sizeStage()).observe(document.querySelector('.canvas-area'));
syncUI();
requestAnimationFrame(frame);

// ---------------- 作品：自动保存、恢复、我的作品 ----------------
// 存在这台设备的浏览器里：每 1.5 秒看一次有没有改动，有就存；刷新、关掉页面再打开会回到上次的作品
let currentId = null, savedKey = '', savedPhotoVer = -1, savedAudio = null, saving = false, storeOK = false;
let quietKey = '', quietPhotoVer = -1; // 示例作品没改过、或者刚删掉的作品没再改过，就不存
const DEF = JSON.parse(JSON.stringify({ info: state.info, cover: state.cover, mockup: state.mockup, labelAuto: state.labelAuto }));

function snapshot() {
  return {
    info: state.info, cover: state.cover, disc: state.disc, labelMode: state.labelMode, labelAuto: state.labelAuto,
    labelCustom: state.labelCustom, mockup: state.mockup, crop: state.crop, side: state.side, light: state.light,
    video: video.getSettings(),
  };
}
const canvasBlob = (c, type = 'image/jpeg', q = 0.92) => new Promise((r) => c.toBlob(r, type, q));
const projectName = () => (state.info.album && state.info.album !== 'Untitled' ? state.info.album : '未命名');
function makeThumb() {
  const portrait = state.mockup.orient === 'portrait';
  const W = portrait ? 300 : 400, H = portrait ? 400 : 300;
  const c = makeCanvas(W, H);
  renderMockup(c.getContext('2d'), W, H, { ...mockOpts(getCover(500), getPhoto(640), (R, i) => getDiscLayer(400, sideFor(i))), rotation: 0 });
  return canvasBlob(c, 'image/jpeg', 0.8);
}

async function saveNow(force = false) {
  if (!storeOK || saving || !state.img) return;
  const key = JSON.stringify(snapshot());
  const audioBlob = video.getAudio();
  if (!currentId && key === quietKey && state.photoVer === quietPhotoVer && !audioBlob) return;
  if (!force && currentId && key === savedKey && state.photoVer === savedPhotoVer && audioBlob === savedAudio) return;
  saving = true;
  try {
    const isNew = !currentId;
    if (isNew) { currentId = P.newId(); P.setLast(currentId); }
    const id = currentId;
    if (isNew || state.photoVer !== savedPhotoVer) {
      await P.putFile(`${id}:img`, await canvasBlob(state.img, 'image/jpeg', 0.92));
      await P.putFile(`${id}:src`, state.srcImg && state.srcImg !== state.img ? await canvasBlob(state.srcImg, 'image/jpeg', 0.9) : null);
    }
    if (isNew || audioBlob !== savedAudio) await P.putFile(`${id}:audio`, audioBlob || null);
    const prev = isNew ? null : await P.getProject(id);
    const now = Date.now();
    await P.putProject({ id, created: prev?.created || now, updated: now, name: projectName(), data: JSON.parse(key), thumb: await makeThumb() });
    if (id === currentId) { savedKey = key; savedPhotoVer = state.photoVer; savedAudio = audioBlob; }
    renderProjects();
  } catch (e) {
    console.warn('保存失败', e);
  }
  saving = false;
}

const blobCanvas = async (b) => {
  const bm = await createImageBitmap(b);
  const c = makeCanvas(bm.width, bm.height);
  c.getContext('2d').drawImage(bm, 0, 0);
  if (bm.close) bm.close();
  return c;
};

async function openProject(id) {
  const p = await P.getProject(id);
  const imgBlob = p && (await P.getFile(`${id}:img`));
  if (!imgBlob) return false;
  const srcBlob = await P.getFile(`${id}:src`);
  const audioBlob = await P.getFile(`${id}:audio`);
  const d = p.data || {};
  video.pause();
  state.img = await blobCanvas(imgBlob);
  state.srcImg = srcBlob ? await blobCanvas(srcBlob) : state.img;
  state.crop = d.crop || null;
  state.A = analyze(extractPalette(state.img));
  Object.assign(state.info, JSON.parse(JSON.stringify(DEF.info)), d.info || {});
  Object.assign(state.cover, JSON.parse(JSON.stringify(DEF.cover)), d.cover || {});
  if (d.disc) Object.assign(state.disc, d.disc);
  state.labelMode = d.labelMode || 'auto';
  state.labelAuto = d.labelAuto || JSON.parse(JSON.stringify(DEF.labelAuto));
  state.labelCustom = d.labelCustom || null;
  Object.assign(state.mockup, JSON.parse(JSON.stringify(DEF.mockup)), d.mockup || {});
  state.side = d.side || 'A';
  if (typeof d.light === 'number') state.light = d.light;
  syncStickerIds(state.cover.stickers);
  state.selected = null;
  state.photoVer++;
  for (const k of Object.keys(cache)) delete cache[k];
  currentId = id;
  P.setLast(id);
  await video.restore(d.video, audioBlob, d.video && d.video.fileName);
  renderStickerPanel();
  renderCards();
  update();
  sizeStage();
  savedKey = JSON.stringify(snapshot());
  savedPhotoVer = state.photoVer;
  savedAudio = video.getAudio();
  renderProjects();
  return true;
}

// 上传新照片：先把当前的存好，再开一个新作品（名字和歌都清空，艺人名留着）
async function startNewProject() {
  await saveNow();
  video.pause();
  currentId = null;
  savedKey = '';
  savedPhotoVer = -1;
  savedAudio = null;
  const artist = state.info.artist;
  Object.assign(state.info, JSON.parse(JSON.stringify(DEF.info)), { artist });
  Object.assign(state.cover, JSON.parse(JSON.stringify(DEF.cover)));
  state.cover.stickers = defaultStickers();
  state.labelMode = 'auto';
  state.labelCustom = null;
  state.selected = null;
  state.side = 'A';
  renderStickerPanel();
  await video.restore(null, null, '');
}

const fmtTime = (t) => {
  const d = new Date(t), p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
async function renderProjects() {
  if (!projEl) return;
  let list = [];
  try { list = storeOK ? await P.listProjects() : []; } catch { list = []; }
  projEl.parentNode.hidden = !list.length;
  projEl.innerHTML = '';
  const add = el('button', 'proj proj-add');
  add.type = 'button';
  add.innerHTML = '<span class="proj-plus">＋</span><span class="proj-name">新作品</span>';
  add.onclick = () => fileInput.click();
  projEl.appendChild(add);
  for (const p of list) {
    const card = el('div', 'proj' + (p.id === currentId ? ' on' : ''));
    const im = el('img');
    if (p.thumb) {
      const u = URL.createObjectURL(p.thumb);
      im.onload = () => URL.revokeObjectURL(u);
      im.src = u;
    }
    const del = el('button', 'proj-del', '×');
    del.type = 'button';
    del.title = '删除这个作品';
    del.onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`删除「${p.name}」？删了就找不回来了`)) return;
      await P.deleteProject(p.id);
      if (p.id === currentId) {
        // 删的是正在改的：画面先留着，不再自动存，除非又改了东西
        currentId = null;
        P.setLast(null);
        quietKey = JSON.stringify(snapshot());
        quietPhotoVer = state.photoVer;
      }
      renderProjects();
    };
    card.append(im, el('span', 'proj-name', p.name), el('span', 'proj-time', fmtTime(p.updated)), del);
    card.onclick = async () => {
      if (p.id === currentId) return;
      await saveNow();
      await openProject(p.id);
    };
    projEl.appendChild(card);
  }
}

(async () => {
  storeOK = await P.available();
  quietKey = JSON.stringify(snapshot());
  quietPhotoVer = state.photoVer;
  if (storeOK) {
    try {
      const list = await P.listProjects();
      const last = P.getLast();
      const target = list.find((p) => p.id === last) || list[0];
      if (target) await openProject(target.id);
    } catch (e) {
      console.warn('读取作品失败', e);
    }
    setInterval(() => saveNow(), 1500);
    addEventListener('pagehide', () => saveNow());
    document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  }
  renderProjects();
})();

// 给调试用
window.__vinyl = { state, setPhoto, applyRecipe, update, syncUI, setTab, setView, video, saveNow, openProject, startNewProject };
