// 唱片渲染：盘体材质、纹理、加料、纹路、反光、闪粉、镭射
// 看起来像实物的几个关键：
// 1. 颜料是压制时从中心往外挤开的，所以纹理在极坐标里算，再沿半径拖出一根根细丝
// 2. 反光只出现在有纹路的地方，曲目间隔圈、内圈光滑区的反光和纹路区不一样
// 3. 压花、闪粉都夹在胶里面，颜色偏旧，边缘不锐利
import { makeNoise } from './noise.js';
import { hexToRgb, hexToHsl, hsl, luminance } from './color.js';
import { lerp, smoothstep, mulberry32, makeCanvas, TAU, pick, clamp } from './util.js';
import { drawLabel } from './label.js';
import { font } from './fonts.js';
import { drawLuster, drawGlowDay, drawGlowDark, etchMask, drawZoetrope, drawLiquid, LIQUID } from './effects.js';
import { texReady, texPick, texItems, makeSampler, tinted } from './tex.js';

// 12 寸唱片的比例：标贴直径约 1/3，中心孔很小；lead 是外圈导入区开始的位置
export const GEO = { label: 0.335, hole: 0.024, play: 0.405, lead: 0.968 };

export const MATERIALS = {
  black: { alpha: 1, accent: 0.92, see: 1 },
  solid: { alpha: 1, accent: 1, see: 1 },
  translucent: { alpha: 0.74, accent: 0.9, see: 0.75 },
  clear: { alpha: 0.12, accent: 0.92, see: 0.35 },
  milky: { alpha: 0.9, accent: 0.95, see: 0.95 },
};

export const MATERIAL_OPTIONS = [
  { v: 'black', label: '黑胶' },
  { v: 'solid', label: '实色' },
  { v: 'translucent', label: '半透明' },
  { v: 'clear', label: '全透明' },
  { v: 'milky', label: '奶白' },
];
export const FIELD_OPTIONS = [
  { v: 'none', label: '无' },
  { v: 'marble', label: '大理石' },
  { v: 'smoke', label: '云雾' },
  { v: 'radialmist', label: '放射雾' },
  { v: 'pour', label: '倒奶' },
  { v: 'inkring', label: '烟墨透明边' },
];
export const ADD_OPTIONS = [
  { v: 'splatter', label: '溅射' },
  { v: 'speckle', label: '斑点' },
  { v: 'streaks', label: '放射拖痕' },
  { v: 'cic', label: '色中色' },
  { v: 'flowers', label: '压花' },
  { v: 'zoetrope', label: '动画唱片' },
  { v: 'etch', label: '背面蚀刻' },
  { v: 'liquid', label: '液体夹层' },
];
export const FINISH_OPTIONS = [
  { v: 'none', label: '普通' },
  { v: 'glitter', label: '闪粉' },
  { v: 'holo', label: '镭射' },
  { v: 'pearl', label: '珠光' },
  { v: 'metal', label: '金属' },
  { v: 'glow', label: '夜光' },
];

const isClearish = (m) => m === 'clear' || m === 'translucent';

// 每种加料单独的「数量」和「大小」；没单独设过的用整张唱片的默认值
export function addParams(disc, key) {
  const a = disc.amounts && disc.amounts[key];
  return { density: a?.density ?? disc.density ?? 0.5, size: a?.size ?? disc.size ?? 0.5 };
}
const withAdd = (disc, key) => ({ ...disc, ...addParams(disc, key) });

function baseRGB(disc) {
  if (disc.material === 'black') return [17, 17, 19];
  const c = hexToRgb(disc.colors.base);
  if (disc.material === 'milky') return c.map((v) => v + (246 - v) * 0.3);
  return c;
}

// 一维循环噪声（0..1），给每一根放射细丝不同的长短和浓淡
function loopNoise(rand, n) {
  n = Math.max(2, n | 0);
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) v[i] = rand();
  return (t) => {
    const x = (t - Math.floor(t)) * n;
    const i = x | 0, f = x - i, s = f * f * (3 - 2 * f);
    return v[i % n] * (1 - s) + v[(i + 1) % n] * s;
  };
}

// ---- 颜料：在极坐标里算，列 = 角度，行 = 半径 ----
// out / inw：往外、往里拖的长度（颜料往外挤，所以尾巴朝里更长）；fiber：细丝的明显程度；twist：整体的轻微螺旋
const SPECS = {
  marble: { out: 0.025, inw: 0.065, fiber: 0.5, twist: 0.55, mix: 0.6 },
  smoke: { out: 0.025, inw: 0.05, fiber: 0.35, twist: 0.4, mix: 0.6 },
  radialmist: { out: 0.05, inw: 0.24, fiber: 0.95, twist: 0.12, mix: 0.95 },
  // 倒奶：咖啡色透明胶里倒进一大团一大团的奶白，边缘圆润、拖得很少，整体顺着压制方向转一点
  pour: { out: 0.006, inw: 0.014, fiber: 0.12, twist: 0.85, mix: 0.35 },
  // 烟墨透明边：中间一大团黑白灰的墨，被压得一根根往外放射，外面一圈是透明的
  inkring: { out: 0.03, inw: 0.12, fiber: 0.8, twist: 0.25, mix: 0.6 },
  none: { out: 0.03, inw: 0.015, fiber: 0.5, twist: 0.3, mix: 0.7 },
};

