// 示例照片：打开网页时先有东西可看
import { makeCanvas, mulberry32, TAU } from './util.js';

function palm(ctx, x, y, S, rand) {
  ctx.fillStyle = '#1b1022';
  ctx.strokeStyle = '#1b1022';
  const topX = x + S * 0.1, topY = y - S * 0.6;
  ctx.beginPath();
  ctx.moveTo(x - S * 0.022, y);
  ctx.quadraticCurveTo(x + S * 0.02, y - S * 0.35, topX - S * 0.008, topY);
  ctx.lineTo(topX + S * 0.008, topY);
  ctx.quadraticCurveTo(x + S * 0.05, y - S * 0.35, x + S * 0.022, y);
  ctx.closePath();
  ctx.fill();
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI / 2 + (i / 8 - 0.5) * 3.4 + (rand() - 0.5) * 0.2;
    const L = S * (0.16 + rand() * 0.08);
    const ex = topX + Math.cos(a) * L, ey = topY + Math.sin(a) * L * 0.7 + L * 0.25;
    const cx = topX + Math.cos(a) * L * 0.5, cy = topY + Math.sin(a) * L * 0.5 - L * 0.15;
    ctx.lineWidth = S * 0.006;
    ctx.beginPath();
    ctx.moveTo(topX, topY);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
    for (let k = 1; k < 14; k++) {
      const t = k / 14;
      const px = (1 - t) * (1 - t) * topX + 2 * (1 - t) * t * cx + t * t * ex;
      const py = (1 - t) * (1 - t) * topY + 2 * (1 - t) * t * cy + t * t * ey;
      const len = S * 0.045 * Math.sin(t * Math.PI) + S * 0.006;
      for (const sd of [-1, 1]) {
        ctx.lineWidth = S * 0.004;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a + sd * 1.9) * len, py + Math.sin(a + sd * 1.9) * len + len * 0.5);
        ctx.stroke();
      }
    }
  }
}

export function makeDemoPhoto(S = 1200) {
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const rand = mulberry32(5);
  const hz = S * 0.62;
  const g = ctx.createLinearGradient(0, 0, 0, hz);
  g.addColorStop(0, '#24306e');
  g.addColorStop(0.45, '#c2589a');
  g.addColorStop(0.8, '#ff8a5c');
  g.addColorStop(1, '#ffc27a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, hz);
  const sx = S * 0.62, sy = S * 0.5;
  const rg = ctx.createRadialGradient(sx, sy, 0, sx, sy, S * 0.38);
  rg.addColorStop(0, 'rgba(255,240,200,0.9)');
  rg.addColorStop(0.25, 'rgba(255,190,120,0.45)');
  rg.addColorStop(1, 'rgba(255,150,120,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, S, hz);
  ctx.fillStyle = '#fff1d6';
  ctx.beginPath();
  ctx.arc(sx, sy, S * 0.09, 0, TAU);
  ctx.fill();
  const sg = ctx.createLinearGradient(0, hz, 0, S);
  sg.addColorStop(0, '#e2766f');
  sg.addColorStop(0.3, '#7a3f78');
  sg.addColorStop(1, '#1d1d44');
  ctx.fillStyle = sg;
  ctx.fillRect(0, hz, S, S - hz);
  for (let i = 0; i < 70; i++) {
    const y = hz + Math.pow(rand(), 1.5) * S * 0.36;
    const w = S * (0.03 + rand() * 0.12) * (1 - (y - hz) / (S * 0.5));
    ctx.fillStyle = `rgba(255,${(200 + rand() * 40) | 0},170,${(0.25 + rand() * 0.4).toFixed(2)})`;
    ctx.fillRect(sx - w / 2 + (rand() - 0.5) * S * 0.08, y, w, S * 0.004 + rand() * S * 0.004);
  }
  palm(ctx, S * 0.2, S * 1.02, S, rand);
  palm(ctx, S * 0.9, S * 1.05, S * 0.8, rand);
  const id = ctx.getImageData(0, 0, S, S);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * 18;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}
