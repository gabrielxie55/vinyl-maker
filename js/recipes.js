// 意象库：每个风格是一份「关键词 → 唱片配方」
// 颜色从照片里取，但会按风格的意思调过，不是照搬封面
import { hsl, hexToHsl, colorName, monoize } from './color.js';

export const RECIPES = [
  {
    id: 'mist', zh: '血雾放射',
    tags: ['血', '撞', '车祸', '心碎', '痛', '红', '暴', 'crash', 'blood', 'kill', 'red'],
    disc: { material: 'translucent', field: 'radialmist', fieldAmt: 0.6, add: { splatter: true }, density: 0.45, size: 0.45, finish: 'none' },
    colors: (A) => { const h = A.redHue ?? A.vivid.h; return { base: '#f3efee', a1: hsl(h, 0.85, 0.45), a2: hsl(h, 0.8, 0.27) }; },
    label: () => ({ style: 'blackbig', bg: '#141414', fg: '#f5f5f5' }),
    name: (c) => `${colorName(c.a1)} Mist Burst`,
    score: (A) => A.red * 4 + A.warm * 0.8,
  },
  {
    id: 'rain', zh: '阴雨烟雾',
    tags: ['雨', '忧郁', '伤', '灰', '蓝', '英伦', '孤独', '冬', 'rain', 'blue', 'sad', 'grey'],
    disc: { material: 'milky', field: 'marble', fieldAmt: 0.4, veins: 1, add: {}, density: 0.5, size: 0.5, finish: 'none' },
    colors: (A) => ({ base: hsl(A.dominant.h, 0.06, 0.8), a1: hsl(A.blueHue ?? 205, 0.62, 0.58), a2: '#2a292d' }),
    label: () => ({ style: 'minimal', bg: '#ebe8e1', fg: '#6f6a62' }),
    name: (c) => `${colorName(c.a1)} Smoke Marble`,
    score: (A) => (A.mono ? 2.4 : A.blue * 2 + (A.avgS < 0.3 ? 0.6 : 0) + (A.avgS < 0.2 ? 0.5 : 0)),
  },
  {
    id: 'garden', zh: '透明压花',
    tags: ['花', '春', '草', '森林', '自然', '树', '夏', 'garden', 'flower', 'spring', 'clearing', 'bloom'],
    disc: { material: 'clear', field: 'none', fieldAmt: 0.5, add: { flowers: true }, density: 0.5, size: 0.5, finish: 'none' },
    colors: (A) => ({ base: hsl(A.dominant.h, 0.12, 0.93), a1: hsl(A.vivid.h, 0.7, 0.62), a2: hsl(A.second.h, 0.65, 0.7) }),
    label: (c, A) => ({ style: 'solid', bg: hsl(A.vivid.h, 0.68, 0.38), fg: '#f6efe4' }),
    name: () => 'Pressed Garden Clear',
    score: (A) => A.green * 3 + 0.25,
  },
  {
    id: 'cloud', zh: '粉色云雾',
    tags: ['云', '梦', '少女', '粉', '甜', '恋', '天空', '秋千', 'cloud', 'dream', 'pink', 'sky'],
    disc: { material: 'translucent', field: 'smoke', fieldAmt: 0.6, add: {}, density: 0.5, size: 0.5, finish: 'none' },
    colors: (A) => { const h = A.pinkHue ?? A.vivid.h; return { base: hsl(h, 0.6, 0.82), a1: '#ffffff', a2: hsl(h, 0.78, 0.55) }; },
    label: () => ({ style: 'photo', bg: '#ffffff', fg: '#ffffff' }),
    name: (c) => `${colorName(c.base)} Cloud`,
    score: (A) => A.pink * 3.5 + (A.avgL > 0.6 ? 0.4 : 0),
  },
  {
    id: 'sunset', zh: '落日大理石',
    tags: ['夏', '橘', '日落', '海', '阳光', '热', 'sun', 'summer', 'orange', 'beach'],
    disc: { material: 'translucent', field: 'marble', fieldAmt: 0.28, veins: 0.15, add: {}, density: 0.5, size: 0.5, finish: 'none' },
    colors: (A) => { const h = A.warmHue ?? A.mixHue; return { base: hsl(h, 0.88, 0.5), a1: hsl(h - 8, 0.85, 0.3), a2: hsl(h + 10, 0.95, 0.66) }; },
    label: () => ({ style: 'blackbig', bg: '#121212', fg: '#ffd23f' }),
    name: (c) => `Marbled ${colorName(c.base)}`,
    score: (A) => A.warm * 2.5 + A.red * 1.2,
  },
  {
    id: 'galaxy', zh: '星夜闪粉',
    tags: ['夜', '星', '宇宙', '月', '银河', 'night', 'star', 'galaxy', 'moon', 'space'],
    disc: { material: 'translucent', field: 'smoke', fieldAmt: 0.35, add: {}, density: 0.35, size: 0.3, finish: 'glitter' },
    colors: (A) => { const h = A.blueHue ?? 232; return { base: hsl(h, 0.6, 0.17), a1: hsl(h + 35, 0.5, 0.42), a2: '#f4f2ff' }; },
    label: () => ({ style: 'photo', bg: '#000000', fg: '#ffffff' }),
    name: (c) => `${colorName(c.base)} Galaxy`,
    score: (A) => (A.mono ? 0.3 : A.dark * 2.2 + A.blue),
  },
  {
    id: 'mono', zh: '黑白放射',
    tags: ['黑白', '胶片', '老', '复古', '电影', 'film', 'fashion', 'music', 'mono'],
    disc: { material: 'clear', field: 'none', fieldAmt: 0.5, add: { cic: true, streaks: true }, density: 0.55, size: 0.5, finish: 'none' },
    colors: () => ({ base: '#ebe9e4', a1: '#f6f3ec', a2: '#24201c' }),
    label: () => ({ style: 'solid', bg: '#161616', fg: '#f2f2f2' }),
    name: () => 'Milky Clear Burst',
    score: (A) => (A.mono || A.avgS < 0.08 ? 3 : A.avgS < 0.15 ? 0.7 : 0),
  },
  {
    id: 'holo', zh: '镭射幻彩',
    tags: ['未来', '镭射', '闪', '科技', '派对', '银', 'y2k', 'holo', 'laser', 'chrome'],
    disc: { material: 'milky', field: 'none', fieldAmt: 0.5, add: {}, density: 0.5, size: 0.5, finish: 'holo' },
    colors: (A) => ({ base: hsl(A.vivid.h, 0.18, 0.84), a1: hsl(A.vivid.h, 0.65, 0.6), a2: hsl(A.vivid.h + 50, 0.6, 0.65) }),
    label: () => ({ style: 'solid', bg: '#f4f4f6', fg: '#222222' }),
    name: (c) => `Iridescent ${colorName(c.base)}`,
    score: () => 0.75,
  },
  {
    id: 'classic', zh: '经典黑胶',
    tags: ['经典', '黑', '极简', '老派', 'classic', 'black'],
    disc: { material: 'black', field: 'none', fieldAmt: 0.5, add: {}, density: 0.5, size: 0.5, finish: 'none' },
    colors: (A) => ({ base: '#141414', a1: hsl(A.vivid.h, 0.6, 0.45), a2: '#222222' }),
    label: (c, A) => ({ style: 'tape', bg: '#f2efe8', fg: '#1d1d1d', accent: hsl(A.vivid.h, 0.62, 0.45) }),
    name: () => 'Classic Black',
    score: (A) => (A.mono ? 1.6 : 0.35),
  },
  {
    id: 'candy', zh: '糖果溅射',
    tags: ['甜', '派对', '糖', '彩', '开心', '玩', 'party', 'candy', 'fun'],
    disc: { material: 'solid', field: 'none', fieldAmt: 0.5, add: { splatter: true }, density: 0.45, size: 0.5, finish: 'none' },
    colors: (A) => ({ base: hsl(A.vivid.h, 0.5, 0.86), a1: hsl(A.vivid.h, 0.82, 0.55), a2: hsl(A.second.h, 0.78, 0.5) }),
    label: (c) => ({ style: 'solid', bg: c.a1, fg: '#ffffff' }),
    name: (c) => `${colorName(c.a1)} Splatter`,
    score: (A) => A.colorful * 0.9 + A.avgS * 1.2,
  },
  {
    id: 'latte', zh: '奶咖倒奶',
    tags: ['咖啡', '拿铁', '奶', '早', '慵懒', '下午', '甜', 'coffee', 'latte', 'espresso', 'milk', 'cafe', 'morning', 'cream'],
    disc: { material: 'translucent', field: 'pour', fieldAmt: 0.5, add: {}, density: 0.5, size: 0.5, finish: 'none' },
    colors: (A) => { const h = A.warmHue != null && A.warmHue < 45 ? A.warmHue : 24; return { base: hsl(h - 6, 0.78, 0.17), a1: '#f6f1e8', a2: hsl(h, 0.45, 0.55) }; },
    label: () => ({ style: 'minimal', bg: '#f1ebe1', fg: '#4a3a2e' }),
    name: () => 'Coffee & Cream',
    score: (A) => 0.55 + A.warm * 1.4 + (A.avgS < 0.45 ? 0.2 : 0),
  },
  {
    id: 'inkring', zh: '烟墨透明边',
    tags: ['墨', '黑白', '烟', '山水', '冷', '雾', '风暴', '水墨', 'ink', 'smoke', 'storm', 'black', 'white'],
    disc: { material: 'clear', field: 'inkring', fieldAmt: 0.5, add: {}, density: 0.5, size: 0.5, finish: 'none' },
    colors: (A) => (A.mono ? { base: '#eef0f1', a1: '#141416', a2: '#eef0f2' } : { base: '#eef0f1', a1: hsl(A.vivid.h, 0.12, 0.08), a2: hsl(A.vivid.h, 0.08, 0.93) }),
    label: () => ({ style: 'minimal', bg: '#eeeae3', fg: '#1f1f1f' }),
    name: () => 'Smoke Ink Clear',
    score: (A) => (A.mono ? 2.8 : A.avgS < 0.25 ? 1.1 : 0.45),
  },
  {
    id: 'cic', zh: '色中色',
    tags: ['双', '两面', '心', '核', '内心', '包裹'],
    disc: { material: 'translucent', field: 'none', fieldAmt: 0.5, add: { cic: true }, density: 0.5, size: 0.45, finish: 'none' },
    colors: (A) => ({ base: hsl(A.vivid.h, 0.78, 0.5), a1: hsl(A.second.h, 0.72, 0.66), a2: '#222222' }),
    label: () => ({ style: 'blackbig', bg: '#111111', fg: '#ffffff' }),
    name: (c) => `${colorName(c.a1)} in ${colorName(c.base)}`,
    score: (A) => 0.5 + (A.colorful >= 2 ? 0.3 : 0),
  },
  {
    id: 'speckle', zh: '芝麻斑点',
    tags: ['可爱', '奶', '饼干', '斑点', '点', 'cookie', 'cream'],
    disc: { material: 'milky', field: 'none', fieldAmt: 0.5, add: { speckle: true }, density: 0.6, size: 0.45, finish: 'none' },
    colors: (A) => ({ base: hsl(A.dominant.h, 0.22, 0.88), a1: hsl(A.vivid.h, 0.7, 0.5), a2: '#1c1b1b' }),
    label: () => ({ style: 'minimal', bg: '#f3efe7', fg: '#3a3631' }),
    name: (c) => `${colorName(c.base)} Speckle`,
    score: (A) => 0.45 + (A.avgL > 0.6 ? 0.2 : 0),
  },
  {
    id: 'pearl', zh: '珍珠贝母',
    tags: ['珍珠', '贝母', '温柔', '婚', '白', '月光', 'pearl', 'shell', 'soft'],
    disc: { material: 'milky', field: 'smoke', fieldAmt: 0.25, add: {}, density: 0.5, size: 0.5, finish: 'pearl' },
    colors: (A) => ({ base: hsl(A.vivid.h, 0.22, 0.88), a1: '#ffffff', a2: hsl(A.vivid.h + 30, 0.3, 0.82) }),
    label: () => ({ style: 'minimal', bg: '#f6f2ea', fg: '#5b554c' }),
    name: (c) => `Pearlescent ${colorName(c.base)}`,
    score: (A) => 0.4 + (A.avgL > 0.62 ? 0.3 : 0),
  },
  {
    id: 'gold', zh: '金属鎏金',
    tags: ['金', '奢', '华丽', '皇', '闪耀', '冠军', 'gold', 'metal', 'luxury', 'chrome'],
    disc: { material: 'solid', field: 'marble', fieldAmt: 0.2, veins: 0, add: {}, density: 0.5, size: 0.5, finish: 'metal' },
    colors: (A) => { const h = A.warmHue ?? 42; return { base: hsl(h, 0.55, 0.55), a1: hsl(h - 6, 0.6, 0.38), a2: hsl(h + 6, 0.65, 0.7) }; },
    label: () => ({ style: 'blackbig', bg: '#121212', fg: '#e6c77a' }),
    name: (c) => { const [h, s] = hexToHsl(c.base); return s > 0.2 && h >= 25 && h < 62 ? 'Metallic Gold' : `Metallic ${colorName(c.base)}`; },
    score: (A) => 0.35 + A.warm * 0.8,
  },
  {
    id: 'glow', zh: '夜光',
    tags: ['夜', '黑暗', '发光', '荧光', '鬼', '万圣', '深夜', 'glow', 'dark', 'neon', 'ghost'],
    disc: { material: 'milky', field: 'none', fieldAmt: 0.5, add: {}, density: 0.5, size: 0.5, finish: 'glow', glowColor: '#7dffa8' },
    colors: () => ({ base: '#e9f2e6', a1: '#cfe6cf', a2: '#9fbf9f' }),
    label: () => ({ style: 'solid', bg: '#141414', fg: '#9dffb8' }),
    name: () => 'Glow In The Dark',
    score: (A) => 0.3 + A.dark * 0.8,
  },
  {
    id: 'liquid', zh: '液体夹层',
    tags: ['水', '海', '流动', '游泳', '泪', '雨', '液体', 'liquid', 'water', 'ocean', 'swim'],
    disc: { material: 'clear', field: 'none', fieldAmt: 0.5, add: { liquid: true }, density: 0.5, size: 0.5, finish: 'none' },
    colors: (A) => ({ base: hsl(A.dominant.h, 0.1, 0.94), a1: hsl(A.blueHue ?? A.vivid.h, 0.75, 0.5), a2: '#ffffff' }),
    label: (c) => ({ style: 'solid', bg: c.a1, fg: '#ffffff' }),
    name: (c) => `Liquid-Filled ${colorName(c.a1)}`,
    score: (A) => 0.3 + A.blue * 1.2,
  },
];