function computePigment(disc, F) {
  const field = disc.field;
  const spec = SPECS[field] || SPECS.none;
  const amt = disc.fieldAmt ?? 0.5;
  const off = 0.5 - amt;
  const veins = disc.veins ?? 0.7;
  const cic = !!disc.add.cic;
  const NR = Math.max(48, Math.round(F / 2));
  const NT = F > 1100 ? 4096 : F > 500 ? 2048 : 1024;
  const LR = Math.max(24, NR >> 2), LT = NT >> 2;
  const { fbm2, fbm3 } = makeNoise(disc.seed);
  const rand = mulberry32(disc.seed + 5);
  const twist = spec.twist;

  // 低分辨率：先算出各种大块形状（之后插值，本身很平滑）
  const LN = LR * LT;
  const useA = field === 'marble' || field === 'smoke' || field === 'radialmist' || field === 'pour' || field === 'inkring';
  const LM = new Float32Array(LN);
  const LA = useA ? new Float32Array(LN) : null;
  const LB = useA ? new Float32Array(LN) : null;
  const LD = useA ? new Float32Array(LN) : null;
  const LQ = field === 'marble' ? new Float32Array(LN) : null;
  // 真实纹理：墨水滴进水里、流体画的形状（加载好了才用，没好就用噪声算）
  let sA = null, sB = null, sV = null;
  if (field === 'marble' && texReady('marble')) {
    sA = makeSampler(texPick('marble', disc.seed), disc.seed + 1, 1.0);
    sV = makeSampler(texPick('marble', disc.seed + 3), disc.seed + 2, 1.0);
  } else if (field === 'smoke' && texReady('smoke')) {
    sA = makeSampler(texPick('smoke', disc.seed), disc.seed + 1, 0.9);
    sB = makeSampler(texPick('smoke', disc.seed + 1), disc.seed + 5, 1.1);
  } else if (field === 'radialmist' && texReady('smoke')) {
    sA = makeSampler(texPick('smoke', disc.seed), disc.seed + 1, 0.4);
    sB = makeSampler(texPick('smoke', disc.seed + 2), disc.seed + 5, 1.2);
  } else if (field === 'inkring' && texReady('marble') && texReady('smoke')) {
    // 流体画的卷曲形状做黑白交织，云雾做细碎的白
    sA = makeSampler(texPick('marble', disc.seed), disc.seed + 1, 0.8);
    sB = makeSampler(texPick('smoke', disc.seed + 3), disc.seed + 7, 0.9);
  }
  for (let ri = 0; ri < LR; ri++) {
    const r = (ri + 0.5) / LR;
    for (let ti = 0; ti < LT; ti++) {
      const th = (ti / LT) * TAU + twist * r;
      const c = Math.cos(th), s = Math.sin(th);
      const x = c * r, y = s * r;
      const k = ri * LT + ti;
      LM[k] = fbm2(x * 2.6 + 40, y * 2.6 + 40, 2);
      if (!useA) continue;
      LD[k] = fbm2(x * 0.9 - 9, y * 0.9 + 4, 2);
      if (field === 'marble') {
        if (sA) LA[k] = (sA(x, y) - 0.5) * 1.2;
        else {
          const qx = fbm2(x * 1.5 + 3.1, y * 1.5 + 1.7, 3), qy = fbm2(x * 1.5 - 5.2, y * 1.5 + 9.4, 3);
          LA[k] = fbm2(x * 1.25 + qx * 1.5, y * 1.25 + qy * 1.5, 4);
        }
        LB[k] = fbm2(x * 1.3 + 31, y * 1.3 - 17, 2);
        LQ[k] = fbm2(x * 2.2 + 13, y * 2.2 - 6, 2);
      } else if (field === 'smoke') {
        if (sA) {
          LA[k] = sA(x, y) - 0.15;
          LB[k] = sB(x, y) * 0.9 - 0.2;
        } else {
          const qx = fbm2(x * 1.2 + 3.1, y * 1.2 + 1.7, 3), qy = fbm2(x * 1.2 - 5.2, y * 1.2 + 9.4, 3);
          LA[k] = fbm2(x * 2.0 + qy * 0.9 + 21, y * 2.0 + qx * 0.9 - 8, 4);
          LB[k] = fbm2(x * 1.5 + qx * 1.4, y * 1.5 + qy * 1.4, 5);
        }
      } else if (field === 'pour') {
        // 大团、圆润的形状：低频噪声再扭一下，阈值切出来就是一块块奶
        const qx = fbm2(x * 0.9 + 3.1, y * 0.9 + 1.7, 2), qy = fbm2(x * 0.9 - 5.2, y * 0.9 + 9.4, 2);
        LA[k] = fbm2(x * 1.15 + qx * 1.1 + 7, y * 1.15 + qy * 1.1 - 3, 3);
        LB[k] = fbm2(x * 4.2 + 13, y * 4.2 - 5, 3);
      } else if (field === 'inkring') {
        if (sA) {
          LA[k] = sA(x, y) - 0.5;
          LB[k] = sB(x, y) - 0.45;
        } else {
          const q = fbm2(x * 2 + 1.3, y * 2 - 7, 2);
          LA[k] = fbm2(x * 3.5 + q * 0.9 + 11, y * 3.5 - q * 0.9, 4);
          LB[k] = fbm2(x * 2.4 + 9, y * 2.4 - 2, 4);
        }
      } else if (sA) {
        LA[k] = sA(x, y) * 0.9 - 0.12;
        LB[k] = sB(x, y) - 0.15;
      } else {
        const q = fbm2(x * 2 + 1.3, y * 2 - 7, 2);
        LA[k] = fbm2(x * 4.5 + q * 0.8 + 11, y * 4.5 - q * 0.8, 3);
        LB[k] = fbm2(x * 1.6 + 9, y * 1.6 - 2, 3);
      }
    }
  }

  // 大理石的细脉：角度方向用全分辨率、半径方向用低分辨率算
  // 噪声沿圆周变化快、沿半径变化慢，零值线就是一根根往外放射、弯弯曲曲的细线
  let LV = null;
  if (field === 'marble') {
    LV = new Float32Array(LR * NT);
    for (let ri = 0; ri < LR; ri++) {
      const r = (ri + 0.5) / LR;
      if (r < GEO.label - 0.1) continue;
      const k0 = ri * LT;
      for (let t = 0; t < NT; t++) {
        const fq = (t / NT) * LT, q0 = fq | 0, qf = fq - q0, q1 = (q0 + 1) % LT;
        const wv = (LQ[k0 + q0] * (1 - qf) + LQ[k0 + q1] * qf) * 0.2;
        const th = (t / NT) * TAU + twist * r + wv;
        if (sV) {
          // 真实大理石：沿着一圈圈取样，花纹的边界就成了往外放射、弯弯曲曲的细脉
          const rho = 0.55 + r * 0.45;
          LV[ri * NT + t] = (sV(Math.cos(th) * rho, Math.sin(th) * rho) - 0.5) * 0.5;
        } else {
          // 第三层细节让线条有点毛糙、有分叉，像墨水渗开，不像头发丝
          LV[ri * NT + t] = fbm3(Math.cos(th) * 4.5, Math.sin(th) * 4.5, r * 0.75 + 7, 3);
        }
      }
    }
  }

  // 全分辨率：插值 + 沿半径拖出细丝
  const N = NR * NT;
  const P1 = useA ? new Uint8ClampedArray(N) : null;
  const P2 = useA ? new Uint8ClampedArray(N) : null;
  const PW = field === 'radialmist' || field === 'inkring' ? new Uint8ClampedArray(N) : null;
  const PC = cic ? new Uint8ClampedArray(N) : null;
  const fineN = loopNoise(rand, NT >> 2);
  const coarseN = loopNoise(rand, NT >> 5);
  const lenN = loopNoise(rand, NT >> 3);
  const cicN1 = loopNoise(rand, 5), cicN2 = loopNoise(rand, 17), cicN3 = loopNoise(rand, NT >> 3);
  const pN1 = loopNoise(rand, 4), pN2 = loopNoise(rand, 3), pN3 = loopNoise(rand, 5), pN4 = loopNoise(rand, 4);
  const cicR = 0.5 + addParams(disc, 'cic').size * 0.28;
  const rI = new Int32Array(NR), rF = new Float32Array(NR), rr = new Float32Array(NR);
  for (let i = 0; i < NR; i++) {
    rr[i] = (i + 0.5) / NR;
    const f = clamp(rr[i] * LR - 0.5, 0, LR - 1.001);
    rI[i] = f | 0;
    rF[i] = f - rI[i];
  }
  const col = new Float32Array(NR), tmp = new Float32Array(NR), tmp2 = new Float32Array(NR);
  const vA = new Float32Array(NR), vB = new Float32Array(NR), vD = new Float32Array(NR);
  const dr = 1 / NR;

  // 标贴盖住的中间部分不用算
  const iL = Math.floor((GEO.label - 0.03) * NR);
  const sampleCol = (L, dst, t0, t1, tf) => {
    for (let i = iL; i < NR; i++) {
      const a = rI[i] * LT, b = a + LT;
      const v0 = L[a + t0] + (L[a + t1] - L[a + t0]) * tf;
      const v1 = L[b + t0] + (L[b + t1] - L[b + t0]) * tf;
      dst[i] = v0 + (v1 - v0) * rF[i];
    }
  };
  // 颜料团往外走，身后（靠圆心那侧）留下尾巴
  const smear = (out, base, outL, inL, mixK) => {
    const dOut = Math.exp(-dr / outL), dIn = Math.exp(-dr / inL);
    let acc = 0;
    for (let i = 0; i < NR; i++) { acc = Math.max(col[i], acc * dOut); tmp[i] = acc; }
    acc = 0;
    for (let i = NR - 1; i >= 0; i--) { acc = Math.max(tmp[i], acc * dIn); tmp[i] = acc; }
    for (let i = 0; i < NR; i++) out[base + i] = (col[i] + (tmp[i] - col[i]) * mixK) * 255;
  };

  for (let t = 0; t < NT; t++) {
    const u = t / NT;
    const ft = u * LT, t0 = ft | 0, tf = ft - t0, t1 = (t0 + 1) % LT;
    const fib = 0.6 * fineN(u) + 0.4 * coarseN(u);
    const fibA = 1 - spec.fiber * 0.85 * Math.pow(1 - fib, 1.4);
    const lenF = 0.35 + 1.4 * lenN(u) * lenN(u);
    const base = t * NR;
    if (useA) {
      sampleCol(LA, vA, t0, t1, tf);
      sampleCol(LB, vB, t0, t1, tf);
      sampleCol(LD, vD, t0, t1, tf);
    }
    if (field === 'marble') {
      for (let i = iL; i < NR; i++) {
        const den = smoothstep(-0.35, 0.35, vD[i]);
        col[i] = smoothstep(0.12 + off * 0.3, 0.5 + off * 0.3, vA[i]) * (0.3 + 0.7 * den) * fibA;
      }
      smear(P2, base, spec.out * lenF, spec.inw * lenF, spec.mix);
      for (let i = iL; i < NR; i++) {
        const seg = vB[i];
        // 只在一部分区域出现，长短不一，不是满盘都是线
        const mask = smoothstep(-0.12, 0.2, seg) * smoothstep(-0.3 - amt * 0.3, 0.2, -vD[i]) * veins;
        if (mask < 0.004) continue;
        const a = rI[i] * NT + t, b = a + NT;
        const v = Math.abs(LV[a] + (LV[b] - LV[a]) * rF[i]);
        const w = 0.01 + 0.014 * smoothstep(-0.2, 0.4, seg);
        if (v >= w * 5) continue;
        const l1 = v < w ? 1 - v / w : 0;
        const h1 = 1 - v / (w * 5);
        P1[base + i] = Math.max(l1 * Math.sqrt(l1), h1 * h1 * 0.22) * mask * 255;
      }
    } else if (field === 'smoke') {
      const soft = 1 - (1 - fibA) * 0.6;
      for (let i = iL; i < NR; i++) {
        const den = smoothstep(-0.35, 0.35, vD[i]);
        col[i] = smoothstep(0.2 + off * 0.35, 0.62 + off * 0.35, vA[i]) * (0.35 + 0.65 * den) * soft;
      }
      smear(P2, base, spec.out * lenF, spec.inw * lenF, spec.mix);
      for (let i = iL; i < NR; i++) {
        const v = vB[i] - off * 0.35;
        const ridge = Math.max(0, 1 - Math.abs(v - 0.12) / 0.07);
        col[i] = Math.min(1, smoothstep(-0.05, 0.4, v) * 0.75 + ridge * ridge * 0.3) * soft;
      }
      smear(P1, base, spec.out * lenF * 1.3, spec.inw * lenF, spec.mix);
    } else if (field === 'radialmist') {
      for (let i = iL; i < NR; i++) {
        const outer = smoothstep(0.3, 0.95, rr[i]);
        col[i] = smoothstep(0.08 - amt * 0.3, 0.42, vA[i]) * (0.3 + 0.7 * outer) * fibA;
      }
      smear(P1, base, spec.out * lenF, spec.inw * lenF, spec.mix);
      for (let i = iL; i < NR; i++) col[i] = smoothstep(0.32, 0.6, vA[i]) * smoothstep(0.3, 0.95, rr[i]) * fibA;
      smear(P2, base, spec.out * lenF * 1.2, spec.inw * lenF, spec.mix);
      for (let i = iL; i < NR; i++) col[i] = smoothstep(0.0, 0.45, vB[i]) * (0.55 + 0.45 * fib);
      smear(PW, base, spec.out * 0.4 * lenF, spec.inw, 0.6);
    } else if (field === 'pour') {
      // 奶：两三大团绕着标贴的弯月形，两头圆润、边缘干脆（真的倒奶唱片就是这样，不是满盘碎块）
      // 每一圈：中心半径随角度慢慢变，宽度在一段角度里从 0 长到最宽再收回 0（开方让两头是圆的）
      const grow = 0.75 + amt * 0.5;
      const bands = [
        [GEO.label + 0.17 + (pN1(u) - 0.5) * 0.1, 0.1 * grow * Math.sqrt(clamp((pN2(u) - 0.3) / 0.25, 0, 1))],
        [0.79 + (pN3(u) - 0.5) * 0.1, 0.085 * grow * Math.sqrt(clamp((pN4(u) - 0.42) / 0.2, 0, 1))],
      ];
      for (let i = iL; i < NR; i++) {
        let v = 0, e = 0;
        for (const [c, w] of bands) {
          if (w <= 0) continue;
          const d = Math.abs(rr[i] - c) + vA[i] * 0.03 - w;
          v = Math.max(v, 1 - smoothstep(-0.0035, 0.0035, d));
          e = Math.max(e, Math.max(0, 1 - Math.abs(d + 0.008) / 0.008));
        }
        col[i] = v;
        tmp2[i] = e;
      }
      smear(P1, base, spec.out, spec.inw, spec.mix);
      // 奶里被咖啡染过的几道淡褐色，奶的边上一圈稍深的线
      for (let i = iL; i < NR; i++) col[i] = Math.min(1, tmp2[i] * 0.55 + smoothstep(0.15, 0.55, vB[i]) * 0.4 * col[i]);
      smear(P2, base, spec.out, spec.inw, 0.2);
    } else if (field === 'inkring') {
      // 墨团的外沿：几个大波浪，外面一层比一层薄（像墨被挤开时一圈圈的边），再往外是透明的
      const R0 = 0.66 + amt * 0.2;
      const wob = (cicN1(u) - 0.5) * 0.22 + (cicN2(u) - 0.5) * 0.1 + (cicN3(u) - 0.5) * 0.025;
      const rb = R0 * (1 + wob);
      const t1 = rb + 0.02 * (0.5 + cicN2(u + 0.31) * 1.5);
      const t2 = t1 + 0.025 * (0.4 + cicN2(u + 0.67) * 1.6);
      const t3 = t2 + 0.03 * (0.3 + cicN1(u + 0.5) * 1.7);
      const M = tmp2;
      for (let i = 0; i < NR; i++) {
        const r = rr[i];
        M[i] = Math.max(1 - smoothstep(rb - 0.006, rb + 0.004, r), 0.6 * (1 - smoothstep(t1 - 0.004, t1 + 0.003, r)), 0.34 * (1 - smoothstep(t2 - 0.004, t2 + 0.003, r)), 0.14 * (1 - smoothstep(t3 - 0.005, t3 + 0.004, r)));
      }
      // 灰色打底，整团墨都不透
      for (let i = iL; i < NR; i++) col[i] = M[i];
      smear(PW, base, spec.out * lenF, spec.inw * 0.4, 0.5);
      // 白色：卷曲形状的一边 + 墨团外沿的一圈白边
      for (let i = iL; i < NR; i++) {
        const edgeBand = Math.max(0, 1 - Math.abs(rr[i] - rb) / 0.035);
        const curl = smoothstep(-0.02, 0.14, -vA[i]) * (0.55 + 0.45 * smoothstep(-0.1, 0.25, vB[i]));
        col[i] = Math.min(1, curl * (0.7 + 0.3 * fibA) + edgeBand * (0.5 + 0.5 * fib)) * M[i];
      }
      smear(P2, base, spec.out * lenF * 1.2, spec.inw * lenF, spec.mix);
      // 黑墨：卷曲形状的另一边，靠近标贴的一圈最浓、压得一根根往外放射
      for (let i = iL; i < NR; i++) {
        const deep = 1 - smoothstep(GEO.label + 0.02, GEO.label + 0.16, rr[i]);
        col[i] = Math.min(1, smoothstep(0.0, 0.12, vA[i]) * (0.6 + 0.4 * fibA) + deep * fibA * 0.85) * M[i];
      }
      smear(P1, base, spec.out * lenF, spec.inw * lenF, spec.mix);
    }
    if (PC) {
      // 色中色的边缘：中间那团颜色被挤开，边上是一根根往外的毛边
      // 真的色中色边缘很不规则：几个大波浪，加上往外一层比一层薄的边（像一圈圈水渍）
      const wob = (cicN1(u) - 0.5) * 0.3 + (cicN2(u) - 0.5) * 0.09 + (cicN3(u) - 0.5) * 0.014;
      const rb = cicR * (1 + wob);
      const t1 = rb + 0.014 * (0.6 + cicN2(u + 0.31) * 1.2);
      const t2 = t1 + 0.02 * (0.5 + cicN2(u + 0.67) * 1.3);
      const t3 = t2 + 0.026 * (0.4 + cicN1(u + 0.5) * 1.4);
      const dOut = Math.exp(-dr / ((0.01 + 0.022 * lenF) * (field === 'radialmist' ? 2 : 1)));
      let acc = 0;
      for (let i = 0; i < NR; i++) {
        const r = rr[i];
        let inside = 1 - smoothstep(rb - 0.005, rb + 0.003, r);
        inside = Math.max(inside, 0.62 * (1 - smoothstep(t1 - 0.003, t1 + 0.002, r)), 0.36 * (1 - smoothstep(t2 - 0.003, t2 + 0.002, r)), 0.16 * (1 - smoothstep(t3 - 0.004, t3 + 0.003, r)));
        acc = Math.max(inside, acc * dOut);
        PC[base + i] = (inside + (acc - inside) * fibA * 0.6) * 255;
      }
    }
  }
  return { NR, NT, LR, LT, twist, LM, P1, P2, PW, PC };
}

