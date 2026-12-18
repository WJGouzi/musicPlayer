import type { MusicMotion } from '../musicMotion';
import { dot, glow, line, ramp, seeds, stars, TAU, type Brush } from './paint';

function aurora(c: Brush, m: MusicMotion) {
  const { phase: p, mid, levels, kick } = m;
  for (let j = 0; j < 2; j++) {
    const light = j ? '#39ffbd' : '#ba68ff';
    const ink = ramp(c.createLinearGradient(0, -135, 0, 15), light + '12', light + 'ac', light);
    for (let i = 0; i <= 136; i++) {
      const x = i * 2.5 - 170;
      const h = 41 + 28 * mid + 16 * Math.sin(i * .5 + p) + levels[(i >> 3) % 16] * 36;
      const y = -14 + 20 * Math.sin(x * .026 - p * .64 + j) + 10 * Math.sin(x * .05 + p) - j * 26 - kick * 12;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + 19, y - h);
      c.globalAlpha = .26 + .42 * seeds[i] + m.treble * .15;
      line(c, ink, 3.1);
      c.fillStyle = '#a6ffec';
      c.fillRect(x, y - 2, 2.6, 2);
    }
  }
  c.globalAlpha = 1;
  glow(c, 73, -68, 38 + kick * 22, '#c7fcffb0');
  dot(c, 73, -68, 11, '#e7ffff');
  for (let j = 0; j < 3; j++) {
    c.beginPath();
    c.moveTo(-180, 60);
    for (let i = 0; i <= 120; i++) {
      const x = i * 3 - 180;
      const y = 28 + j * 15 - Math.abs(x) * .27 - 16 * Math.sin(x * .05 + 3 * j)
        - 6 * Math.cos(x * .14 + j) - 6 * seeds[80 + i];
      c.lineTo(x, y);
    }
    c.lineTo(180, 60);
    c.fillStyle = ['#525899', '#242b64', '#080d2d'][j];
    c.fill();
  }
}

function city(c: Brush, m: MusicMotion) {
  const { levels, beats, kick, spark } = m;
  // Re-light a different launch site on each low-frequency attack.
  for (let j = 0; j < 3; j++) {
    const color = ['#ff9dbb', '#ffd577', '#7af4ff'][j];
    const x = (j - 1) * 80, y = [-34, -79, -25][j];
    const hit = beats % 3 === j ? kick : 0;
    const size = 28 + levels[3 + j * 4] * 23 + (j === 1 ? 13 : 0) + (1 - hit) * 9;
    c.globalAlpha = .52 + .48 * hit;
    glow(c, x, y, size * 1.32, color);
    c.globalAlpha = 1;
    const ink = ramp(c.createRadialGradient(x, y, 0, x, y, size), color + '00', color, '#fffff5');
    for (let i = 0; i < 60; i++) {
      const a = i * 2.4;
      const r = size * (.24 + seeds[60 * j + i] * .75);
      const dx = r * Math.cos(a), dy = r * Math.sin(a);
      const fall = 14 * (r / size) ** 2;
      c.globalAlpha = .42 + .48 * seeds[i + 145] + .08 * spark;
      c.beginPath();
      c.moveTo(x + dx * .48, y + dy * .48);
      c.quadraticCurveTo(x + dx * .9, y + dy * .88, x + dx, y + dy + fall);
      line(c, ink, .85 + hit);
      dot(c, x + dx, y + dy + fall, .8 + seeds[i] * (1 + spark), '#fff8da');
    }
  }
  c.globalAlpha = 1;
  for (let i = 0; i < 31; i++) {
    const x = i * 12 - 180;
    const h = 3 + seeds[i + 53] * 6 + levels[i % 16] * 5;
    c.fillStyle = '#0b0a24';
    c.fillRect(x, 60 - h * 5, 13, h * 5);
    c.fillStyle = i % 3 ? '#ffd383' : '#9bbaff';
    for (let k = 1; k < h * 2; k++) {
      if (seeds[82 + i * 30 + k] < .52) c.fillRect(x + 3 + (k % 2) * 5, 60 - 5 * Math.ceil(k / 2), 2.2, 2);
    }
  }
}

