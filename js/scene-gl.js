// 场景合成（WebGL2）：真实照片里的唱机 + 你的唱片 + 封面
// 1. 唱片按透视贴到照片里那张唱片上：照片里的唱片外圈是椭圆，中心轴不在椭圆正中（近大远小），
//    用「椭圆 + 中心轴」两个条件算出准确的透视变换，转起来近处的花纹走得快、远处走得慢
// 2. 照片原来唱片上的真实反光（灯的倒影）原样叠回来，所以你的唱片反光跟房间里的灯是对得上的
// 3. 唱片和封面按场景的灯光上色、变暗，唱片边缘有厚度
// 4. 唱臂、挡在前面的花和杂物，按标好的区域用原照片重新盖回最上面
// 5. 最后统一加一层光晕、暗角、颗粒，让照片和贴上去的东西像同一台相机拍的
import { makeCanvas } from './util.js';

const VS = `#version 300 es
in vec2 aPos;
uniform vec2 uOut;
out vec2 vOut;
void main() {
  vOut = vec2((aPos.x * 0.5 + 0.5) * uOut.x, (0.5 - aPos.y * 0.5) * uOut.y);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const COMMON = `#version 300 es
precision highp float;
in vec2 vOut;
out vec4 o;
uniform sampler2D uPhoto;
uniform vec2 uPhotoSize;
uniform vec3 uCrop; // 输出像素 → 照片像素：p = vOut / s + (ox, oy)
uniform vec3 uTint;
uniform float uAmb, uKey;
uniform vec3 uLamp; // 灯的位置和照亮的范围（照片像素）
uniform float uLightmap, uLmBase, uLmLod; // 光照图：照片里白色唱盘、墙面本身的明暗就是光，阳光树影也会落到你的唱片上
vec2 toPhoto(vec2 q) { return q / uCrop.x + uCrop.yz; }
vec3 lit(vec3 c, vec2 p) {
  vec2 d = p - uLamp.xy;
  float f = exp(-dot(d, d) / (uLamp.z * uLamp.z));
  vec3 a = c * uTint * (uAmb + uKey * f);
  if (uLightmap <= 0.0) return a;
  vec3 L = textureLod(uPhoto, p / uPhotoSize, uLmLod).rgb / uLmBase;
  return mix(a, c * L, uLightmap);
}
`;

const FS_BG = `${COMMON}
void main() {
  vec2 p = toPhoto(vOut);
  o = vec4(texture(uPhoto, p / uPhotoSize).rgb, 1.0);
}`;

const FS_DISC = `${COMMON}
uniform sampler2D uDisc;
uniform float uFill;   // 平面唱片图里，唱片半径占图片半边的比例
uniform mat3 uHinv;    // 照片像素 → 唱片平面（半径 1 = 唱片外圈）
uniform float uScale;  // 稍微放大一点，盖住照片里原来唱片的边
uniform vec3 uUnder;   // 唱片透明的地方露出的唱盘颜色
uniform float uThick;  // 唱片厚度（照片像素）
uniform float uReflect, uHiThr, uHiLod;
uniform sampler2D uMask;
uniform float uGlow;   // 照片里的光带叠到唱片上的强度
uniform vec3 uWB;      // 照片里白色参照物（标贴纸、白色机身、箱盖）的颜色，白色的唱片在这个房间里就该是这个颜色
uniform float uIllum, uLmean, uIllumLod; // 照片里原来那张唱片的明暗（灯照到哪亮、哪暗）搬到你的唱片上
uniform vec2 uIllumRange;
uniform float uSpec, uBlack; // 原来是黑胶的场景：黑胶上看到的全是反光，整片搬过来
uniform float uSoft, uNoise; // 跟照片一样的虚和噪点
uniform float uR0;     // 照片原唱片的标贴外沿（半径），从这往外才搬明暗和反光
uniform float uDSign;
uniform float uSpinA, uWarp; // 唱片转到的角度、翘曲让反光晃动的幅度（照片像素）
uniform float uPGlow;  // 发光唱盘：唱盘里装了灯，从下面把唱片照亮
uniform vec3 uPGlowCol;
uniform vec3 uLift;     // 照片的黑位：最暗的地方是什么颜色（胶片、调色后黑色会发灰发色）
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 plane(vec2 p) { vec3 h = uHinv * vec3(p, 1.0); return h.xy / h.z / uScale; }
void main() {
  vec2 p = toPhoto(vOut);
  if ((uHinv * vec3(p, 1.0)).z * uDSign <= 1e-6) discard;
  vec2 q = plane(p);
  float r = length(q);
  float aa = clamp(fwidth(r), 1e-4, 0.02);
  float inside = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
  // 唱片侧面：往上挪一个厚度再看是不是在唱片里；挪过了透视的地平线就不算（不然会横着画出一条黑线）
  vec2 p2 = p - vec2(0.0, uThick);
  float r2 = length(plane(p2));
  float okSide = (uHinv * vec3(p2, 1.0)).z * uDSign > 1e-6 ? 1.0 : 0.0;
  float wall = (1.0 - smoothstep(1.0 - aa, 1.0 + aa, r2)) * (1.0 - inside) * okSide;
  float a = max(inside, wall);
  if (a < 0.002) {
    // 发光唱盘：唱片边上一圈光溢出来，照到唱机上
    if (uPGlow > 0.0 && r > 1.0 && r < 1.4) {
      float f = exp(-(r - 1.0) / 0.07) * uPGlow;
      o = vec4(uPGlowCol * f * 0.55, 0.0);
      return;
    }
    discard;
  }
  vec4 d = texture(uDisc, 0.5 + 0.5 * q * uFill, uSoft);
  vec3 col = d.rgb + uUnder * (1.0 - d.a);
  // 真的唱片：白胶也只反射八成左右的光，颜料在塑料里会灰一点
  float dl = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(dl), col, 0.9);
  col = 0.035 + col * 0.8;
  // 中心轴：一小截金属
  float sp = 1.0 - smoothstep(0.013, 0.017, r);
  vec3 metal = vec3(0.62, 0.62, 0.64) * (0.55 + 0.7 * clamp(0.5 - q.x * 30.0 - q.y * 20.0, 0.0, 1.0));
  col = mix(col, metal, sp);
  vec2 puv = p / uPhotoSize;
  if (uWB.r + uWB.g + uWB.b > 0.0) {
    vec2 dd = p - uLamp.xy;
    col *= uWB * (uAmb + uKey * exp(-dot(dd, dd) / (uLamp.z * uLamp.z)));
  } else col = lit(col, p);
  float band = smoothstep(uR0, uR0 + 0.05, r) * (1.0 - smoothstep(0.95, 0.995, r));
  if (uIllum > 0.0) {
    float li = dot(textureLod(uPhoto, puv, uIllumLod).rgb, vec3(0.299, 0.587, 0.114)) / uLmean;
    col *= mix(1.0, clamp(li, uIllumRange.x, uIllumRange.y), uIllum * smoothstep(uR0, uR0 + 0.08, r));
  }
  // 照片里原来唱片上的真实反光：细的（纹路、灯的小倒影）
  float th = atan(q.y, q.x);
  vec2 wuv = puv + vec2(0.0, uWarp * r * (sin(2.0 * (th - uSpinA)) * 0.7 + sin(3.0 * (th - uSpinA) + 1.3) * 0.3)) / uPhotoSize;
  vec3 ph = texture(uPhoto, wuv).rgb;
  vec3 hi = max(ph - textureLod(uPhoto, wuv, uHiLod).rgb - uHiThr, 0.0);
  col += hi * uReflect * band;
  // 大片的反光（原来是黑胶时）
  if (uSpec > 0.0) {
    vec3 sp2 = clamp((ph - uBlack) / (1.0 - uBlack), 0.0, 1.0) * uSpec * band;
    col = 1.0 - (1.0 - col) * (1.0 - sp2);
  }
  float g = texture(uMask, puv).g * uGlow;
  col = 1.0 - (1.0 - col) * (1.0 - ph * g);
  // 发光唱盘：透光的地方被下面的灯照亮，颜料被照得透出自己的颜色；标贴是纸，不透光
  if (uPGlow > 0.0) {
    float tr;
    tr = (1.0 - d.a) * smoothstep(0.33, 0.345, r);
    vec3 pig = d.rgb / max(d.a, 0.02);
    col += uPGlowCol * uPGlow * tr * 1.25 + pig * uPGlow * (0.25 + tr) * 0.55 * smoothstep(0.33, 0.345, r);
  }
  // 唱片侧面：很暗，带一点灯光颜色
  vec3 side = uUnder * 0.6 + (uWB.r + uWB.g + uWB.b > 0.0 ? uWB : uTint) * 0.05 * (uAmb + uKey);
  col = mix(col, side, wall / max(a, 1e-3));
  col = uLift + col * (1.0 - uLift);
  col += (hash(vOut) - 0.5) * uNoise;
  o = vec4(col * a, a);
}`;

const FS_COVER = `${COMMON}
uniform sampler2D uCover;
uniform mat3 uCHinv;   // 照片像素 → 封面 (0~1)
uniform vec3 uShadow;  // 影子往哪边偏 (u, v) 和软硬
uniform float uShadowA, uCoverAmb, uCoverBlur; // uCoverBlur：封面离焦的程度（背景虚的照片里封面也要虚一点）
uniform float uEdge;   // 封面边缘的虚（离焦时边也是软的）
uniform float uWrap, uHaze; // 逆光：后面的亮光往封面边缘渗，整体蒙一层很淡的雾
uniform vec3 uLiftC;
uniform float uSat, uAO, uRim, uShadowY; // uShadowY：封面这一高度以下后面才有东西接住影子（再往上是空的）
uniform vec3 uWB;
uniform float uPaper, uNoise;
uniform float uCSign;  // 封面所在平面朝向相机那一侧的符号
uniform sampler2D uMask;
uniform float uGlassT; // 隔着茶色盖子看，透过来的光剩多少
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float boxDist(vec2 uv) { vec2 d = max(-uv, uv - 1.0); return length(max(d, 0.0)); }
void main() {
  vec2 p = toPhoto(vOut);
  vec3 h = uCHinv * vec3(p, 1.0);
  if (h.z * uCSign <= 1e-6) discard;
  vec2 uv = h.xy / h.z;
  vec2 aa = clamp(fwidth(uv), vec2(1e-5), vec2(0.02)) + uEdge;
  vec2 e = smoothstep(-aa, aa, uv) * (1.0 - smoothstep(1.0 - aa, 1.0 + aa, uv));
  float a = e.x * e.y;
  // 影子只在一侧，贴着封面边缘，越远越淡
  float sh = uShadowA > 0.0 ? uShadowA * (1.0 - smoothstep(0.0, max(uShadow.z, 1e-4), boxDist(uv - uShadow.xy))) * (1.0 - a) * smoothstep(uShadowY, uShadowY + 0.03, uv.y) : 0.0;
  if (a + sh < 0.002) discard;
  vec4 c = texture(uCover, clamp(uv, 0.0, 1.0), uCoverBlur);
  vec3 col = c.rgb / max(c.a, 1e-3);
  // 印在纸板上：没有屏幕那么艳，墨压不到纯黑，纸也不是纯白
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(l), col, uSat);
  col = 0.025 + col * 0.95;
  col *= vec3(1.0, 0.985, 0.955);
  // 纸板纤维的细纹
  col *= 1.0 + (hash(floor(uv * 1400.0)) - 0.5) * uPaper;
  // 边缘：用久了磨出一点浅色，角上暗一点
  float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  col = mix(col, vec3(0.82, 0.79, 0.73), (1.0 - smoothstep(0.0, 0.005, edge)) * 0.45);
  col *= 0.9 + 0.1 * smoothstep(0.0, 0.03, edge);
  vec2 dd = p - uLamp.xy;
  float f = exp(-dot(dd, dd) / (uLamp.z * uLamp.z));
  vec3 L = (uWB.r + uWB.g + uWB.b > 0.0 ? uWB : uTint) * (uCoverAmb + uKey * f);
  if (uLightmap > 0.0) L = mix(L, textureLod(uPhoto, p / uPhotoSize, uLmLod).rgb / uLmBase, uLightmap);
  col *= L;
  // 靠近底边：插在箱盖里、被唱机挡住的地方光少
  col *= 1.0 - uAO * (1.0 - smoothstep(0.0, 0.12, 1.0 - uv.y));
  col = uLiftC + col * (1.0 - uLiftC);
  // 在透明盖子后面：变暗，盖子表面的反光照样叠上来
  vec2 puv = p / uPhotoSize;
  float gm = texture(uMask, puv).b;
  if (gm > 0.0) {
    vec3 ph = texture(uPhoto, puv).rgb;
    vec3 hi = max(ph - textureLod(uPhoto, puv, 4.0).rgb, 0.0);
    col = mix(col, col * uGlassT + hi * 1.2 + ph * 0.12, gm);
  }
  if (uWrap > 0.0 || uHaze > 0.0) {
    vec3 bgl = textureLod(uPhoto, puv, 5.0).rgb;
    float ew = (1.0 - smoothstep(0.0, 0.06, edge)) * uWrap;
    col = mix(col, max(col, bgl), ew);
    col = mix(col, textureLod(uPhoto, puv, 6.5).rgb, uHaze);
  }
  // 逆光：封面顶边被后面的亮光勾出一条很细的亮边
  if (uRim > 0.0) {
    float rimE = (1.0 - smoothstep(0.0, 0.006, uv.y)) + 0.5 * (1.0 - smoothstep(0.0, 0.004, min(uv.x, 1.0 - uv.x))) * (1.0 - smoothstep(0.2, 0.6, uv.y));
    col = mix(col, textureLod(uPhoto, puv, 3.0).rgb, clamp(rimE, 0.0, 1.0) * uRim);
  }
  col += (hash(vOut) - 0.5) * uNoise;
  o = vec4(col * a, a + sh);
}`;

const FS_FRONT = `${COMMON}
uniform sampler2D uMask;
void main() {
  vec2 uv = toPhoto(vOut) / uPhotoSize;
  float m = texture(uMask, uv).r;
  if (m < 0.002) discard;
  o = vec4(texture(uPhoto, uv).rgb * m, m);
}`;

// 道具层：在 2D 画布里画好的道具（花、蜡烛、迪斯科球……）叠到场景上，再一起进后期调色
const FS_OVER = `#version 300 es
precision highp float;
in vec2 vOut;
out vec4 o;
uniform sampler2D uOver;
uniform vec2 uOut;
void main() { o = texture(uOver, vOut / uOut); }`;

const FS_POST = `#version 300 es
precision highp float;
in vec2 vOut;
out vec4 o;
uniform sampler2D uScene;
uniform vec2 uOut;
uniform float uTime, uGrain, uVig, uBloom, uWarm, uLift, uFlicker;
// 氛围调色：整个画面按专辑的主题色和情绪来调（不只是唱片变色）
uniform vec3 uTheme;               // 主题色
uniform float uThemeHue;           // 主题色的色相（0~1）
uniform float uWash, uIsolate;     // 整体染上主题色；主题色以外的颜色褪掉多少
uniform vec3 uShTint, uHiTint;     // 暗部、亮部各偏什么色
uniform float uSplit;
uniform float uExposure, uContrast, uCrush, uSat;
uniform vec4 uGlow;                // 一束彩色的光：位置 (x, y)、范围、强度
uniform vec3 uGlowCol;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hueOf(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return abs(q.z + (q.w - q.y) / (6.0 * d + 1e-6));
}
void main() {
  vec2 uv = vec2(vOut.x, uOut.y - vOut.y) / uOut;
  vec3 c = texture(uScene, uv).rgb;
  // 光晕：亮的地方往外散一点，像镜头里的灯
  vec3 b = textureLod(uScene, uv, 3.5).rgb * 0.45 + textureLod(uScene, uv, 5.0).rgb * 0.55;
  c += uBloom * max(b - 0.72, 0.0) * 1.8 * mix(vec3(1.0), uGlowCol * 1.4, step(0.001, uGlow.w) * 0.5);
  c *= uExposure;
  // 彩色的光：照到的东西被染色变亮，空气里有一点点光雾
  if (uGlow.w > 0.0) {
    vec2 dg = (uv - uGlow.xy) * vec2(uOut.x / uOut.y, 1.0);
    float f = exp(-dot(dg, dg) / (uGlow.z * uGlow.z)) * uGlow.w;
    c += c * uGlowCol * f * 1.6 + uGlowCol * f * 0.12;
  }
  float l0 = dot(c, vec3(0.299, 0.587, 0.114));
  // 只留主题色：别的颜色褪成灰
  if (uIsolate > 0.0) {
    float sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
    float dh = abs(fract(hueOf(c) - uThemeHue + 0.5) - 0.5);
    float keep = 1.0 - smoothstep(0.05, 0.13, dh);
    c = mix(vec3(l0), c, mix(1.0 - uIsolate, 1.0, keep * smoothstep(0.03, 0.12, sat)));
  }
  // 染色：整张画面像打了一盏主题色的灯（白墙、窗帘都会带上颜色）
  if (uWash > 0.0) {
    vec3 tn = uTheme / max(dot(uTheme, vec3(0.299, 0.587, 0.114)), 0.05);
    c = mix(c, l0 * mix(vec3(1.0), tn, 0.75), uWash);
  }
  // 分离色调：暗部和亮部偏不同的颜色
  if (uSplit > 0.0) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    vec3 tone = mix(uShTint, uHiTint, smoothstep(0.05, 0.85, l));
    c = mix(c, c * tone, uSplit);
  }
  c = (c - 0.5) * uContrast + 0.5;
  c = max(c - uCrush, 0.0) / (1.0 - uCrush);
  float l1 = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l1), c, uSat);
  c *= 1.0 + uFlicker * (sin(uTime * 2.3) * 0.6 + sin(uTime * 5.1 + 1.7) * 0.4);
  c = mix(c, c * vec3(1.06, 1.0, 0.92), uWarm);
  c = c + uLift * (1.0 - c) * 0.12;
  vec2 v = (uv - 0.5) * vec2(1.0, 0.75);
  c *= 1.0 - uVig * smoothstep(0.15, 0.75, length(v) * 1.35);
  float n = hash(vOut + fract(uTime * 7.13) * 911.0) + hash(vOut * 1.37 + fract(uTime * 3.71) * 577.0) - 1.0;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c += n * uGrain * (0.6 + 0.4 * (1.0 - l));
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