function bl(A, a0, a1, w00, w01, w10, w11) {
  return (A[a0] * w00 + A[a0 + 1] * w01 + A[a1] * w10 + A[a1 + 1] * w11) / 255;
}

// 逐像素合成底色和纹理，全分辨率
function renderField(disc, F) {
  const P = computePigment(disc, F);
  const { NR, NT, LR, LT, twist, LM, P1, P2, PW, PC } = P;
  const img = new ImageData(F, F);
  const d = img.data;
  const mat = MATERIALS[disc.material] || MATERIALS.solid;
  const bA = mat.alpha, aA = mat.accent;
  const B = baseRGB(disc);
  const C1 = hexToRgb(disc.colors.a1), C2 = hexToRgb(disc.colors.a2);
  const WH = [255, 255, 255];
  const GREY = C1.map((v, k) => v * 0.62 + C2[k] * 0.38);
  const field = disc.field;
  const rand = mulberry32(disc.seed + 3);
  const grain = disc.material === 'black' ? 3 : 5;
  const NTm = NT - 1;
  let cr, cg, cb, ca;
  const over = (c, a) => {
    if (a <= 0.003) return;
    if (a > 1) a = 1;
    const k = ca * (1 - a);
    const oa = a + k;
    cr = (c[0] * a + cr * k) / oa;
    cg = (c[1] * a + cg * k) / oa;
    cb = (c[2] * a + cb * k) / oa;
    ca = oa;
  };

  for (let y = 0; y < F; y++) {
    const py = ((y + 0.5) / F) * 2 - 1;
    for (let x = 0; x < F; x++) {
      const i = (y * F + x) * 4;
      const px = ((x + 0.5) / F) * 2 - 1;
      const r = Math.sqrt(px * px + py * py);
      if (r > 1 || r < GEO.label - 0.006) { d[i + 3] = 0; continue; }
      let u = (Math.atan2(py, px) - twist * r) / TAU;
      u -= Math.floor(u);
      const ft = u * NT, t0 = ft | 0, tf = ft - t0, t1 = (t0 + 1) & NTm;
      const fr = clamp(r * NR - 0.5, 0, NR - 1.001);
      const i0 = fr | 0, rf = fr - i0;
      const a0 = t0 * NR + i0, a1 = t1 * NR + i0;
      const w00 = (1 - tf) * (1 - rf), w01 = (1 - tf) * rf, w10 = tf * (1 - rf), w11 = tf * rf;

      // 底色带一点点不均匀和颗粒，像真的压出来的塑料
      const lt = u * LT, l0 = lt | 0, lf = lt - l0, l1 = (l0 + 1) % LT;
      const lr = clamp(r * LR - 0.5, 0, LR - 1.001), j0 = lr | 0, jf = lr - j0;
      const ja = j0 * LT, jb = ja + LT;
      const m = (LM[ja + l0] * (1 - lf) + LM[ja + l1] * lf) * (1 - jf) + (LM[jb + l0] * (1 - lf) + LM[jb + l1] * lf) * jf;
      const gn = (rand() - 0.5) * grain;
      cr = B[0] * (1 + m * 0.03) + gn;
      cg = B[1] * (1 + m * 0.03) + gn;
      cb = B[2] * (1 + m * 0.03) + gn;
      // 不透明的唱片不能有透光的地方，只有透明、半透明的才会厚薄不均
      ca = bA >= 1 ? 1 : Math.min(1, bA * (1 + m * 0.28 * (1 - bA) * 3));

      if (PC) over(C1, bl(PC, a0, a1, w00, w01, w10, w11) * aA);
      if (field === 'marble') {
        over(C2, bl(P2, a0, a1, w00, w01, w10, w11) * aA * 0.8);
        over(C1, bl(P1, a0, a1, w00, w01, w10, w11) * aA * 0.95);
      } else if (field === 'smoke') {
        over(C2, bl(P2, a0, a1, w00, w01, w10, w11) * aA * 0.62);
        over(C1, bl(P1, a0, a1, w00, w01, w10, w11) * aA * 0.8);
      } else if (field === 'radialmist') {
        over(WH, bl(PW, a0, a1, w00, w01, w10, w11) * aA * 0.5);
        over(C1, bl(P1, a0, a1, w00, w01, w10, w11) * aA * 0.92);
        over(C2, bl(P2, a0, a1, w00, w01, w10, w11) * aA * 0.78);
      } else if (field === 'pour') {
        // 奶是不透明的，咖啡色的胶透光
        over(C1, bl(P1, a0, a1, w00, w01, w10, w11) * 0.97);
        over(C2, bl(P2, a0, a1, w00, w01, w10, w11) * 0.32);
      } else if (field === 'inkring') {
        over(GREY, bl(PW, a0, a1, w00, w01, w10, w11) * 0.96);
        over(C1, bl(P1, a0, a1, w00, w01, w10, w11) * 0.95);
        over(C2, bl(P2, a0, a1, w00, w01, w10, w11) * 0.9);
      }
      d[i] = cr; d[i + 1] = cg; d[i + 2] = cb; d[i + 3] = ca * 255;
    }
  }
  return img;
}

