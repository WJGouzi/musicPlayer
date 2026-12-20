// Visual timeline from splash_animation.html. The beat is computed from elapsed time alone.
const BPM = 120,
  BEAT = 60 / BPM,
  T_BEAT0 = 0.6,
  T_GATHER = 2.4,
  T_LOGO = 3.0;
// Preserve the choreography on its original time axis, including the logo and fade.
const SCENE_OUT = 4.2, SCENE_END = 4.6;
export const T_END = 3, T_OUT = SCENE_OUT * T_END / SCENE_END;
// Heavy WebView startup work can delay a frame long enough to skip the entire logo.
export function advancePulseTime(seconds: number, deltaMs: number) {
  return seconds + Math.max(0, Math.min(200, deltaMs)) / 1000;
}

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const backOut = (p: number) => {
  const c1 = 1.9,
    c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
};
function kickAt(t: number) {
  if (t < T_BEAT0 || t > SCENE_OUT + 0.3) return 0;
  const ph = ((t - T_BEAT0) / BEAT) % 1;
  return Math.exp(-ph * 7);
}

const rand = (() => {
  let s = 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
})();
const particles = Array.from({ length: 46 }, () => ({
  x: rand(),
  y: rand(),
  r: 0.8 + rand() * 2.2,
  s: 0.01 + rand() * 0.03,
  a: 0.25 + rand() * 0.6,
  d: 0.4 + rand() * 1,
  diamond: rand() < 0.15,
}));
const ribbons = [
  { k: 1.15, ph: 0.0, sp: 2.2, w: 9, a: 1.0, amp: 1.0 },
  { k: 1.35, ph: 1.1, sp: -1.7, w: 5, a: 0.9, amp: 0.78 },
  { k: 1.6, ph: 2.3, sp: 2.8, w: 3, a: 0.7, amp: 0.6 },
  { k: 0.9, ph: 3.6, sp: -1.2, w: 1.4, a: 0.35, amp: 1.25 },
  { k: 2.1, ph: 4.4, sp: 1.5, w: 1, a: 0.25, amp: 0.9 },
];
const CREAM = '252,235,217';

const backToFront = [...ribbons].reverse();