export const getRecipe = (id) => RECIPES.find((r) => r.id === id);

// 风格的配色和标贴：照片是黑白的，就全部变成黑白灰
export function recipeColors(r, A) {
  const c = r.colors(A);
  if (!A || !A.mono) return c;
  const out = { base: monoize(c.base), a1: monoize(c.a1), a2: monoize(c.a2) };
  // 变成灰以后，底色和点缀色不能糊成一片：太接近就把点缀色推亮或推暗
  const L = (hex) => hexToHsl(hex)[2];
  // （只管原本靠颜色区分的那些；本来就是黑白灰搭配的风格不动）
  // 用最大、最小通道的差来判断有没有颜色（接近白色的颜色，HSL 饱和度会虚高）
  const chroma = (hex) => { const n = parseInt(hex.slice(1), 16); const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; return (Math.max(...ch) - Math.min(...ch)) / 255; };
  const wasColorful = chroma(c.base) > 0.2 || chroma(c.a1) > 0.2;
  if (wasColorful && Math.abs(L(out.base) - L(out.a1)) < 0.22) out.a1 = hsl(0, 0, L(out.base) > 0.6 ? L(out.base) - 0.34 : Math.min(0.95, L(out.base) + 0.34));
  return out;
}
export function recipeLabel(r, c, A) {
  const L = r.label(c, A);
  if (!A || !A.mono) return L;
  return { ...L, bg: L.bg && monoize(L.bg), fg: L.fg && monoize(L.fg), accent: L.accent && monoize(L.accent) };
}

