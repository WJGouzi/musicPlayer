import type { MusicMotion } from '../musicMotion';
import { dot, glow, line, ramp, ring, seeds, stars, TAU, type Brush } from './paint';

// Cache the grooves and the cropped cover at their display resolution.
// Rotating a small texture avoids clipping the original artwork on every tick.
const discs = new WeakMap<Brush, { bitmap: HTMLCanvasElement; image?: HTMLImageElement }>();
function record(c: Brush, m: MusicMotion, source?: HTMLImageElement) {
  const image = source?.complete && source.naturalWidth && source.naturalHeight ? source : undefined;
  let disc = discs.get(c);
  if (!disc || disc.image !== image) {
    const bitmap = document.createElement('canvas');
    bitmap.width = bitmap.height = 384;
    const b = bitmap.getContext('2d');
    if (!b) return;
    b.translate(192, 192);
    b.scale(384 / 172, 384 / 172);
    paintDisc(b, image);
    disc = { bitmap, image };
    discs.set(c, disc);
  }
  const r = (78 + m.bass * 6 + m.kick * 8) * 86 / 84;
  c.save();
  c.rotate(m.phase * .19);
  c.drawImage(disc.bitmap, -r, -r, r * 2, r * 2);
  c.restore();
}

function paintDisc(c: Brush, image?: HTMLImageElement) {
  const sheen = ramp(c.createLinearGradient(-62, -60, 65, 68),
    '#07091a', '#3f4051', '#070713', '#161522', '#040511', '#353444', '#13131d');
  dot(c, 0, 0, 84, sheen);
  for (let i = 60; i <= 83; i += 2) ring(c, 0, 0, i, '#c1e0ff2b', .7);
  ring(c, 0, 0, 84, '#ffffffe0', 1.3);
  ring(c, 0, 0, 58, '#00000088', 3);
  c.beginPath();
  c.arc(0, 0, 56, 0, TAU);
  c.clip();
  if (image) {
    const scale = 112 / Math.min(image.naturalWidth, image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    c.drawImage(image, -w / 2, -h / 2, w, h);
  } else {
    dot(c, 0, 0, 56, ramp(c.createLinearGradient(-40, -34, 32, 48), '#467fff', '#fe7896', '#ffaa76'));
    dot(c, -8, -16, 23, '#ffefcc');
    for (let k = 0; k < 4; k++) {
      c.beginPath();
      for (let x = -56; x <= 56; x++) c.lineTo(x, 1 + 10 * k + 7 * Math.sin(x / 15 + k) + 3 * Math.sin(x / 7));
      c.lineTo(56, 60);
      c.lineTo(-56, 60);
      c.fillStyle = ['#794788', '#422859', '#322748', '#1a1634'][k];
      c.fill();
    }
  }
}

export function drawRecord(c: Brush, style: string, m: MusicMotion, cover?: HTMLImageElement) {
  const { phase: p, bass, mid, treble, spark, kick, levels } = m;
  const gold = style === 'ember';
  glow(c, 0, 0, 187, gold ? '#240a01' : '#0a052c');
  glow(c, 0, 0, 128 + 41 * bass, gold ? '#ff7a10' : style === 'petal' ? '#fa4597' : '#555fff');
  if (gold) {
    const ink = ramp(c.createLinearGradient(-112, -80, 105, 95), '#ff8e23', '#fff9da', '#ffc453', '#fffbd1');
    c.rotate(p * .16);
    for (let k = 0; k < 8; k++) {
      c.beginPath();
      for (let i = 0; i <= 128; i++) {
        const a = i * TAU / 128;
        const r = 95 + 3.6 * k + 7 * kick + (4 + 11 * mid) * Math.sin(a * 4 + k * .43 + p)
          + 4 * Math.sin(a * 7 - p * 2 + k * .5);
        c.lineTo(r * Math.cos(a), r * Math.sin(a));
      }
      c.globalAlpha = .35 + .61 * levels[k + 3];
      line(c, ink, k === 4 ? 2.3 : 1);
    }
    c.fillStyle = ink;
    for (let i = 0; i < 300; i++) {
      const a = i * 2.4 + p * seeds[i] * .3;
      const r = 89 + seeds[i + 300] * (41 + 17 * treble + 23 * kick);
      c.globalAlpha = .48 + .45 * Math.sin(i + p * 5);
      const w = .65 + seeds[i + 600] * (1.9 + spark);
      c.fillRect(r * Math.cos(a), r * Math.sin(a), w, w);
    }
    c.globalAlpha = 1;
    c.rotate(-p * .16);
  } else if (style === 'prism') {
    const gradient = ramp(c.createLinearGradient(-110, -92, 100, 128), '#2dffe2', '#61ccff', '#cb76ff', '#ff5186', '#ffaf61');
    for (let i = 0; i < 112; i++) {
      const a = TAU * i / 112;
      const index = Math.abs(i - 56) * 15 / 56;
      const k = Math.min(14, Math.floor(index));
      const sample = levels[k] + (levels[k + 1] - levels[k]) * (index - k);
      const length = 97 + 10 * kick + sample * (46 + 13 * Math.cos(12 * a + p));
      const x = Math.sin(a), y = Math.cos(a);
      c.beginPath();
      c.moveTo(88 * x, 88 * y);
      c.lineTo(length * x, length * y);
      line(c, gradient, 3.3);
      dot(c, x * (length + 6), y * (length + 6), 1 + spark, '#fff');
    }
  } else if (style === 'orbit') {
    stars(c, 150, p, treble);
    const band = ramp(c.createLinearGradient(-145, -30, 145, 30), '#85e9ff', '#656ff8', '#fdd7ff', '#ff9562');
    c.rotate(-.38 + .09 * mid);
    for (let i = 0; i < 9; i++) {
      const a = i * .73 + p * .65;
      const r = 118 + i * 5 + kick * 9;
      c.beginPath();
      c.ellipse(0, 0, r, r * .32, 0, 0, TAU);
      line(c, band, i === 4 ? 2.4 : .65);
      dot(c, r * Math.cos(a), r * .32 * Math.sin(a), 1.5 + 3 * levels[i], '#e2f4ff');
    }
    c.rotate(.38 - .09 * mid);
    record(c, m, cover);
    c.rotate(-.38 + .09 * mid);
    for (let i = 0; i < 9; i++) {
      const r = 118 + i * 5 + kick * 9;
      c.globalAlpha = i % 3 === 0 ? .85 : .36;
      c.beginPath();
      c.ellipse(0, 0, r, r * .32, 0, 0, Math.PI);
      line(c, band, i === 4 ? 3 : .85);
    }
    c.globalAlpha = 1;
    const a = p * .75;
    const x = Math.cos(a) * 149, y = Math.sin(a) * 48;
    if (y > 0 || Math.abs(x) > 84) {
      glow(c, x, y, 28, '#8ffaff');
      dot(c, x, y, 6 + spark * 3, '#fff');
    }
    return;
  } else {
    c.rotate(p * .16);
    const petals = ramp(c.createLinearGradient(0, -157, 0, -66), '#ffd1d0', '#fe5da4', '#8828c933');
    for (let i = 0; i < 32; i++) {
      c.rotate(TAU / 32);
      const h = 106 + 39 * levels[i % 16] + 15 * kick + (i % 2) * 7;
      const sway = 13 * Math.sin(i * .79 + p * 2);
      c.beginPath();
      c.moveTo(0, -68);
      c.bezierCurveTo(-27, -97, -20 + sway, -h + 14, sway, -h);
      c.bezierCurveTo(18 + sway, -h + 22, 21, -88, 0, -68);
      c.fillStyle = petals;
      c.globalAlpha = .38 + (i % 2) * .32;
      c.fill();
      line(c, '#ffceec', 1.2);
      dot(c, sway, -h - 4, 1.8 + spark, '#fff5cc');
    }
    c.globalAlpha = 1;
    c.rotate(-p * .16);
  }
  record(c, m, cover);
}