function sunset(c: Brush, m: MusicMotion) {
  const { phase: p, levels, kick, bass } = m;
  glow(c, 0, -35, 152, '#ff481f');
  const r = 65 + 10 * bass + 13 * kick;
  c.save();
  c.beginPath();
  c.arc(0, -40, r, 0, TAU);
  c.clip();
  c.fillStyle = ramp(c.createLinearGradient(0, -110, 0, 28), '#fffcb0', '#ff931f', '#ff208b');
  c.fillRect(-90, -132, 180, 74);
  for (let i = 0; i < 11; i++) c.fillRect(-90, -58 + i * 9.5, 180, 9 - .55 * i);
  c.restore();
  for (let side = -1; side <= 1; side += 2) {
    c.save();
    c.scale(side, 1);
    for (let i = 0; i < 14; i++) {
      const x = 16 + 12 * i;
      const y = 42 - (9 + 55 * levels[i + 2] + 2.7 * i) * (.5 + seeds[i + 120]);
      c.fillStyle = '#250e4d';
      c.fillRect(x, y, 11, 44 - y);
      c.fillStyle = '#ff72df';
      c.fillRect(x, y, 11, 2);
      c.fillStyle = '#786afd';
      c.fillRect(x, y + 2, 1.5, 43 - y);
    }
    c.restore();
  }
  c.fillStyle = ramp(c.createLinearGradient(0, 42, 0, 180), '#561368', '#06091f', '#191041');
  c.fillRect(-180, 42, 360, 138);
  for (let i = -11; i <= 11; i++) {
    c.beginPath();
    c.moveTo(i * 4, 42);
    c.lineTo(i * 65, 180);
    line(c, i === 1 || i === -1 ? '#ffcbeb' : '#bf51ff', Math.abs(i) === 1 ? 2.6 : .9);
  }
  for (let i = 0; i < 13; i++) {
    const d = ((i + p * 1.4) % 13 / 13) ** 2;
    c.fillStyle = '#df55ed';
    c.fillRect(-180, 42 + 138 * d, 360, .75 + d * 1.5);
    c.fillStyle = '#fff4e6';
    c.fillRect(-2 * d, 42 + 138 * d, 4 * d, 14 * d);
  }
  glow(c, 0, 42, 54 + 21 * kick, '#ffbb71');
}

function jelly(c: Brush, m: MusicMotion) {
  const { phase: p, levels, kick, mid, treble, spark } = m;
  for (let i = 0; i < 38; i++) {
    const x = seeds[i] * 300 - 150, y = ((seeds[180 + i] * 350 - p * 11) % 350 + 350) % 350 - 175;
    ringBubble(c, x, y, 1 + seeds[i + 70] * (4 + spark * 3));
  }
  c.rotate(.18 * Math.sin(p * .51) - .1);
  c.translate(0, -12 - kick * 20);
  const r = 68 + 17 * mid - 13 * kick;
  const ink = ramp(c.createLinearGradient(0, -20, 0, 157), '#fffaff', '#62deff', '#ff96ffb8', '#774bff00');
  for (let i = 0; i < 32; i++) {
    const x = r * .82 * Math.sin(i * 2.4);
    const length = 86 + 62 * seeds[96 + i] + 22 * levels[i % 16];
    c.beginPath();
    for (let j = 0; j <= 40; j++) {
      const t = j / 40;
      const drift = t * (24 + treble * 14) * Math.sin(t * 8 - p * 1.2 + i * .34)
        + 7 * Math.sin(t * 20 - p * 3 + i);
      c.lineTo(x * (1 - t * .42) + drift, -10 + t * length);
    }
    c.globalAlpha = .34 + .6 * levels[i % 16];
    line(c, ink, i % 5 ? 1.2 : 3.5);
  }
  c.globalAlpha = 1;
  glow(c, 0, -53, 105, '#399cffb0');
  const bell = ramp(c.createRadialGradient(0, -28, 2, 0, -22, r + 7), '#f7c2ff99', '#aa6cffab', '#54dfffbc', '#dcffff');
  for (let j = 0; j < 10; j++) {
    const w = r * Math.cos(j * .14), h = 86 + 18 * kick - mid * 9;
    c.beginPath();
    c.moveTo(-w, -8);
    c.bezierCurveTo(-w * 1.15, -h * 1.34, w * 1.15, -h * 1.34, w, -8);
    for (let i = 32; i >= 0; i--) c.lineTo((i / 16 - 1) * w, -8 + 5 * Math.sin(i + p * 2) + 7 * Math.sin(i / 32 * Math.PI));
    c.closePath();
    if (!j) {
      c.fillStyle = bell;
      c.fill();
    }
    line(c, j ? '#edffff54' : '#d9ffff', j ? .85 : 1.9);
  }
}

function ringBubble(c: Brush, x: number, y: number, radius: number) {
  c.beginPath();
  c.arc(x, y, radius, 0, TAU);
  line(c, '#6bcfff80');
  dot(c, x, y - radius * .6, .74, '#d8ffff');
}

export function drawScene(c: Brush, style: string, m: MusicMotion) {
  const polar = style === 'aurora';
  c.fillStyle = ramp(c.createLinearGradient(0, -175, 0, 168), '#070928', polar ? '#135590' : '#36104e', '#060b29');
  c.fillRect(-180, -180, 360, 360);
  stars(c, 155, m.phase, m.treble);
  if (style === 'sunset') return sunset(c, m);
  if (style === 'jelly') return jelly(c, m);
  if (polar) aurora(c, m);
  else city(c, m);
  c.fillStyle = '#0a1438';
  c.fillRect(-180, 60, 360, 120);
  for (let i = 0; i < 164; i++) {
    const x = (seeds[150 + i] - .5) * 310;
    const y = 60 + seeds[370 + i] * 103;
    const w = (3 + m.levels[i % 16] * 15) * seeds[570 + i];
    c.fillStyle = polar ? (i % 3 ? '#42ffdb' : '#9283ff') : (x < -40 ? '#ff70a1' : x > 40 ? '#70fff9' : '#ffe182');
    c.globalAlpha = .18 + .62 * seeds[i];
    c.fillRect(x + Math.sin(m.phase * 2 + i) * 9, y, w, 1.35);
  }
}