// ---- 纹路：径向剖面（只跟半径有关，转动时不变）----
const PN = 4096;
const profCache = new Map();
function grooveProfile(seed) {
  if (profCache.has(seed)) return profCache.get(seed);
  const rand = mulberry32(seed + 77);
  const nT = 4 + Math.floor(rand() * 3);
  const gaps = [];
  for (let i = 1; i <= nT; i++) gaps.push(lerp(GEO.play + 0.03, GEO.lead - 0.02, i / (nT + 1)) + (rand() - 0.5) * 0.035);
  // 每首歌一个响度，再叠细的起伏：真唱片的纹路在反光下就是一圈圈明暗不同的带子
  const loud = Array.from({ length: nT + 1 }, () => rand() * 2 - 1);
  const fine = Float32Array.from({ length: 302 }, () => rand() * 2 - 1);
  const micro = Float32Array.from({ length: 1202 }, () => rand() * 2 - 1);
  const vn = (arr, n, r) => { const x = r * n, i = x | 0, f = x - i, s = f * f * (3 - 2 * f); return arr[i] * (1 - s) + arr[i + 1] * s; };
  const g2 = (r, c, w) => { const z = (r - c) / w; return Math.exp(-z * z); };
  const L = GEO.label, P = GEO.play, D = GEO.lead, ss = smoothstep;
  const lines = [P - 0.008, P - 0.017, P - 0.027, L + 0.03];
  const ov = new Float32Array(PN), sm = new Float32Array(PN), mm = new Float32Array(PN);
  for (let i = 0; i < PN; i++) {
    const r = i / (PN - 1);
    const inLabel = 1 - ss(L - 0.0015, L + 0.0015, r);
    const run = ss(L, L + 0.004, r) * (1 - ss(P - 0.003, P + 0.002, r));
    const grv = ss(P - 0.002, P + 0.002, r) * (1 - ss(D - 0.002, D + 0.002, r));
    const lead = ss(D - 0.002, D + 0.002, r) * (1 - ss(0.985, 0.99, r));
    const edge = ss(0.985, 0.992, r);
    let gap = 0;
    for (const g of gaps) gap = Math.max(gap, g2(r, g, 0.0021));
    gap *= grv;
    const stack = g2(r, L + 0.013, 0.0028);
    let ln = 0;
    for (const l of lines) ln = Math.max(ln, g2(r, l, 0.0008));
    ln *= run;
    let t = 0;
    while (t < nT && r > gaps[t]) t++;
    const dyn = clamp(loud[t] * 0.45 + vn(fine, 300, r) * 0.4 + vn(micro, 1200, r) * 0.25, -1, 1);
    const g = grv * (1 - gap);
    ov[i] = g * dyn * 0.05 + gap * 0.13 + run * 0.035 + lead * 0.04 + stack * 0.06 - ln * 0.12;
    sm[i] = clamp(inLabel * 0.06 + g * (0.58 + 0.3 * dyn) + gap * 0.12 + run * 0.22 + lead * 0.3 + stack * 0.7 + edge * 0.6 - ln * 0.1, 0, 1);
    mm[i] = clamp(gap + run * 0.75 + lead * 0.85 + stack * 0.5, 0, 1);
  }
  const p = { ov, sm, mm };
  profCache.set(seed, p);
  if (profCache.size > 8) profCache.delete(profCache.keys().next().value);
  return p;
}

// 纹路明暗（画在唱片上）+ 两张反光遮罩（纹路区宽反光、光滑区窄反光）
function grooveMaps(disc, S) {
  const { ov, sm, mm } = grooveProfile(disc.seed);
  const k = disc.material === 'black' ? 1.3 : isClearish(disc.material) ? 1.2 : 1;
  const prof = (A, r) => { const f = r * (PN - 1), i = f | 0, fr = f - i; return i >= PN - 1 ? A[PN - 1] : A[i] + (A[i + 1] - A[i]) * fr; };

  const overlay = makeCanvas(S, S);
  const io = new ImageData(S, S), od = io.data;
  const R = S / 2;
  for (let y = 0; y < S; y++) {
    const dy = y + 0.5 - R;
    for (let x = 0; x < S; x++) {
      const dx = x + 0.5 - R;
      const r = Math.sqrt(dx * dx + dy * dy) / R;
      if (r > 1) continue;
      const o = prof(ov, r) * k;
      const j = (y * S + x) * 4;
      const v = o > 0 ? 255 : 0;
      od[j] = v; od[j + 1] = v; od[j + 2] = v; od[j + 3] = Math.abs(o) * 255;
    }
  }
  overlay.getContext('2d').putImageData(io, 0, 0);

  const M = Math.min(S, 1024), Rm = M / 2;
  const sheen = makeCanvas(M, M), mirror = makeCanvas(M, M);
  const is = new ImageData(M, M), im = new ImageData(M, M);
  for (let y = 0; y < M; y++) {
    const dy = y + 0.5 - Rm;
    for (let x = 0; x < M; x++) {
      const dx = x + 0.5 - Rm;
      const r = Math.sqrt(dx * dx + dy * dy) / Rm;
      if (r > 1) continue;
      const j = (y * M + x) * 4;
      is.data[j] = is.data[j + 1] = is.data[j + 2] = 255;
      is.data[j + 3] = prof(sm, r) * 255;
      im.data[j] = im.data[j + 1] = im.data[j + 2] = 255;
      im.data[j + 3] = prof(mm, r) * 255;
    }
  }
  sheen.getContext('2d').putImageData(is, 0, 0);
  mirror.getContext('2d').putImageData(im, 0, 0);
  return { overlay, sheen, mirror };
}

// ---- 溅射、斑点、拖痕 ----
function blob(ctx, size, rand) {
  const n = 18;
  const ph = [rand() * TAU, rand() * TAU, rand() * TAU];
  const am = [0.16 + rand() * 0.14, 0.08 + rand() * 0.08, 0.04 + rand() * 0.04];
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const r = size * (1 + am[0] * Math.sin(2 * a + ph[0]) + am[1] * Math.sin(3 * a + ph[1]) + am[2] * Math.sin(7 * a + ph[2]));
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  ctx.beginPath();
  const m0 = mid(pts[n - 1], pts[0]);
  ctx.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    const mm = mid(p, q);
    ctx.quadraticCurveTo(p[0], p[1], mm[0], mm[1]);
  }
  ctx.closePath();
  ctx.fill();
}