// ---------- 矩阵 ----------
const mul = (A, B) => A.map((row, i) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
function inv3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}
const colMajor = (m) => new Float32Array([m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]]);

// 唱片平面（单位圆，原点 = 中心轴）→ 照片像素
// 先用仿射把单位圆变成照片里的椭圆，再用保持单位圆不变的射影变换（洛伦兹变换）把圆心挪到中心轴的位置
export function discMatrix(d) {
  const t = ((d.rot || 0) * Math.PI) / 180;
  const ct = Math.cos(t), st = Math.sin(t);
  const A = [[d.rx * ct, -d.ry * st, d.cx], [d.rx * st, d.ry * ct, d.cy], [0, 0, 1]];
  const Ai = inv3(A);
  const sx = d.sx ?? d.cx, sy = d.sy ?? d.cy;
  const qx = Ai[0][0] * sx + Ai[0][1] * sy + Ai[0][2], qy = Ai[1][0] * sx + Ai[1][1] * sy + Ai[1][2];
  const v = Math.min(0.9, Math.hypot(qx, qy));
  if (v < 1e-6) return A;
  const ux = qx / Math.hypot(qx, qy), uy = qy / Math.hypot(qx, qy);
  const R = [[ux, -uy, 0], [uy, ux, 0], [0, 0, 1]];
  const Rt = [[ux, uy, 0], [-uy, ux, 0], [0, 0, 1]];
  const g = 1 / Math.sqrt(1 - v * v);
  const B = [[g, 0, g * v], [0, 1, 0], [g * v, 0, g]];
  return mul(mul(mul(A, R), B), Rt);
}