export function createPulseScene(ctx: CanvasRenderingContext2D) {
  const canvas = ctx.canvas;
  let W = 0,
    H = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    // ResizeObserver also fires once after observe(). Resizing again would clear frame zero.
    if (canvas.width === Math.round(W * dpr) && canvas.height === Math.round(H * dpr)) return;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function drawBg(t: number, k: number) {
    ctx.fillStyle = '#1a0b08';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = easeOut(seg(t, 0, 0.5));
    const g = ctx.createLinearGradient(0, 0, W * 0.35, H);
    g.addColorStop(0, '#E8692E');
    g.addColorStop(0.55, '#C2401F');
    g.addColorStop(1, '#9E231C');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const cy = H * 0.46;
    const rg = ctx.createRadialGradient(W / 2, cy, 0, W / 2, cy, W * (0.75 + 0.1 * k));
    rg.addColorStop(0, `rgba(255,175,115,${0.12 + 0.22 * k})`);
    rg.addColorStop(1, 'rgba(255,175,115,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
    // faint decorative arcs (from reference)
    ctx.strokeStyle = `rgba(${CREAM},0.08)`;
    ctx.lineWidth = 1;
    [
      [0.38, 0.4, 0.28],
      [0.66, 0.44, 0.22],
      [0.5, 0.5, 0.4],
    ].forEach(([x, y, r]) => {
      ctx.beginPath();
      ctx.arc(W * x, H * y, W * r * (1 + 0.02 * k), 0, Math.PI * 2);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  }

  function drawParticles(t: number, k: number) {
    const vis = seg(t, 0.15, 0.9);
    const cx = W / 2,
      cy = H * 0.46;
    particles.forEach((p) => {
      let x = p.x * W,
        y = ((((p.y - t * p.s) % 1) + 1) % 1) * H;
      const dx = x - cx,
        dy = y - cy,
        len = Math.hypot(dx, dy) || 1;
      x += (dx / len) * k * 10 * p.d;
      y += (dy / len) * k * 10 * p.d;
      ctx.fillStyle = `rgba(246,170,122,${p.a * vis * (0.7 + 0.3 * k)})`;
      if (p.diamond) {
        const r = p.r * 1.8;
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r, y);
        ctx.lineTo(x, y + r);
        ctx.lineTo(x - r, y);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(x, y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  function drawRings(t: number) {
    const cx = W / 2,
      cy = H * 0.46,
      s = Math.min(W, H * 0.88) / 390;
    for (let n = 0; ; n++) {
      const bt = T_BEAT0 + n * BEAT;
      if (bt > t || bt > SCENE_OUT) break;
      const age = t - bt;
      if (age > 1.6) continue;
      const p = age / 1.6;
      ctx.strokeStyle = `rgba(${CREAM},${(1 - p) * (1 - p) * 0.4})`;
      ctx.lineWidth = 1.5 * s * (1 - p) + 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, (40 + easeOut(p) * 230) * s, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawWaves(t: number, k: number) {
    const gather = easeInOut(seg(t, T_GATHER, T_LOGO));
    if (gather >= 1) return;
    const s = Math.min(W, H * 0.88) / 390,
      cy = H * 0.46,
      cx = W / 2;
    const draw = easeOut(seg(t, 0.15, 0.85));
    const intro = easeOut(seg(t, 0.35, T_BEAT0 + 0.25));
    const base = H * 0.085 * (0.18 + 0.82 * intro);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    backToFront.forEach((r) => {
      ctx.beginPath();
      const N = 140;
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        if (u > draw) break;
        const env = 0.15 + 0.85 * Math.exp(-Math.pow((u - 0.5) / 0.2, 2));
        const amp = base * (0.35 + 0.65 * k * intro + 0.12) * r.amp * env * (1 - gather);
        const y =
          cy +
          amp *
            (Math.sin(u * Math.PI * 2 * r.k * 2 + r.ph + t * r.sp) +
              0.3 * Math.sin(u * Math.PI * 2 * r.k * 4.2 + t * r.sp * 1.3));
        let x = u * W * 1.1 - W * 0.05;
        x = cx + (x - cx) * (1 - gather * 0.92);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      const main = r === ribbons[0];
      ctx.shadowColor = 'rgba(255,215,180,0.55)';
      ctx.shadowBlur = main ? 14 * s * (0.6 + k) : 0;
      ctx.strokeStyle = `rgba(${CREAM},${r.a * (1 - gather * gather)})`;
      ctx.lineWidth = r.w * s * (1 + 0.3 * k * intro) * (1 - gather * 0.5);
      ctx.stroke();
    });
    ctx.shadowBlur = 0;
  }

  function roundRect(x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawLogo(t: number, k: number) {
    const p = seg(t, 2.65, 3.2);
    if (p <= 0) return;
    const s = Math.min(W, H * 0.88) / 390,
      cx = W / 2,
      cy = H * 0.46;
    const sc = backOut(p) * (1 + 0.05 * k);
    const R = 52 * s * sc;
    // glow
    const g = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 2.4);
    g.addColorStop(0, `rgba(255,220,190,${0.35 + 0.3 * k})`);
    g.addColorStop(1, 'rgba(255,220,190,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FCEBD9';
    ctx.shadowColor = 'rgba(80,10,0,0.35)';
    ctx.shadowBlur = 20 * s;
    ctx.shadowOffsetY = 6 * s;
    roundRect(cx - R, cy - R, R * 2, R * 2, R * 0.62);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    // equalizer bars
    const pat = [0.5, 0.8, 1, 0.72, 0.45],
      bw = 7 * s * sc,
      gap = 5.5 * s * sc;
    const total = pat.length * bw + (pat.length - 1) * gap;
    const barsIn = easeOut(seg(t, 2.85, 3.25));
    pat.forEach((v, i) => {
      const h = (14 + 40 * v * (0.45 + 0.55 * k) + 5 * Math.sin(t * 9 + i * 1.7)) * s * sc * barsIn;
      const x = cx - total / 2 + i * (bw + gap);
      const bg = ctx.createLinearGradient(0, cy - h / 2, 0, cy + h / 2);
      bg.addColorStop(0, '#E8692E');
      bg.addColorStop(1, '#B8331D');
      ctx.fillStyle = bg;
      roundRect(x, cy - h / 2, bw, Math.max(h, bw * 0.01), bw / 2);
      ctx.fill();
    });
  }

  function spacedText(str: string, x: number, y: number, spacing: number) {
    const ws = [...str].map((c) => ctx.measureText(c).width);
    const total = ws.reduce((a, b) => a + b, 0) + spacing * (ws.length - 1);
    let cx = x - total / 2;
    [...str].forEach((c, i) => {
      ctx.fillText(c, cx + ws[i] / 2, y);
      cx += ws[i] + spacing;
    });
  }

  function drawText(t: number) {
    const s = Math.min(W, H * 0.88) / 390,
      p = easeOut(seg(t, 3.0, 3.6));
    if (p <= 0) return;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `rgba(${CREAM},${p})`;
    ctx.font = `700 ${36 * s}px "PingFang SC","Noto Sans SC",system-ui,sans-serif`;
    spacedText('听屿', W / 2, H * 0.46 + 105 * s + (1 - p) * 14 * s, (6 + 12 * (1 - p)) * s);
    const p2 = easeOut(seg(t, 3.2, 3.8));
    ctx.fillStyle = `rgba(${CREAM},${0.75 * p2})`;
    ctx.font = `600 ${12 * s}px system-ui,sans-serif`;
    spacedText('TINGYU MUSIC', W / 2, H * 0.46 + 138 * s + (1 - p2) * 10 * s, (5 + 6 * (1 - p2)) * s);
    const p3 = easeOut(seg(t, 3.4, 4.0));
    ctx.fillStyle = `rgba(${CREAM},${0.7 * p3})`;
    ctx.font = `400 ${14 * s}px "PingFang SC","Noto Sans SC",system-ui,sans-serif`;
    spacedText('每一刻，都有节拍', W / 2, H * 0.9, 3 * s);
  }

  function render(seconds: number) {
    const t = seconds * SCENE_END / T_END;
    const k = kickAt(t);
    ctx.save();
    const zp = easeInOut(seg(t, SCENE_OUT, SCENE_END));
    if (zp > 0) {
      ctx.translate(W / 2, H * 0.46);
      ctx.scale(1 + 0.08 * zp, 1 + 0.08 * zp);
      ctx.translate(-W / 2, -H * 0.46);
    }
    drawBg(t, k);
    drawParticles(t, k);
    drawRings(t);
    drawWaves(t, k);
    drawLogo(t, k);
    drawText(t);
    ctx.restore();
    // Fade into the live home screen instead of drawing the demo's placeholder page.
    canvas.style.opacity = String(1 - zp);
  }

  return { resize, render };
}