// 真实颜料飞溅：一团一团的印章按点缀色上色，再加一两片细密的喷雾
function drawRealSplatter(ctx, R, disc, rand, stretch) {
  const stamps = texItems('splat'), sprays = texItems('spray');
  const aA = MATERIALS[disc.material].accent;
  const n = Math.round(10 + disc.density * 40);
  for (let i = 0; i < n; i++) {
    const st = pick(rand, stamps);
    const rr = Math.sqrt(lerp(0.14, 0.92, rand()));
    const th = rand() * TAU;
    const L = R * ((0.08 + disc.size * 0.28) * Math.pow(rand(), 1.1) + 0.05) * (0.7 + st.big * 2);
    const k = L / Math.max(st.w, st.h);
    const img = tinted(st, rand() < 0.62 ? disc.colors.a1 : disc.colors.a2);
    // 溅射的颜料是压进胶里的：沿半径被拉长，越靠外拉得越长，后面拖一道淡淡的尾巴
    const sx = (stretch ? 2.2 : 1.45) + rr * (stretch ? 0.9 : 0.75) + rand() * 0.3;
    const sy = stretch ? 0.72 : 0.82;
    const spin = rand() * TAU;
    ctx.save();
    ctx.translate(Math.cos(th) * rr * R, Math.sin(th) * rr * R);
    ctx.rotate(th);
    ctx.save();
    ctx.translate(-L * 0.35, 0);
    ctx.scale(sx * 1.9, sy * 0.7);
    ctx.rotate(spin);
    ctx.globalAlpha = aA * 0.22;
    ctx.drawImage(img, (-st.w * k) / 2, (-st.h * k) / 2, st.w * k, st.h * k);
    ctx.restore();
    ctx.scale(sx, sy);
    ctx.rotate(spin);
    ctx.globalAlpha = aA * 0.9;
    ctx.drawImage(img, (-st.w * k) / 2, (-st.h * k) / 2, st.w * k, st.h * k);
    ctx.restore();
  }
  if (sprays.length && disc.density > 0.55) {
    const m = disc.density > 0.8 ? 2 : 1;
    for (let i = 0; i < m; i++) {
      const sp = pick(rand, sprays);
      const th = rand() * TAU, rr = lerp(0.55, 0.8, rand());
      const L = R * (0.4 + disc.size * 0.3);
      const k = L / Math.max(sp.w, sp.h);
      ctx.save();
      ctx.translate(Math.cos(th) * rr * R, Math.sin(th) * rr * R);
      ctx.rotate(rand() * TAU);
      ctx.globalAlpha = aA * 0.4;
      ctx.drawImage(tinted(sp, i ? disc.colors.a2 : disc.colors.a1), (-sp.w * k) / 2, (-sp.h * k) / 2, sp.w * k, sp.h * k);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}

function drawSplatter(ctx, R, disc, rand, stretch) {
  if (texReady('splat')) { drawRealSplatter(ctx, R, disc, rand, stretch); return; }
  const n = Math.round(8 + disc.density * 55);
  const aA = MATERIALS[disc.material].accent;
  for (let i = 0; i < n; i++) {
    const rr = Math.sqrt(lerp(0.12, 1.0, rand()));
    const th = rand() * TAU;
    const size = R * (0.012 + disc.size * 0.05) * Math.pow(rand(), 1.6) + R * 0.006;
    ctx.save();
    ctx.translate(Math.cos(th) * rr * R, Math.sin(th) * rr * R);
    ctx.rotate(th);
    // 压制时溅上去的颜料也会被往外挤一点
    ctx.scale(stretch ? 1.9 : 1.15, stretch ? 0.8 : 0.95);
    ctx.fillStyle = rand() < 0.62 ? disc.colors.a1 : disc.colors.a2;
    ctx.globalAlpha = aA * 0.22;
    blob(ctx, size * 1.25, rand);
    ctx.globalAlpha = aA * 0.94;
    blob(ctx, size, rand);
    const ns = Math.floor(rand() * 8);
    for (let k = 0; k < ns; k++) {
      const a = rand() * TAU;
      const dist = size * (1.3 + rand() * 1.8);
      const s = size * (0.08 + rand() * 0.22);
      ctx.beginPath();
      ctx.ellipse(Math.cos(a) * dist, Math.sin(a) * dist, s * (1 + rand()), s, a, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawStreaks(ctx, R, disc, rand) {
  // 放射拖痕：颜料颗粒在压制时被往外拖出来的长条，像干笔刷出来的一束细丝
  // 靠里又细又淡，越往外越粗越深，大多集中在外圈，有的末端积成一小团
  const n = Math.round(50 + disc.density * 230);
  const aA = MATERIALS[disc.material].accent;
  const [cr, cg, cb] = hexToRgb(disc.colors.a2);
  const col = (a) => `rgba(${cr},${cg},${cb},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  const clusters = Array.from({ length: 4 + Math.floor(rand() * 3) }, () => rand() * TAU);
  const rIn = GEO.play - 0.03;
  ctx.save();
  for (let i = 0; i < n; i++) {
    const th = rand() < 0.62 ? pick(rand, clusters) + (rand() - 0.5) * rand() * 1.9 : rand() * TAU;
    // 一多半一直拖到唱片边上，其余的停在半路
    const r1 = rand() < 0.55 ? lerp(0.93, 0.99, rand()) : lerp(0.5, 0.93, Math.pow(rand(), 0.7));
    const len = (0.05 + Math.pow(rand(), 1.6) * 0.42) * (0.6 + disc.size * 0.9);
    const r0 = Math.max(rIn, r1 - len);
    const w = R * (0.0012 + Math.pow(rand(), 2) * 0.006) * (0.6 + disc.size * 0.8);
    const alpha = (0.35 + rand() * 0.5) * aA;
    const fibers = 1 + Math.floor(rand() * 4);
    ctx.save();
    ctx.rotate(th);
    for (let f = 0; f < fibers; f++) {
      const off = (rand() - 0.5) * w * 2.4;
      const a0 = (r0 + rand() * (r1 - r0) * 0.55) * R;
      const a1 = (r1 - rand() * (r1 - r0) * 0.1) * R;
      if (a1 - a0 < R * 0.008) continue;
      const wf = w * (0.22 + rand() * 0.55);
      const drift = (rand() - 0.5) * w * 1.2;
      const g = ctx.createLinearGradient(a0, 0, a1, 0);
      const k = alpha * (0.55 + rand() * 0.45);
      g.addColorStop(0, col(0));
      g.addColorStop(0.35, col(k * 0.45));
      g.addColorStop(0.85, col(k));
      g.addColorStop(1, col(k * 0.8));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(a0, off);
      ctx.quadraticCurveTo((a0 + a1) / 2, off + drift - wf * 0.5, a1, off + drift - wf);
      ctx.quadraticCurveTo(a1 + wf * 1.6, off + drift, a1, off + drift + wf);
      ctx.quadraticCurveTo((a0 + a1) / 2, off + drift + wf * 0.5, a0, off);
      ctx.fill();
    }
    if (rand() < 0.1) {
      // 末端积了一小团颜料
      const br = w * (1.1 + rand() * 1.6);
      ctx.fillStyle = col(alpha);
      ctx.beginPath();
      ctx.ellipse(r1 * R - br * 0.4, (rand() - 0.5) * w, br * (1.3 + rand()), br * 0.8, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();
}

// 真实斑点：照片里拍到的小黑点，按点缀色上色，铺满整张唱片
function drawRealSpeckle(ctx, R, disc, rand) {
  const sp = texItems('speckle')[0];
  const aA = MATERIALS[disc.material].accent;
  const copies = 1 + Math.round(disc.density * 2);
  for (let i = 0; i < copies; i++) {
    // 素材缩小后平铺：「大小」越大，点越大
    const tileW = R * (0.5 + disc.size * 0.7) * (1 + i * 0.35);
    const k = tileW / sp.w;
    const pat = ctx.createPattern(tinted(sp, i === 2 ? disc.colors.a1 : disc.colors.a2), 'repeat');
    if (!pat || !pat.setTransform) continue;
    pat.setTransform(new DOMMatrix().translate(rand() * tileW, rand() * tileW).scale(k));
    ctx.save();
    ctx.rotate(rand() * TAU);
    ctx.globalAlpha = aA * (i ? 0.7 : 0.95);
    ctx.fillStyle = pat;
    ctx.fillRect(-R * 1.5, -R * 1.5, R * 3, R * 3);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawSpeckle(ctx, R, disc, rand) {
  if (texReady('speckle')) { drawRealSpeckle(ctx, R, disc, rand); return; }
  const n = Math.round(250 + disc.density * 2600);
  const aA = MATERIALS[disc.material].accent;
  for (let i = 0; i < n; i++) {
    const rr = Math.sqrt(lerp(0.1, 1, rand()));
    const th = rand() * TAU;
    const s = R * (0.0012 + disc.size * 0.0045) * (0.4 + rand());
    ctx.fillStyle = rand() < 0.72 ? disc.colors.a2 : disc.colors.a1;
    ctx.globalAlpha = aA * (0.7 + rand() * 0.3);
    ctx.beginPath();
    ctx.ellipse(Math.cos(th) * rr * R, Math.sin(th) * rr * R, s * (0.7 + rand() * 0.6), s * (0.7 + rand() * 0.6), rand() * 3, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ---- 压花：真花压扁晒干后夹进透明胶里，颜色旧一点、半透明、带叶脉 ----
const DRY_GREENS = ['#5f7d4a', '#6e8a55', '#56724a', '#7d9160', '#4f6f45'];
function dry(hex, sk = 0.62) {
  const [h, s, l] = hexToHsl(hex);
  return hsl(h, s * sk, clamp(l * 0.9 + 0.07, 0.22, 0.88));
}
function shade(hex, dl) {
  const [h, s, l] = hexToHsl(hex);
  return hsl(h, s, clamp(l + dl, 0, 1));
}

function pLeaf(ctx, len, w, col) {
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -w, len, 0);
  ctx.quadraticCurveTo(len * 0.45, w, 0, 0);
  ctx.fill();
  if (len > 7) {
    ctx.strokeStyle = 'rgba(35,45,20,0.28)';
    ctx.lineWidth = Math.max(0.4, w * 0.14);
    ctx.beginPath();
    ctx.moveTo(len * 0.05, 0);
    ctx.lineTo(len * 0.88, 0);
    ctx.stroke();
  }
}

function pFern(ctx, L, col, rand) {
  const bend = (rand() - 0.5) * 0.45 * L;
  ctx.strokeStyle = shade(col, -0.06);
  ctx.lineWidth = Math.max(0.6, L * 0.011);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(bend, -L / 2, 0, -L);
  ctx.stroke();
  const n = 20 + Math.floor(rand() * 6);
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const x = 2 * (1 - t) * t * bend, y = -t * L;
    const ang = Math.atan2(-L, 2 * bend * (1 - 2 * t));
    const len = L * 0.17 * Math.pow(1 - t, 0.55) * (0.8 + rand() * 0.35) + L * 0.015;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang + side * (0.95 + rand() * 0.2));
      pLeaf(ctx, len, len * 0.2, shade(col, (rand() - 0.5) * 0.08));
      ctx.restore();
    }
  }
}

function pStem(ctx, L, green, rand) {
  ctx.strokeStyle = green;
  ctx.lineWidth = Math.max(0.6, L * 0.03);
  ctx.lineCap = 'round';
  const b = (rand() - 0.5) * L * 0.5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(b, L * 0.5, b * 0.4, L);
  ctx.stroke();
  ctx.save();
  ctx.translate(b * 0.45, L * 0.55);
  ctx.rotate(0.5 + rand() * 0.6);
  pLeaf(ctx, L * 0.3, L * 0.07, shade(green, 0.03));
  ctx.restore();
}

function pDaisy(ctx, r, col, rand) {
  const n = 12 + Math.floor(rand() * 8);
  ctx.lineWidth = Math.max(0.4, r * 0.012);
  ctx.strokeStyle = 'rgba(70,50,30,0.16)';
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + (rand() - 0.5) * 0.25;
    const L = r * (0.8 + rand() * 0.35), w = r * (0.13 + rand() * 0.06);
    ctx.save();
    ctx.rotate(a);
    ctx.fillStyle = shade(col, (rand() - 0.5) * 0.1);
    ctx.beginPath();
    ctx.ellipse(L * 0.55, 0, L * 0.48, w, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(L * 0.22, 0);
    ctx.lineTo(L * 0.95, 0);
    ctx.stroke();
    ctx.restore();
  }
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.3);
  g.addColorStop(0, '#c99a3a');
  g.addColorStop(1, '#86601f');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.28, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(70,40,10,0.45)';
  for (let i = 0; i < 22; i++) {
    const a = rand() * TAU, dd = Math.sqrt(rand()) * r * 0.24;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * dd, Math.sin(a) * dd, r * 0.026, 0, TAU);
    ctx.fill();
  }
}

function pBlossoms(ctx, L, col, green, rand) {
  // 一小枝上开三五朵五瓣小花
  ctx.strokeStyle = green;
  ctx.lineWidth = Math.max(0.5, L * 0.012);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(L * 0.08, -L * 0.4, 0, -L * 0.62);
  ctx.stroke();
  const k = 3 + Math.floor(rand() * 3);
  for (let i = 0; i < k; i++) {
    const a = -Math.PI / 2 + (rand() - 0.5) * 1.6;
    const len = L * (0.18 + rand() * 0.2);
    const ex = Math.cos(a) * len, ey = -L * 0.62 + Math.sin(a) * len;
    ctx.beginPath();
    ctx.moveTo(0, -L * 0.62);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    const r = L * (0.07 + rand() * 0.04);
    ctx.save();
    ctx.translate(ex, ey);
    for (let p = 0; p < 5; p++) {
      const pa = (p / 5) * TAU + rand() * 0.2;
      ctx.fillStyle = shade(col, (rand() - 0.5) * 0.08);
      ctx.beginPath();
      ctx.arc(Math.cos(pa) * r * 0.5, Math.sin(pa) * r * 0.5, r * 0.48, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = '#e6cc6a';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

function pLace(ctx, L, col, green, rand) {
  ctx.strokeStyle = green;
  ctx.lineWidth = Math.max(0.5, L * 0.009);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(L * 0.08, -L * 0.45, 0, -L * 0.72);
  ctx.stroke();
  const rays = 10 + Math.floor(rand() * 6);
  for (let i = 0; i < rays; i++) {
    const a = -Math.PI / 2 + (i / (rays - 1) - 0.5) * 1.8;
    const rl = L * (0.16 + rand() * 0.1);
    const ex = Math.cos(a) * rl, ey = -L * 0.72 + Math.sin(a) * rl;
    ctx.lineWidth = Math.max(0.35, L * 0.005);
    ctx.beginPath();
    ctx.moveTo(0, -L * 0.72);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    for (let k = 0; k < 7; k++) {
      const da = rand() * TAU, dd = rand() * L * 0.032;
      ctx.fillStyle = shade(col, (rand() - 0.5) * 0.1);
      ctx.beginPath();
      ctx.arc(ex + Math.cos(da) * dd, ey + Math.sin(da) * dd, L * (0.007 + rand() * 0.007), 0, TAU);
      ctx.fill();
    }
  }
}

function pBreath(ctx, L, green, rand) {
  // 满天星：细细的分叉，枝头一粒粒小白点
  const tips = [];
  ctx.strokeStyle = green;
  ctx.lineWidth = Math.max(0.35, L * 0.006);
  ctx.lineCap = 'round';
  const branch = (x, y, ang, len, depth) => {
    const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    if (depth === 0) { tips.push([x2, y2]); return; }
    const k = 2 + (rand() < 0.4 ? 1 : 0);
    for (let i = 0; i < k; i++) branch(x2, y2, ang + (rand() - 0.5) * 1.3, len * (0.55 + rand() * 0.2), depth - 1);
  };
  branch(0, 0, -Math.PI / 2, L * 0.38, 3);
  for (const [x, y] of tips) {
    ctx.fillStyle = rand() < 0.8 ? '#f3eee2' : '#e9dcc4';
    ctx.beginPath();
    ctx.arc(x, y, L * 0.016 * (0.7 + rand() * 0.6), 0, TAU);
    ctx.fill();
  }
}

function pSprig(ctx, L, green, rand) {
  const b = (rand() - 0.5) * L * 0.4;
  ctx.strokeStyle = green;
  ctx.lineWidth = Math.max(0.5, L * 0.012);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(b, -L * 0.5, b * 0.3, -L);
  ctx.stroke();
  for (let i = 1; i < 9; i++) {
    const t = i / 9;
    const x = 2 * (1 - t) * t * b + t * t * b * 0.3, y = -t * L;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-Math.PI / 2 + (i % 2 ? 0.75 : -0.75));
    pLeaf(ctx, L * 0.12 * (1 - t * 0.45), L * 0.03, shade(green, (rand() - 0.5) * 0.08));
    ctx.restore();
  }
}

// ---- 真实压花素材：Unsplash 上的压花照片抠出来的，一枝一张 ----
// 加载好之前（或者加载失败）先用上面画出来的花
const FLOWER_DIR = new URL('../assets/flowers/', import.meta.url);
let flowerSprites = null;
let flowerLoading = null;
export function loadFlowerSprites() {
  if (flowerSprites) return Promise.resolve(flowerSprites);
  if (flowerLoading) return flowerLoading;
  flowerLoading = fetch(new URL('flowers.json', FLOWER_DIR))
    .then((r) => r.json())
    .then((list) => Promise.all(list.map((it) => new Promise((done) => {
      const im = new Image();
      im.onload = () => done({ ...it, img: im });
      im.onerror = () => done(null);
      im.src = new URL(it.file, FLOWER_DIR).href;
    }))))
    .then((arr) => { flowerSprites = arr.filter(Boolean); return flowerSprites; })
    .catch(() => { flowerSprites = []; return flowerSprites; });
  return flowerLoading;
}
export const flowerSpritesReady = () => !!(flowerSprites && flowerSprites.length);

// 每种素材在唱片上的真实大小范围（厘米，12 寸唱片半径 15 厘米）
const SPRITE_CM = { green: [6.5, 10], flower: [2.6, 6.2], petal: [1.3, 2.2] };

function drawPressed(ctx, R, disc, rand) {
  const pools = { green: [], flower: [], petal: [] };
  for (const s of flowerSprites) (pools[s.kind] || pools.flower).push(s);
  const n = Math.round(7 + disc.density * 10);
  // 大部分沿着一段弧摆成花环，零星一两枝放在另一边，和真的压花唱片一样
  const c0 = rand() * TAU, span = lerp(3.2, 4.4, rand());
  const items = [];
  const used = new Set();
  for (let i = 0; i < n; i++) {
    const r = rand();
    let kind = r < 0.36 ? 'green' : r < 0.86 ? 'flower' : 'petal';
    if (!pools[kind].length) kind = 'flower';
    // 尽量不重复用同一枝
    let sp = pick(rand, pools[kind]);
    for (let k = 0; k < 4 && used.has(sp.file); k++) sp = pick(rand, pools[kind]);
    used.add(sp.file);
    const stray = i >= n - 2;
    const th = stray ? c0 + span / 2 + (TAU - span) * (0.25 + rand() * 0.5) : c0 - span / 2 + span * ((i + rand() * 0.9) / Math.max(1, n - 2));
    const [lo, hi] = SPRITE_CM[kind] || SPRITE_CM.flower;
    const cm = clamp(sp.cm, lo, hi) * (0.75 + disc.size * 0.5) * (0.9 + rand() * 0.2);
    const L = (R * cm) / 15;
    // 不超出唱片边缘
    const rr = Math.min(lerp(0.5, 0.86, rand()), 0.95 - (L * 0.45) / R);
    items.push({ sp, kind, th, rr, L, rot: th + Math.PI / 2 + (rand() - 0.5) * 2.2, flip: rand() < 0.5 });
  }
  const order = { green: 0, flower: 1, petal: 2 };
  items.sort((a, b) => order[a.kind] - order[b.kind]);

  const S = Math.ceil(2 * R);
  const fc = makeCanvas(S, S);
  const f = fc.getContext('2d');
  f.translate(S / 2, S / 2);
  f.imageSmoothingQuality = 'high';
  for (const it of items) {
    const { img, w, h } = it.sp;
    const k = it.L / Math.max(w, h);
    f.save();
    f.translate(Math.cos(it.th) * it.rr * R, Math.sin(it.th) * it.rr * R);
    f.rotate(it.rot);
    if (it.flip) f.scale(-1, 1);
    f.drawImage(img, (-w * k) / 2, (-h * k) / 2, w * k, h * k);
    f.restore();
  }
  // 夹在胶里：被前面那层胶染上一点颜色，边缘稍微柔一点
  const mat = MATERIALS[disc.material] || MATERIALS.solid;
  const tint = clamp(mat.alpha * 0.35, 0.04, 0.35);
  f.setTransform(1, 0, 0, 1, 0, 0);
  f.globalCompositeOperation = 'source-atop';
  f.globalAlpha = tint;
  f.fillStyle = disc.material === 'black' ? '#151515' : disc.colors.base;
  f.fillRect(0, 0, S, S);
  ctx.save();
  ctx.globalAlpha = 0.93;
  if ('filter' in ctx) ctx.filter = `blur(${Math.max(0.25, R * 0.0005).toFixed(2)}px)`;
  ctx.drawImage(fc, -R, -R, 2 * R, 2 * R);
  ctx.restore();
}

function drawFlowers(ctx, R, disc, rand) {
  if (flowerSpritesReady()) { drawPressed(ctx, R, disc, rand); return; }
  const S = Math.ceil(2 * R);
  const fc = makeCanvas(S, S);
  const f = fc.getContext('2d');
  f.translate(S / 2, S / 2);
  const n = Math.round(8 + disc.density * 12);
  const petals = [dry(disc.colors.a1), dry(disc.colors.a2), '#efe6d2', '#e3bb3e', '#dca2b2', '#8fb2d6', '#f3eee2'];
  // 像真的压花唱片那样，大部分沿着一段弧摆成花环，另外零星一两枝
  const c0 = rand() * TAU, span = lerp(3.2, 4.4, rand());
  for (let i = 0; i < n; i++) {
    const stray = i >= n - 2;
    const th = stray ? c0 + span / 2 + (TAU - span) * (0.25 + rand() * 0.5) : c0 - span / 2 + span * ((i + rand() * 0.9) / (n - 2));
    const rr = lerp(0.5, 0.88, rand());
    const u = R * 0.13 * (0.75 + rand() * 0.5) * (0.75 + disc.size * 0.5);
    const kind = rand();
    const green = pick(rand, DRY_GREENS);
    f.save();
    f.translate(Math.cos(th) * rr * R, Math.sin(th) * rr * R);
    const tang = rand() < 0.6;
    f.rotate(th + Math.PI / 2 + (tang ? (rand() < 0.5 ? -1 : 1) * (1.1 + rand() * 0.4) : (rand() - 0.5) * 0.7));
    if (kind < 0.22) pFern(f, u * 3.2, green, rand);
    else if (kind < 0.47) {
      pStem(f, u * 1.8, green, rand);
      pDaisy(f, u * 0.6, pick(rand, petals), rand);
    } else if (kind < 0.62) pLace(f, u * 2.2, pick(rand, petals), green, rand);
    else if (kind < 0.76) pBreath(f, u * 2.2, green, rand);
    else if (kind < 0.88) pBlossoms(f, u * 1.8, pick(rand, petals), green, rand);
    else pSprig(f, u * 2.6, green, rand);
    f.restore();
  }
  ctx.save();
  ctx.globalAlpha = 0.9;
  if ('filter' in ctx) ctx.filter = `blur(${Math.max(0.3, R * 0.0007).toFixed(2)}px)`;
  ctx.drawImage(fc, -R, -R, 2 * R, 2 * R);
  ctx.restore();
}

function drawRim(ctx, R, disc) {
  ctx.lineWidth = R * 0.012;
  ctx.strokeStyle = isClearish(disc.material) ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.16)';
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.992, 0, TAU);
  ctx.stroke();
}

// ---- 颗粒：照片和纸张的细微噪点 ----
let grainTile = null;
function grainCanvas() {
  if (grainTile) return grainTile;
  const c = makeCanvas(256, 256);
  const x = c.getContext('2d');
  const im = x.createImageData(256, 256);
  const rand = mulberry32(4242);
  for (let i = 0; i < im.data.length; i += 4) {
    const v = 128 + (rand() + rand() + rand() - 1.5) * 70;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = v;
    im.data[i + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  grainTile = c;
  return c;
}
export function filmGrain(ctx, x, y, w, h, alpha = 0.2) {
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = ctx.createPattern(grainCanvas(), 'repeat');
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

// 标贴外那圈光滑区里手刻的编号，真唱片几乎都有
function drawRunoutEtch(ctx, R, disc, label) {
  const lum = disc.material === 'black' ? 0 : luminance(disc.colors.base);
  const col = lum > 0.6 && !isClearish(disc.material) ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.4)';
  const initials = (label.artist || 'XX').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 3) || 'XX';
  const cat = 1000 + (disc.seed % 9000);
  const own = (disc.etch || '').trim();
  const txt = own ? `${own}   ·   ${initials}-${cat}-A1` : `${initials}-${cat}-A1   ·   ${initials.toLowerCase()}`;
  const rad = R * (GEO.label + 0.045);
  let px = Math.max(5, R * 0.015);
  ctx.save();
  ctx.font = font(px, 'mono', 400);
  // 写太长绕不下一圈就把字缩小
  const total = ctx.measureText(txt).width / rad;
  if (total > TAU * 0.92) {
    px *= (TAU * 0.92) / total;
    ctx.font = font(px, 'mono', 400);
  }
  ctx.fillStyle = col;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let a = 0.6 + (disc.seed % 100) / 100;
  for (const ch of txt) {
    const w = ctx.measureText(ch).width / rad;
    a += w / 2;
    ctx.save();
    ctx.rotate(a);
    ctx.fillText(ch, 0, -rad);
    ctx.restore();
    a += w / 2;
  }
  ctx.restore();
}

// 生成唱片本体（不含反光），转动时整张旋转这张图；反光遮罩挂在它身上
export function buildDiscLayer(disc, label, S, photo, side = 'A') {
  S = Math.round(S);
  if (side === 'B') return buildSideB(disc, label, S, photo);
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const R = S / 2;
  const fc = makeCanvas(S, S);
  fc.getContext('2d').putImageData(renderField(disc, S), 0, 0);
  const maps = grooveMaps(disc, S);

  ctx.save();
  ctx.translate(R, R);
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.998, 0, TAU);
  ctx.clip();
  ctx.drawImage(fc, -R, -R, 2 * R, 2 * R);
  if (disc.field === 'pour') drawMilkDrops(ctx, R, disc, mulberry32(disc.seed + 51));
  if (disc.add.flowers) drawFlowers(ctx, R, withAdd(disc, 'flowers'), mulberry32(disc.seed + 11));
  if (disc.add.splatter) drawSplatter(ctx, R, withAdd(disc, 'splatter'), mulberry32(disc.seed + 21), disc.field === 'radialmist');
  if (disc.add.streaks) drawStreaks(ctx, R, withAdd(disc, 'streaks'), mulberry32(disc.seed + 31));
  if (disc.add.speckle) drawSpeckle(ctx, R, withAdd(disc, 'speckle'), mulberry32(disc.seed + 41));
  if (disc.add.zoetrope) drawZoetrope(ctx, R, disc);
  ctx.drawImage(maps.overlay, -R, -R, 2 * R, 2 * R);
  drawRim(ctx, R, disc);
  if (disc.add.liquid) {
    // 液体夹层：中间挖空成透明的腔，液体在画的时候按重力实时画
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(0, 0, R * LIQUID.chamber, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.arc(0, 0, R * LIQUID.chamber, 0, TAU);
    ctx.fill();
  } else if (S >= 300) drawRunoutEtch(ctx, R, disc, label);
  ctx.restore();

  ctx.save();
  ctx.translate(R, R);
  drawLabelBlock(ctx, R, disc.add.liquid ? R * LIQUID.label : R * GEO.label, label, photo);
  ctx.restore();
  c.sheenMask = maps.sheen;
  c.mirrorMask = maps.mirror;
  return c;
}

// 倒奶的唱片上散落的小奶滴：圆的、边上软一点，大小不一
function drawMilkDrops(ctx, R, disc, rand) {
  const [r, g, b] = hexToRgb(disc.colors.a1);
  const n = 10 + Math.round((disc.fieldAmt ?? 0.5) * 12);
  for (let k = 0; k < n; k++) {
    const a = rand() * TAU, rr = R * (0.42 + rand() * 0.52);
    const size = R * (rand() < 0.75 ? 0.006 + rand() * 0.012 : 0.02 + rand() * 0.02);
    const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
    const gr = ctx.createRadialGradient(x, y, 0, x, y, size);
    gr.addColorStop(0, `rgba(${r},${g},${b},0.97)`);
    gr.addColorStop(0.8, `rgba(${r},${g},${b},0.9)`);
    gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.ellipse(x, y, size, size * (0.85 + rand() * 0.15), a, 0, TAU);
    ctx.fill();
  }
}

// 中心标贴：纸张颗粒、边缘细线、中心孔外压出的一圈，最后打孔
function drawLabelBlock(ctx, R, Rl, label, photo) {
  drawLabel(ctx, Rl, label, photo);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, Rl, 0, TAU);
  ctx.clip();
  filmGrain(ctx, -Rl, -Rl, 2 * Rl, 2 * Rl, 0.28);
  ctx.restore();
  ctx.lineWidth = Math.max(0.6, R * 0.0025);
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.arc(0, 0, Rl, 0, TAU);
  ctx.stroke();
  const rs = R * GEO.hole * 2.8;
  ctx.lineWidth = Math.max(0.5, R * 0.0022);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.arc(0, 0, rs, Math.PI * 0.85, Math.PI * 1.85);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.arc(0, 0, rs, Math.PI * 1.85, Math.PI * 2.85);
  ctx.stroke();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(0, 0, R * GEO.hole, 0, TAU);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

// B 面：同一张唱片的背面，颜色花纹是镜像的；没有音轨，刻着哑光图案
function buildSideB(disc, label, S, photo) {
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const R = S / 2;
  const inner = makeCanvas(S, S);
  const ix = inner.getContext('2d');
  ix.putImageData(renderField(disc, S), 0, 0);
  ix.save();
  ix.translate(R, R);
  ix.beginPath();
  ix.arc(0, 0, R * 0.998, 0, TAU);
  ix.clip();
  if (disc.add.flowers) drawFlowers(ix, R, withAdd(disc, 'flowers'), mulberry32(disc.seed + 11));
  if (disc.add.splatter) drawSplatter(ix, R, withAdd(disc, 'splatter'), mulberry32(disc.seed + 21), disc.field === 'radialmist');
  if (disc.add.streaks) drawStreaks(ix, R, withAdd(disc, 'streaks'), mulberry32(disc.seed + 31));
  if (disc.add.speckle) drawSpeckle(ix, R, withAdd(disc, 'speckle'), mulberry32(disc.seed + 41));
  ix.restore();
  ctx.save();
  ctx.translate(R, R);
  ctx.scale(-1, 1);
  ctx.drawImage(inner, -R, -R, 2 * R, 2 * R);
  ctx.restore();
  const em = etchMask(disc, label, S);
  // 蚀刻的地方是磨砂的，比周围略发白
  ctx.save();
  ctx.globalAlpha = disc.material === 'black' ? 0.09 : 0.07;
  ctx.drawImage(em, 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(R, R);
  drawRim(ctx, R, disc);
  drawLabelBlock(ctx, R, R * GEO.label, { ...label, side: 'B' }, photo);
  ctx.restore();
  // 反光：光滑的地方像镜子（窄而亮），磨砂的图案是柔和的漫反射
  const M = Math.min(S, 1024);
  const sheen = makeCanvas(M, M), mirror = makeCanvas(M, M);
  for (const [cv, a] of [[sheen, 0.1], [mirror, 0.95]]) {
    const x = cv.getContext('2d');
    x.translate(M / 2, M / 2);
    x.beginPath();
    x.arc(0, 0, (M / 2) * 0.99, 0, TAU);
    x.arc(0, 0, (M / 2) * GEO.label, 0, TAU, true);
    x.fillStyle = `rgba(255,255,255,${a})`;
    x.fill('evenodd');
    x.setTransform(1, 0, 0, 1, 0, 0);
    if (cv === sheen) x.globalAlpha = 0.4;
    else x.globalCompositeOperation = 'destination-out';
    x.drawImage(em, 0, 0, M, M);
  }
  c.sheenMask = sheen;
  c.mirrorMask = mirror;
  return c;
}

export function makeFlakes(disc, n = 3200) {
  const rand = mulberry32(disc.seed * 31 + 7);
  const cols = ['#ffffff', '#ffffff', disc.colors.a1, '#fff3c4', disc.colors.a2];
  const arr = [];
  for (let i = 0; i < n; i++) {
    arr.push({
      r: Math.sqrt(lerp(0.36 * 0.36, 0.975 * 0.975, rand())),
      th: rand() * TAU, ph: rand() * TAU, k: 1.5 + rand() * 3, s: 0.5 + rand() * 1.1,
      c: cols[Math.floor(rand() * cols.length)],
    });
  }
  return arr;
}

let glintSprite = null;
function glint() {
  if (glintSprite) return glintSprite;
  const c = makeCanvas(64, 64);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  glintSprite = c;
  return c;
}

function drawFlakes(ctx, R, flakes, rot, light) {
  // 细碎亮片：平时只是淡淡的小点，角度对上光的那几片才闪一下，越靠近反光带越容易闪
  const base = Math.max(0.6, R * 0.0026);
  const sp = glint();
  for (const f of flakes) {
    const a = f.th + rot;
    const x = Math.cos(a) * f.r * R, y = Math.sin(a) * f.r * R;
    const s = base * f.s;
    let dd = (((a - light) % Math.PI) + Math.PI) % Math.PI;
    dd = Math.min(dd, Math.PI - dd);
    const near = 0.3 + 0.7 * Math.exp(-dd * dd * 6);
    let b = Math.cos(f.ph + a * f.k - light * 2.3);
    b = b > 0 ? Math.pow(b, 26) * near : 0;
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = f.c;
    ctx.fillRect(x - s / 2, y - s / 2, s, s);
    if (b > 0.04) {
      const g = s * (1.6 + 2.6 * b);
      ctx.globalAlpha = Math.min(1, b * 1.1);
      ctx.drawImage(sp, x - g, y - g, 2 * g, 2 * g);
    }
  }
  ctx.globalAlpha = 1;
}

// 镭射：真唱片上的彩虹是纹路把光拆开形成的（衍射），只出现在对着光的两个扇形里：
// 紧挨着反光线是紫、蓝，往两边依次是绿、黄、红，光一动彩虹跟着转
function spectrum(ctx, start, strength, light, half = 0.115) {
  const g = ctx.createConicGradient(start, 0, 0);
  const stops = [];
  const N = 7;
  for (const [center, dir] of [[0, 1], [0.5, -1], [0.5, 1], [1, -1]]) {
    for (let k = 0; k <= N; k++) {
      const d = 0.01 + (half - 0.01) * (k / N);
      const a = Math.pow(Math.sin(Math.PI * (k / N)), 0.8) * strength;
      stops.push([center + dir * d, 275 - 275 * (k / N), a]);
    }
  }
  stops.sort((p, q) => p[0] - q[0]);
  for (const [t, h, a] of stops) g.addColorStop(Math.min(1, Math.max(0, t)), `hsla(${h.toFixed(0)},100%,${light}%,${a.toFixed(3)})`);
  return g;
}

function drawHolo(ctx, R, light, rotation, disc) {
  if (!ctx.createConicGradient) return;
  const lightBase = disc.material !== 'black' && luminance(disc.colors.base) > 0.55;
  const box = () => ctx.fillRect(-R, -R, 2 * R, 2 * R);
  ctx.save();
  // 整张唱片一层很淡的幻彩底（像镭射膜不对着光时的样子）
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = spectrum(ctx, light + Math.PI / 2 + rotation * 0.1, 1, 62, 0.24);
  box();
  if (lightBase) {
    // 浅色底上加亮看不出来，先用彩虹去染色，再提亮一点
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 1;
    ctx.fillStyle = spectrum(ctx, light, 0.5, 68);
    box();
    ctx.fillStyle = spectrum(ctx, light, 0.22, 68, 0.2);
    box();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = spectrum(ctx, light, 0.3, 62);
    box();
  } else {
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 1;
    ctx.fillStyle = spectrum(ctx, light, 0.75, 58);
    box();
    // 第二级衍射：更宽、更淡的一圈彩虹
    ctx.fillStyle = spectrum(ctx, light, 0.25, 58, 0.2);
    box();
  }
  ctx.restore();
}

// ---- 反光：对着光的方向出现一对扇形亮带（领结形），只亮在有纹路的地方 ----
function sheenConic(ctx, start, w, narrow) {
  const W = (a) => `rgba(255,255,255,${Math.min(1, a * w).toFixed(3)})`;
  const g = ctx.createConicGradient(start, 0, 0);
  if (narrow) {
    g.addColorStop(0, W(1)); g.addColorStop(0.012, W(0.3)); g.addColorStop(0.03, W(0));
    g.addColorStop(0.47, W(0)); g.addColorStop(0.488, W(0.3)); g.addColorStop(0.5, W(1));
    g.addColorStop(0.512, W(0.3)); g.addColorStop(0.53, W(0));
    g.addColorStop(0.97, W(0)); g.addColorStop(0.988, W(0.3)); g.addColorStop(1, W(1));
  } else {
    g.addColorStop(0, W(1)); g.addColorStop(0.025, W(0.5)); g.addColorStop(0.075, W(0));
    g.addColorStop(0.425, W(0)); g.addColorStop(0.475, W(0.42)); g.addColorStop(0.5, W(0.85));
    g.addColorStop(0.525, W(0.42)); g.addColorStop(0.575, W(0));
    g.addColorStop(0.925, W(0)); g.addColorStop(0.975, W(0.5)); g.addColorStop(1, W(1));
  }
  return g;
}

let sb1 = null, sb2 = null, mb = null;
function sizedBuf(c, S) {
  if (!c) return makeCanvas(S, S);
  if (c.width !== S) { c.width = S; c.height = S; }
  return c;
}

function drawSheen(ctx, R, light, disc, layer) {
  const w = { black: 0.6, clear: 0.62, translucent: 0.52, milky: 0.44, solid: 0.44 }[disc.material] ?? 0.46;
  if (!ctx.createConicGradient || !layer.sheenMask) {
    const g = ctx.createLinearGradient(-R, -R, R, R);
    g.addColorStop(0.3, 'rgba(255,255,255,0)'); g.addColorStop(0.45, `rgba(255,255,255,${0.3 * w})`); g.addColorStop(0.6, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-R, -R, 2 * R, 2 * R);
    return;
  }
  const S = Math.max(64, Math.min(2048, Math.ceil(2 * R)));
  sb1 = sizedBuf(sb1, S);
  sb2 = sizedBuf(sb2, S);
  const a = sb1.getContext('2d'), b = sb2.getContext('2d');
  for (const x of [a, b]) {
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
    x.clearRect(0, 0, S, S);
    x.translate(S / 2, S / 2);
  }
  a.fillStyle = sheenConic(a, light, w, false);
  a.fillRect(-S / 2, -S / 2, S, S);
  const g2 = a.createConicGradient(light + 0.35, 0, 0);
  const W2 = (v) => `rgba(255,255,255,${(v * w).toFixed(3)})`;
  g2.addColorStop(0, W2(0.18)); g2.addColorStop(0.14, W2(0)); g2.addColorStop(0.36, W2(0));
  g2.addColorStop(0.5, W2(0.12)); g2.addColorStop(0.64, W2(0)); g2.addColorStop(0.86, W2(0)); g2.addColorStop(1, W2(0.18));
  a.fillStyle = g2;
  a.fillRect(-S / 2, -S / 2, S, S);
  a.globalCompositeOperation = 'destination-in';
  a.drawImage(layer.sheenMask, -S / 2, -S / 2, S, S);
  // 光滑的间隔圈和内圈像镜子，反光更窄更亮
  b.fillStyle = sheenConic(b, light, Math.min(1, w * 1.5), true);
  b.fillRect(-S / 2, -S / 2, S, S);
  b.globalCompositeOperation = 'destination-in';
  b.drawImage(layer.mirrorMask, -S / 2, -S / 2, S, S);
  a.globalCompositeOperation = 'source-over';
  a.drawImage(sb2, -S / 2, -S / 2, S, S);
  ctx.drawImage(sb1, -R, -R, 2 * R, 2 * R);
  // 整体一层很淡的柔光，像摄影棚的大灯箱打在塑料上
  const lx = Math.cos(light), ly = Math.sin(light);
  const g = ctx.createLinearGradient(lx * R, ly * R, -lx * R, -ly * R);
  g.addColorStop(0, `rgba(255,255,255,${(0.12 * w).toFixed(3)})`);
  g.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.addColorStop(1, `rgba(0,0,0,${(0.08 * w).toFixed(3)})`);
  ctx.fillStyle = g;
  ctx.fillRect(-R, -R, 2 * R, 2 * R);
}

// 唱片边缘的厚度：朝光的一侧亮，背光一侧暗；透明唱片的边会透光
function drawEdge(ctx, R, light, disc) {
  const lx = Math.cos(light), ly = Math.sin(light);
  const g = ctx.createLinearGradient(-lx * R, -ly * R, lx * R, ly * R);
  g.addColorStop(0, 'rgba(0,0,0,0.3)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(255,255,255,0.65)');
  ctx.lineWidth = Math.max(1, R * 0.0045);
  ctx.strokeStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.994, 0, TAU);
  ctx.stroke();
  if (isClearish(disc.material)) {
    const [r, gg, b] = baseRGB(disc).map((v) => Math.round(v + (255 - v) * 0.25));
    ctx.lineWidth = R * 0.016;
    ctx.strokeStyle = `rgba(${r},${gg},${b},0.4)`;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.986, 0, TAU);
    ctx.stroke();
  }
}

// 把唱片画到画布上：本体随转动旋转，反光、闪粉、镭射跟着光线走
export function drawDisc(ctx, cx, cy, R, layer, disc, flakes, { rotation = 0, light = -0.8, dark = false, spin = 0, sheen = 1 } = {}) {
  ctx.save();
  ctx.translate(cx, cy);
  if (dark && disc.finish === 'glow') {
    drawGlowDark(ctx, R, layer, disc, rotation);
    ctx.restore();
    return;
  }
  // 透光：半透明的塑料会把光散开，颜色不会被背景吃掉
  const glow = { translucent: 0.3, clear: 0.14 }[disc.material] || 0;
  if (glow) {
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.995, 0, TAU);
    ctx.arc(0, 0, R * GEO.hole, 0, TAU, true);
    ctx.fillStyle = `rgba(255,255,255,${glow})`;
    ctx.fill();
  }
  // spin：这一帧快门开着的时候唱片转过的角度，分几次叠起来画，外圈就有真实的运动模糊
  // 每次用 1/n 的透明度「相加」叠到一张临时画布上，正好是平均值，透明唱片也不会越叠越实
  const n = spin > 0 ? clamp(Math.ceil((spin * R) / 3), 1, 12) : 1;
  if (n === 1) {
    ctx.save();
    ctx.rotate(rotation);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(layer, -R, -R, 2 * R, 2 * R);
    ctx.restore();
  } else {
    const S = Math.ceil(2 * R);
    mb = sizedBuf(mb, S);
    const m = mb.getContext('2d');
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.globalCompositeOperation = 'source-over';
    m.globalAlpha = 1;
    m.clearRect(0, 0, S, S);
    m.translate(S / 2, S / 2);
    m.globalCompositeOperation = 'lighter';
    m.globalAlpha = 1 / n;
    m.imageSmoothingEnabled = true;
    m.imageSmoothingQuality = 'high';
    for (let i = 0; i < n; i++) {
      m.save();
      m.rotate(rotation + (i / (n - 1) - 0.5) * spin);
      m.drawImage(layer, -S / 2, -S / 2, S, S);
      m.restore();
    }
    ctx.drawImage(mb, -R, -R, 2 * R, 2 * R);
  }
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.998, 0, TAU);
  ctx.arc(0, 0, R * GEO.hole, 0, TAU, true);
  ctx.clip();
  if (disc.add.liquid) drawLiquid(ctx, R, disc, light);
  if (disc.finish === 'pearl' || disc.finish === 'metal') drawLuster(ctx, R, rotation, light, disc);
  if (disc.finish === 'glow') drawGlowDay(ctx, R, disc);
  if ((disc.finish === 'glitter' && flakes) || disc.finish === 'holo') {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.996, 0, TAU);
    ctx.arc(0, 0, R * GEO.label * 1.01, 0, TAU, true);
    ctx.clip();
    if (disc.finish === 'glitter') drawFlakes(ctx, R, flakes, rotation, light);
    else drawHolo(ctx, R, light, rotation, disc);
    ctx.restore();
  }
  // sheen：画出来的反光留多少（做视频时照片里已经有真实反光，画的就要淡一些，不然两套反光打架）
  ctx.globalAlpha = sheen;
  drawSheen(ctx, R, light, disc, layer);
  drawEdge(ctx, R, light, disc);
  ctx.globalAlpha = 1;
  ctx.restore();
}

export function drawDiscShadow(ctx, cx, cy, R, disc) {
  const see = (MATERIALS[disc.material] || MATERIALS.solid).see;
  ctx.save();
  ctx.shadowColor = `rgba(0,0,0,${(0.32 * see).toFixed(3)})`;
  ctx.shadowBlur = R * 0.09;
  ctx.shadowOffsetX = 10000;
  ctx.shadowOffsetY = R * 0.035;
  ctx.beginPath();
  ctx.arc(cx - 10000, cy, R * 0.99, 0, TAU);
  if (disc.add.liquid) {
    ctx.arc(cx - 10000, cy, R * LIQUID.chamber * 0.97, 0, TAU, true);
    ctx.moveTo(cx - 10000 + R * LIQUID.label, cy);
    ctx.arc(cx - 10000, cy, R * LIQUID.label, 0, TAU);
  }
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.restore();
  if (disc.add.liquid) {
    const [r, g, b] = hexToRgb(disc.colors.a1);
    ctx.save();
    ctx.fillStyle = `rgba(${Math.round(r * 0.6)},${Math.round(g * 0.6)},${Math.round(b * 0.6)},0.12)`;
    ctx.filter = `blur(${(R * 0.02).toFixed(1)}px)`;
    ctx.beginPath();
    ctx.arc(cx, cy + R * 0.035, R * LIQUID.chamber * 0.95, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}
