import type { MusicMotion } from '../musicMotion';
import { dot, glow, line, ramp, seeds, TAU, type Brush } from './paint';

function galaxy(c: Brush, m: MusicMotion) {
  const { phase: p, kick, treble, levels, bass, mid } = m;
  c.rotate(-.48 + mid * .12);
  glow(c, 0, 0, 165, '#3f28a8ca');
  c.scale(1, .56 + .26 * bass);
  const ink = ramp(c.createLinearGradient(-90, -80, 105, 95), '#65a8ff', '#eedaff', '#ff91b8', '#86fff1');
  c.fillStyle = ink;
  for (let i = 0; i < 1024; i++) {
    const d = seeds[i];
    const angle = i % 4 * Math.PI / 2 + d * 4.4 - p * .32 + (seeds[i + 1000] - .5) * (1.04 + mid);
    const radius = 9 + d * (126 + 24 * kick) + 15 * levels[i % 16];
    const x = Math.cos(angle) * radius, y = Math.sin(angle) * radius;
    const scale = .8 + (i % 7) * .24 + treble * .78;
    c.globalAlpha = .38 + .52 * Math.sin(i + p) ** 2;
    c.fillRect(x, y, scale, scale);
  }
  c.globalAlpha = 1;
  glow(c, 0, 0, 66 + 35 * bass, '#ffc78e');
  glow(c, 0, 0, 29 + 9 * kick, '#fffedd');
  dot(c, 0, 0, 5 + 8 * kick, '#fff');
}

function helix(c: Brush, m: MusicMotion) {
  const { phase: p, levels, kick, spark } = m;
  c.rotate(-.52);
  const strands = ['#66fcff', '#ffa4cd'];
  const ink = ramp(c.createLinearGradient(-150, 0, 150, 0), '#fda6eb', '#9987ff', '#5edfff');
  for (let i = 0; i <= 52; i++) {
    const x = (i - 26) * 5.9;
    const angle = i * .232 - p * 1.3;
    const strength = levels[Math.floor(i / 3.32)];
    const y = Math.sin(angle) * (34 + strength * 31 + kick * 13);
    const depth = Math.cos(angle);
    c.globalAlpha = .35 + .54 * strength;
    c.beginPath();
    c.moveTo(x, -y);
    c.lineTo(x, y);
    line(c, ink, 1.7);
    c.globalAlpha = 1;
    for (let j = 0; j < 2; j++) {
      const sign = j * 2 - 1;
      const r = 3 + depth * sign * 2 + strength * 1.3;
      c.globalAlpha = .73 + depth * sign * .27;
      dot(c, x, sign * y, r, strands[j]);
      if (depth * sign > .2) dot(c, x - 1, sign * y - 1, 1 + spark, '#fff');
    }
  }
}

function terrain(c: Brush, m: MusicMotion) {
  const { phase: p, bass, levels, treble, kick } = m;
  const ink = ramp(c.createLinearGradient(0, -112, 0, 120), '#8885ff', '#fa79cb', '#ffe8f0', '#50e8ff', '#1493ff');
  glow(c, -26, -45, 123, '#5d2d94');
  for (let row = 0; row < 27; row++) {
    c.beginPath();
    const t = row / 26;
    for (let i = 0; i <= 58; i++) {
      const x = (i - 29) * (4.6 + 1.7 * t);
      const distance = Math.hypot(x, row * 6 - 80);
      const j = i / 58 * 15;
      const a = Math.min(14, Math.floor(j));
      const value = levels[a] + (levels[a + 1] - levels[a]) * (j - a);
      const y = (row - 11) * 6.5 + (13 + value * 47) * Math.sin(.046 * distance - p * 2)
        + 14 * Math.sin(.049 * x + p * .92) - (bass * 31 + 17 * kick) * (1 - t);
      c.lineTo(x, y);
      if (!(i % 2)) {
        c.fillStyle = ink;
        c.fillRect(x - 1, y - 1, 1.6 + treble, 1.6 + treble);
      }
    }
    c.globalAlpha = .38 + levels[row % 16] * .55;
    line(c, ink, row % 4 === 0 ? 1.6 : .8);
    c.globalAlpha = 1;
  }
}

function silk(c: Brush, m: MusicMotion) {
  const { phase: p, mid, treble, levels, kick } = m;
  const ink = ramp(c.createLinearGradient(-90, -86, 86, 90), '#ffe189', '#fa60b5', '#ae86ff', '#62f6ff');
  for (let s = -1; s <= 1; s += 2) {
    c.save();
    c.scale(s, 1);
    for (let i = 0; i < 24; i++) {
      const u = i / 24;
      const span = 122 + mid * 31 + kick * 9 - u * 52;
      const h = 90 + 29 * levels[i % 16] + 14 * Math.sin(p + u * 4);
      c.beginPath();
      c.moveTo(0, 17);
      c.bezierCurveTo(span * .11, -h * .7, span * 1.3, -h * 1.58, span, -h * .55);
      c.bezierCurveTo(.84 * span, 19 * Math.sin(u * TAU + p), .45 * span, 28 * u, 0, 0);
      c.bezierCurveTo(.64 * span, -21, .97 * span, 42, .61 * span, 97 - u * 44);
      c.bezierCurveTo(.24 * span, 146 - u * 96, .4 * span, 18, 0, -15);
      c.globalAlpha = i % 6 === 0 ? .93 : .24 + .22 * treble;
      line(c, ink, i % 6 === 0 ? 1.6 : .92);
      dot(c, span, -h * .55, 1.2 + m.spark, '#ffeddb');
    }
    c.restore();
  }
  glow(c, 0, 0, 51 + kick * 45, '#ffe9d3bf');
}

export function drawLight(c: Brush, style: string, m: MusicMotion) {
  glow(c, 0, 0, 189, '#150a44');
  if (style === 'galaxy') galaxy(c, m);
  else if (style === 'helix') helix(c, m);
  else if (style === 'terrain') terrain(c, m);
  else silk(c, m);
}