// 单位正方形 → 四个角（左上、右上、右下、左下）
export function quadMatrix(pts) {
  const src = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [X, Y] = pts[i];
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
  }
  const n = 8;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j;
    [M[i], M[p]] = [M[p], M[i]];
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const f = M[j][i] / M[i][i];
      for (let k = i; k <= n; k++) M[j][k] -= f * M[i][k];
    }
  }
  const h = M.map((r, i) => r[n] / r[i]);
  return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
}

// 场景照片里要盖回最上面的区域：多边形画成白色，边缘羽化
function buildMask(scene, w, h, only) {
  const c = makeCanvas(w, h);
  const x = c.getContext('2d');
  x.fillStyle = '#000';
  x.fillRect(0, 0, w, h);
  const k = w / scene.w;
  if (only) scene = { w: scene.w, front: scene[only] || [] };
  // 红色通道：盖回最上面的区域；绿色通道：照片里的光（比如一道光带）叠加到唱片上
  const items = [...(scene.front || []).map((it) => [it, '#f00']), ...(scene.glow || []).map((it) => [it, '#0f0']), ...(scene.glass || []).map((it) => [it, '#00f'])];
  x.globalCompositeOperation = 'lighter';
  for (const [item, color] of items) {
    const pts = Array.isArray(item) ? item : item.p;
    const f = (Array.isArray(item) ? scene.feather ?? 1.2 : item.f ?? scene.feather ?? 1.2) * k;
    x.save();
    x.filter = f > 0.3 ? `blur(${f.toFixed(2)}px)` : 'none';
    x.fillStyle = color;
    x.beginPath();
    pts.forEach(([px, py], i) => (i ? x.lineTo(px * k, py * k) : x.moveTo(px * k, py * k)));
    x.closePath();
    x.fill();
    x.restore();
  }
  return c;
}

