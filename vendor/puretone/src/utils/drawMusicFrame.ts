import type { WaveStyle } from '@/constants/musicVisuals';
import type { MusicMotion } from './musicMotion';
import { drawRecord } from './visuals/records';
import { drawScene } from './visuals/scenes';
import { drawLight } from './visuals/light';

const tau = Math.PI * 2;

// Coordinates are in a 360-unit square, independent of screen density.
export function drawMusicFrame(ctx: CanvasRenderingContext2D, style: WaveStyle,
  signal: MusicMotion, cover?: HTMLImageElement) {
  ctx.clearRect(0, 0, 360, 360);
  ctx.save();
  ctx.translate(180, 180);
  ctx.lineCap = 'round';
  ctx.save();
  switch (style) {
    case 'ember': case 'prism': case 'orbit': case 'petal':
      drawRecord(ctx, style, signal, cover);
      break;
    case 'aurora': case 'skyline': case 'sunset': case 'jelly':
      drawScene(ctx, style, signal);
      break;
    case 'galaxy': case 'helix': case 'terrain': case 'silk':
      drawLight(ctx, style, signal);
      break;
    default:
      ctx.restore();
      drawClassic(ctx, style, signal);
      ctx.restore();
      return;
  }
  // Fade into the blurred album background, independent of the song's palette.
  ctx.restore();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  const edge = ctx.createRadialGradient(0, 0, 135, 0, 0, 179);
  edge.addColorStop(0, '#fff');
  edge.addColorStop(1, '#ffffff00');
  ctx.fillStyle = edge;
  ctx.fillRect(-180, -180, 360, 360);
  ctx.restore();
}

function drawClassic(ctx: CanvasRenderingContext2D, style: WaveStyle, {levels, phase, peak, kick, bass, treble}: MusicMotion) {
  const ink = ctx.createLinearGradient(-120, -90, 115, 110);
  ink.addColorStop(0, '#8ef4ff');
  ink.addColorStop(.42, '#f1fcff');
  ink.addColorStop(.7, '#fff4df');
  ink.addColorStop(1, '#ffb496');
  const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, 170);
  aura.addColorStop(0, '#ffffff85');
  aura.addColorStop(.35, '#9ee6ff3b');
  aura.addColorStop(1, '#aaeeff00');
  ctx.fillStyle = aura;
  ctx.fillRect(-180, -180, 360, 360);
  ctx.fillStyle = ctx.strokeStyle = ink;
  if (style === 'moon') {
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      ctx.globalAlpha = .42 - i * .12;
      ctx.beginPath();
      ctx.arc(0, 0, 88 + i * 29, 0, tau);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 66, -1.6, .03, true);
    ctx.bezierCurveTo(14, 16, -17, -22, -2, -66);
    ctx.fill();
    for (const [x, y, r] of [[43, -49, 22], [-110, 44, 10], [75, 88, 6], [15, -83, 5]]) {
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      for (let i = 0; i < 4; i++) {
        ctx.quadraticCurveTo(x, y, x + r * Math.cos(i * tau / 4), y + r * Math.sin(i * tau / 4));
      }
      ctx.fill();
    }
  } else if (style === 'ripple') {
    // Each crest travels outwards. Interpolate the envelope around the
    // circumference so individual beats can deform and illuminate the rings.
    for (let i = 0; i < 7; i++) {
      const age = (i + phase * 1.45) % 7 / 7;
      const radius = 14 + age * 141 + (1 - age) * (kick * 24 + bass * 8);
      const strength = levels[(i * 2 + 1) % 16];
      ctx.globalAlpha = (1 - age) * (.46 + strength * .52);
      ctx.lineWidth = 1.1 + strength * 2;
      ctx.beginPath();
      for (let j = 0; j <= 128; j++) {
        const a = j * tau / 128;
        const n = j / 8;
        const k = Math.floor(n);
        const amplitude = levels[k % 16] + (levels[(k + 1) % 16] - levels[k % 16]) * (n - k);
        const r = radius + Math.sin(age * Math.PI) * (3 + 12 * amplitude) *
          (Math.sin(3 * a - phase * 2 + age * 4) + .48 * Math.sin(6 * a + phase * 3 - age * 5));
        ctx.lineTo(r * Math.cos(a), r * Math.sin(a));
      }
      ctx.closePath();
      ctx.stroke();
      ctx.globalAlpha *= .22;
      ctx.lineWidth += 5;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 6 + bass * 9 + kick * 12, 0, tau);
    ctx.fill();
  } else if (style === 'tide') {
    for (let layer = 0; layer < 9; layer++) {
      ctx.beginPath();
      for (let i = 0; i <= 112; i++) {
        const t = i / 112;
        const k = Math.min(14, Math.floor(t * 15));
        const sample = levels[k] + (levels[k + 1] - levels[k]) * (t * 15 - k);
        const amp = Math.sin(Math.PI * t) * (15 + 77 * sample);
        const y = amp * (Math.sin(t * 11 - phase * 2.1 + layer * .41)
          + .45 * Math.sin(t * 17 + phase * 3 + layer * .17));
        ctx.lineTo((t - .5) * 332, y);
      }
      ctx.lineWidth = layer === 4 ? 3.2 : 1.4;
      ctx.globalAlpha = layer === 4 ? 1 : .28 + .27 * peak;
      ctx.stroke();
      ctx.globalAlpha = .045;
      ctx.fill();
    }
  } else {
    for (let i = 0; i < 41; i++) {
      const t = i / 40;
      const sample = levels[Math.round(Math.abs(i - 20) * 15 / 20)];
      const amp = (8 + 109 * sample) * Math.sin(Math.PI * t);
      const h = 1 + amp * (.68 + .32 * Math.sin(t * 16 - phase * 5));
      const x = (i - 20) * 8;
      ctx.globalAlpha = .6 + .4 * sample;
      ctx.lineWidth = 4.8;
      ctx.beginPath();
      ctx.moveTo(x, -h);
      ctx.lineTo(x, h);
      ctx.stroke();
      ctx.globalAlpha = .62;
      ctx.beginPath();
      ctx.arc(x, -h - 10, 1.1 + 2 * treble, 0, tau);
      ctx.fill();
    }
  }
}