// 按照片颜色和关键词给风格排序，前 4 个当推荐，保证里面有一个会闪的
export function rankRecipes(A, text = '') {
  const t = (text || '').toLowerCase();
  const scored = RECIPES.map((r) => ({
    r,
    s: r.score(A) + (t && r.tags.some((k) => t.includes(k.toLowerCase())) ? 5 : 0),
  })).sort((a, b) => b.s - a.s).map((x) => x.r);
  const shiny = (r) => r.disc.finish !== 'none';
  if (!scored.slice(0, 4).some(shiny)) {
    const idx = scored.findIndex(shiny);
    const [s] = scored.splice(idx, 1);
    scored.splice(3, 0, s);
  }
  return scored;
}

// 改过结构以后的通用起名
export function genericName(d) {
  const main = d.material === 'black' ? 'Black' : d.material === 'clear' ? 'Clear' : colorName(d.colors.base);
  const acc = colorName(d.colors.a1);
  let n;
  if (d.add.liquid) return `Liquid-Filled ${acc}`;
  if (d.finish === 'glow') return 'Glow In The Dark';
  if (d.finish === 'holo') n = `Iridescent ${main}`;
  else if (d.finish === 'pearl') n = `Pearlescent ${main}`;
  else if (d.finish === 'metal') n = `Metallic ${main}`;
  else if (d.add.zoetrope) n = `${main} Zoetrope`;
  else if (d.field === 'radialmist') n = `${acc} Mist Burst`;
  else if (d.field === 'marble') n = `Marbled ${main}`;
  else if (d.field === 'smoke') n = `${main} Cloud`;
  else if (d.add.flowers) n = `Pressed Garden ${main}`;
  else if (d.add.splatter) n = `${main} Splatter`;
  else if (d.add.streaks) n = `${main} Burst`;
  else if (d.add.cic) n = `${acc} in ${main}`;
  else if (d.add.speckle) n = `${main} Speckle`;
  else n = main;
  if (d.finish === 'glitter' && !/Glitter/.test(n)) n += ' Glitter';
  if (d.add.etch) n += ' Etched';
  return n;
}