// 从照片里量两个数：白色参照物的颜色（决定你的唱片在这个房间里有多亮、偏什么色），
// 原来那张唱片纹路区的平均亮度（把它的明暗按比例搬过来）
function sceneStats(scene, img, pw, ph) {
  const w = 480, h = Math.round((480 * ph) / pw);
  const c = makeCanvas(w, h);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const at = (px, py) => {
    const i = (Math.min(h - 1, Math.max(0, Math.round((py * h) / ph))) * w + Math.min(w - 1, Math.max(0, Math.round((px * w) / pw)))) * 4;
    return [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
  };
  const out = { wb: [0, 0, 0], lmean: 0.3, lift: [0, 0, 0] };
  {
    const lum = [];
    for (let i = 0; i < d.length; i += 4 * 3) lum.push([d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114, i]);
    lum.sort((a, b) => a[0] - b[0]);
    const n = Math.max(1, Math.floor(lum.length * 0.01));
    const acc = [0, 0, 0];
    for (let k = 0; k < n; k++) { const i = lum[k][1]; acc[0] += d[i]; acc[1] += d[i + 1]; acc[2] += d[i + 2]; }
    out.lift = acc.map((v) => Math.min(0.12, v / n / 255));
  }
  const wb = scene.wb;
  if (wb) {
    const [cx, cy, r] = wb.at;
    const acc = [0, 0, 0];
    let n = 0;
    for (let y = -r; y <= r; y += Math.max(1, r / 6)) {
      for (let xx = -r; xx <= r; xx += Math.max(1, r / 6)) {
        if (xx * xx + y * y > r * r) continue;
        const v = at(cx + xx, cy + y);
        acc[0] += v[0]; acc[1] += v[1]; acc[2] += v[2]; n++;
      }
    }
    out.wb = acc.map((v) => Math.min(1.6, v / n / (wb.albedo ?? 0.82)));
  }
  if (scene.disc) {
    const M = discMatrix(scene.disc);
    let sum = 0, n = 0;
    for (let rr = 0.45; rr <= 0.92; rr += 0.0335) {
      for (let t = 0; t < Math.PI * 2; t += 0.08) {
        const u = Math.cos(t) * rr, v = Math.sin(t) * rr;
        const z = M[2][0] * u + M[2][1] * v + M[2][2];
        const px = (M[0][0] * u + M[0][1] * v + M[0][2]) / z, py = (M[1][0] * u + M[1][1] * v + M[1][2]) / z;
        if (px < 0 || py < 0 || px >= pw || py >= ph) continue;
        const [r, g, b] = at(px, py);
        sum += r * 0.299 + g * 0.587 + b * 0.114; n++;
      }
    }
    if (n) out.lmean = Math.max(0.03, sum / n);
  }
  return out;
}

const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

export class SceneRenderer {
  constructor(W, H) {
    this.canvas = makeCanvas(W, H);
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.progs = {};
    for (const [k, fs] of Object.entries({ bg: FS_BG, disc: FS_DISC, cover: FS_COVER, front: FS_FRONT, over: FS_OVER, post: FS_POST })) this.progs[k] = this.program(fs);
    this.tex = {};
    this.scene = null;
    this.resize(W, H);
  }

  program(fs) {
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i).name;
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }

  resize(W, H) {
    const gl = this.gl;
    this.W = W; this.H = H;
    this.canvas.width = W; this.canvas.height = H;
    if (this.fboTex) gl.deleteTexture(this.fboTex);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    this.fboTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  upload(name, source, { mip = true, premult = false } = {}) {
    const gl = this.gl;
    let t = this.tex[name];
    if (!t) {
      t = this.tex[name] = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      if (mip && this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(this.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    }
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premult);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }

  // 换场景：传照片（Image）和标注
  setScene(scene, img) {
    this.scene = scene;
    this.photoW = img.naturalWidth || img.width;
    this.photoH = img.naturalHeight || img.height;
    this.upload('photo', img);
    this.upload('mask', buildMask(scene, Math.round(this.photoW / 2), Math.round(this.photoH / 2)), { mip: false });
    // under：压在封面上、但在唱片下面的东西（唱机底座、唱盘外圈）——画在封面之后、唱片之前
    this.upload('maskU', buildMask(scene, Math.round(this.photoW / 2), Math.round(this.photoH / 2), 'under'), { mip: false });
    const sign = (Mi, x, y) => Math.sign(Mi[2][0] * x + Mi[2][1] * y + Mi[2][2]) || 1;
    if (scene.disc) {
      const Mi = inv3(discMatrix(scene.disc));
      this.Hinv = colMajor(Mi);
      this.dSign = sign(Mi, scene.disc.sx ?? scene.disc.cx, scene.disc.sy ?? scene.disc.cy);
    } else this.Hinv = null;
    if (scene.coverIn && !scene.cover) {
      const { panel, u0, u1, v0, v1 } = scene.coverIn;
      const Hp = quadMatrix(panel);
      const map = (u, v) => { const z = Hp[2][0] * u + Hp[2][1] * v + Hp[2][2]; return [(Hp[0][0] * u + Hp[0][1] * v + Hp[0][2]) / z, (Hp[1][0] * u + Hp[1][1] * v + Hp[1][2]) / z]; };
      scene.cover = [map(u0, v0), map(u1, v0), map(u1, v1), map(u0, v1)].map(([x, y]) => [Math.round(x), Math.round(y)]);
    }
    if (scene.cover) {
      const Ci = inv3(quadMatrix(scene.cover));
      const cx = scene.cover.reduce((a, q) => a + q[0], 0) / 4, cy = scene.cover.reduce((a, q) => a + q[1], 0) / 4;
      this.cSign = sign(Ci, cx, cy);
    }
    this.stats = sceneStats(scene, img, this.photoW, this.photoH);
    this.CHinv = scene.cover ? colMajor(inv3(quadMatrix(scene.cover))) : null;
    this.coverVer = null;
  }

  setCover(canvas, ver) {
    if (ver != null && ver === this.coverVer) return;
    this.coverVer = ver;
    this.upload('cover', canvas, { premult: true });
  }

  // 照片怎么裁成竖屏：先按高度铺满，再按场景的焦点左右挪；zoom > 1 往里推
  crop() {
    const s0 = this.H / this.photoH, sc = this.scene, k = (sc.view?.zoom || 1) * 1.012;
    const s = Math.max(s0, this.W / this.photoW) * k;
    const vw = this.W / s, vh = this.H / s;
    const fx = sc.view?.x ?? 0.5, fy = sc.view?.y ?? 0.5;
    // 镜头很轻地漂（几个像素），放大 1.2% 留出余量，不会露边
    const t = this.time || 0, A = ((sc.post?.drift ?? 2.2) * this.W) / 1080 / s;
    const dx = A * (Math.sin(t * 0.41) * 0.6 + Math.sin(t * 1.07 + 1.3) * 0.4);
    const dy = A * (Math.sin(t * 0.33 + 2.1) * 0.6 + Math.sin(t * 0.89 + 0.4) * 0.4);
    const ox = Math.min(Math.max((this.photoW - vw) * fx + dx, 0), this.photoW - vw);
    const oy = Math.min(Math.max((this.photoH - vh) * fy + dy, 0), this.photoH - vh);
    return [s, ox, oy];
  }

  draw(prog, setup) {
    const gl = this.gl;
    const { p, u } = this.progs[prog];
    gl.useProgram(p);
    const sc = this.scene, L = sc.light || {};
    const set = (n, f, ...v) => { if (u[n]) gl[f](u[n], ...v); };
    set('uOut', 'uniform2f', this.W, this.H);
    set('uPhotoSize', 'uniform2f', this.photoW, this.photoH);
    set('uCrop', 'uniform3f', ...this.crop());
    set('uTint', 'uniform3fv', hexRgb(L.tint || '#ffffff'));
    set('uAmb', 'uniform1f', L.amb ?? 0.8);
    set('uKey', 'uniform1f', L.key ?? 0.3);
    set('uLamp', 'uniform3f', ...(L.lamp || [this.photoW / 2, 0, this.photoW]));
    let unit = 0;
    const bind = (name, tex) => {
      if (!u[name]) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(u[name], unit++);
    };
    bind('uPhoto', this.tex.photo);
    setup(set, bind);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // discCanvas：平面唱片（正方形，唱片半径 = 边长一半 × fill），每一帧画好转动后传进来
  render({ discCanvas, fill = 0.99, cover = true, time = 0, spin = 0, post = {}, pglow = null, overlay = null }) {
    const gl = this.gl, sc = this.scene;
    if (!sc) return this.canvas;
    this.time = time;
    gl.bindVertexArray(null);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.W, this.H);
    gl.disable(gl.BLEND);
    this.draw('bg', () => {});
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const L = sc.light || {};
    if (cover && this.CHinv && this.tex.cover) {
      const C = sc.coverLook || {};
      this.draw('cover', (set, bind) => {
        bind('uCover', this.tex.cover);
        gl.uniformMatrix3fv(this.progs.cover.u.uCHinv, false, this.CHinv);
        set('uShadow', 'uniform3f', ...(C.shadow || [0.03, 0.02, 0.06]));
        set('uShadowA', 'uniform1f', C.shadowA ?? 0.45);
        set('uCoverAmb', 'uniform1f', C.amb ?? L.amb ?? 0.8);
        if (C.key != null) set('uKey', 'uniform1f', C.key);
        set('uCoverBlur', 'uniform1f', C.blur ?? 0);
        set('uEdge', 'uniform1f', C.edge ?? 0);
        set('uWrap', 'uniform1f', C.wrap ?? 0);
        set('uLiftC', 'uniform3fv', this.stats.lift.map((v) => v * (C.lift ?? 1)));
        set('uSat', 'uniform1f', C.sat ?? 0.95);
        set('uAO', 'uniform1f', C.ao ?? 0);
        set('uRim', 'uniform1f', C.rim ?? 0);
        set('uShadowY', 'uniform1f', C.shadowY ?? -1);
        set('uHaze', 'uniform1f', C.haze ?? 0);
        set('uWB', 'uniform3fv', C.tint ? hexRgb(C.tint) : this.stats.wb);
        set('uCSign', 'uniform1f', this.cSign ?? 1);
        bind('uMask', this.tex.mask);
        set('uGlassT', 'uniform1f', C.glassT ?? 0.5);
        set('uPaper', 'uniform1f', C.paper ?? 0.05);
        set('uNoise', 'uniform1f', sc.noise ?? 0.02);
        set('uLightmap', 'uniform1f', C.lightmap ?? 0);
        set('uLmBase', 'uniform1f', C.lmBase ?? 0.6);
        set('uLmLod', 'uniform1f', C.lmLod ?? 3);
      });
    }
    if (cover && this.CHinv && (sc.under || []).length) this.draw('front', (set, bind) => bind('uMask', this.tex.maskU));
    if (discCanvas && this.Hinv) {
      this.upload('disc', discCanvas, { premult: true });
      const D = sc.discLook || {};
      this.draw('disc', (set, bind) => {
        bind('uDisc', this.tex.disc);
        bind('uMask', this.tex.mask);
        set('uGlow', 'uniform1f', D.glow ?? 1);
        set('uLightmap', 'uniform1f', D.lightmap ?? 0);
        set('uLmBase', 'uniform1f', D.lmBase ?? 0.6);
        set('uLmLod', 'uniform1f', D.lmLod ?? 3);
        set('uWB', 'uniform3fv', this.stats.wb);
        set('uIllum', 'uniform1f', D.illum ?? 0);
        set('uLmean', 'uniform1f', this.stats.lmean);
        set('uIllumLod', 'uniform1f', D.illumLod ?? 3);
        set('uIllumRange', 'uniform2f', ...(D.illumRange || [0.35, 1.8]));
        set('uSpec', 'uniform1f', D.spec ?? 0);
        set('uBlack', 'uniform1f', D.black ?? 0.08);
        set('uSoft', 'uniform1f', D.soft ?? 0.3);
        set('uR0', 'uniform1f', D.r0 ?? 0.36);
        set('uDSign', 'uniform1f', this.dSign ?? 1);
        set('uSpinA', 'uniform1f', spin);
        set('uPGlow', 'uniform1f', pglow ? pglow.k : 0);
        set('uPGlowCol', 'uniform3fv', pglow ? pglow.col : [1, 1, 1]);
        set('uLift', 'uniform3fv', this.stats.lift.map((v) => v * (D.lift ?? 1)));
        set('uWarp', 'uniform1f', D.warp ?? 2.5);
        set('uNoise', 'uniform1f', sc.noise ?? 0.02);
        gl.uniformMatrix3fv(this.progs.disc.u.uHinv, false, this.Hinv);
        set('uFill', 'uniform1f', fill);
        set('uScale', 'uniform1f', D.scale ?? 1.012);
        set('uUnder', 'uniform3fv', hexRgb(D.under || '#0a0a0b'));
        set('uThick', 'uniform1f', D.thick ?? 3);
        set('uReflect', 'uniform1f', D.reflect ?? 0.8);
        set('uHiThr', 'uniform1f', D.hiThr ?? 0.04);
        set('uHiLod', 'uniform1f', D.hiLod ?? 4);
      });
    }
    if ((sc.front || []).length) this.draw('front', (set, bind) => bind('uMask', this.tex.mask));
    if (overlay) {
      this.upload('over', overlay, { mip: false, premult: true });
      this.draw('over', (set, bind) => bind('uOver', this.tex.over));
    }
    gl.disable(gl.BLEND);
    // 后期
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const P = { ...(sc.post || {}), ...post };
    const { p, u } = this.progs.post;
    gl.useProgram(p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
    gl.uniform1i(u.uScene, 0);
    gl.uniform2f(u.uOut, this.W, this.H);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uGrain, P.grain ?? 0.035);
    gl.uniform1f(u.uVig, P.vig ?? 0.2);
    gl.uniform1f(u.uBloom, P.bloom ?? 0.35);
    gl.uniform1f(u.uWarm, P.warm ?? 0);
    gl.uniform1f(u.uLift, P.lift ?? 0);
    gl.uniform1f(u.uFlicker, P.flicker ?? 0.006);
    gl.uniform3fv(u.uTheme, P.theme || [1, 1, 1]);
    gl.uniform1f(u.uThemeHue, P.themeHue ?? 0);
    gl.uniform1f(u.uWash, P.wash ?? 0);
    gl.uniform1f(u.uIsolate, P.isolate ?? 0);
    gl.uniform3fv(u.uShTint, P.shTint || [1, 1, 1]);
    gl.uniform3fv(u.uHiTint, P.hiTint || [1, 1, 1]);
    gl.uniform1f(u.uSplit, P.split ?? 0);
    gl.uniform1f(u.uExposure, P.exposure ?? 1);
    gl.uniform1f(u.uContrast, P.contrast ?? 1);
    gl.uniform1f(u.uCrush, P.crush ?? 0);
    gl.uniform1f(u.uSat, P.sat ?? 1);
    gl.uniform4fv(u.uGlow, P.glow || [0.5, 0.5, 0.5, 0]);
    gl.uniform3fv(u.uGlowCol, P.glowCol || [1, 1, 1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.canvas;
  }
}
