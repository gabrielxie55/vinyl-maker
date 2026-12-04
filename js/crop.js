// 上传照片后的裁剪：封面是正方形，拖动调整位置，双指、滚轮或滑块缩放
import { clamp, makeCanvas } from './util.js';

const $ = (s) => document.querySelector(s);

// img：原图（canvas）；prev：上次的裁剪位置 { z, cx, cy }，重新裁剪时用
// 返回 Promise：确定 → { canvas, crop }，取消 → null
export function openCropper(img, prev) {
  const modal = $('#cropModal'), view = $('#cropView'), cv = $('#cropCanvas'), zoomEl = $('#cropZoom');
  const W = img.width, H = img.height, short = Math.min(W, H);
  const st = prev ? { ...prev } : { z: 1, cx: W / 2, cy: H / 2 };
  let V = 0;

  const side = () => short / st.z;
  const fix = () => {
    st.z = clamp(st.z, 1, 4);
    const h = side() / 2;
    st.cx = clamp(st.cx, h, W - h);
    st.cy = clamp(st.cy, h, H - h);
  };

  function draw() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    V = view.clientWidth;
    const px = Math.round(V * dpr);
    if (cv.width !== px) { cv.width = px; cv.height = px; }
    const x = cv.getContext('2d');
    const s = side();
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = '#111';
    x.fillRect(0, 0, px, px);
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, st.cx - s / 2, st.cy - s / 2, s, s, 0, 0, px, px);
    // 三分线，方便摆位置
    x.strokeStyle = 'rgba(255,255,255,0.35)';
    x.lineWidth = Math.max(1, dpr);
    x.beginPath();
    for (const t of [1 / 3, 2 / 3]) {
      x.moveTo(px * t, 0); x.lineTo(px * t, px);
      x.moveTo(0, px * t); x.lineTo(px, px * t);
    }
    x.stroke();
    zoomEl.value = st.z;
    // 封面按 1500 像素导出，裁出来的部分太小就会糊
    $('#cropWarn').hidden = side() >= 900;
  }

  // 以画面上某一点为中心缩放
  function zoomAt(nz, fx = 0.5, fy = 0.5) {
    const s0 = side();
    const ix = st.cx - s0 / 2 + fx * s0, iy = st.cy - s0 / 2 + fy * s0;
    st.z = clamp(nz, 1, 4);
    const s1 = side();
    st.cx = ix - fx * s1 + s1 / 2;
    st.cy = iy - fy * s1 + s1 / 2;
    fix();
    draw();
  }

  const pts = new Map();
  let pinch = null;
  const rel = (e) => { const r = view.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  function down(e) {
    view.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: st.z };
    }
  }
  function move(e) {
    if (!pts.has(e.pointerId)) return;
    const last = pts.get(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size >= 2 && pinch) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const r = view.getBoundingClientRect();
      zoomAt(pinch.z * (d / pinch.d), ((a[0] + b[0]) / 2 - r.left) / r.width, ((a[1] + b[1]) / 2 - r.top) / r.height);
      return;
    }
    const k = side() / V;
    st.cx -= (e.clientX - last[0]) * k;
    st.cy -= (e.clientY - last[1]) * k;
    fix();
    draw();
  }
  function up(e) {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
  }
  function wheel(e) {
    e.preventDefault();
    const [fx, fy] = rel(e);
    zoomAt(st.z * Math.exp(-e.deltaY * 0.0015), fx, fy);
  }
  const onZoom = () => zoomAt(+zoomEl.value);
  const onResize = () => draw();

  return new Promise((resolve) => {
    function close(result) {
      modal.hidden = true;
      view.removeEventListener('pointerdown', down);
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', up);
      view.removeEventListener('pointercancel', up);
      view.removeEventListener('wheel', wheel);
      zoomEl.removeEventListener('input', onZoom);
      window.removeEventListener('resize', onResize);
      $('#cropOk').onclick = null;
      $('#cropCancel').onclick = null;
      $('#cropReset').onclick = null;
      resolve(result);
    }
    view.addEventListener('pointerdown', down);
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
    view.addEventListener('wheel', wheel, { passive: false });
    zoomEl.addEventListener('input', onZoom);
    window.addEventListener('resize', onResize);
    $('#cropReset').onclick = () => { st.z = 1; st.cx = W / 2; st.cy = H / 2; fix(); draw(); };
    $('#cropCancel').onclick = () => close(null);
    $('#cropOk').onclick = () => {
      const s = side();
      const S = Math.round(Math.min(2000, s));
      const out = makeCanvas(S, S);
      const x = out.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, st.cx - s / 2, st.cy - s / 2, s, s, 0, 0, S, S);
      close({ canvas: out, crop: { ...st } });
    };
    modal.hidden = false;
    fix();
    requestAnimationFrame(draw);
  });
}
