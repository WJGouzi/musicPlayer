export type Brush = CanvasRenderingContext2D;
type Color = string | CanvasGradient;
export const TAU = Math.PI * 2;

export function ramp(g: CanvasGradient, ...colors: string[]) {
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}

export function glow(c: Brush, x: number, y: number, r: number, color: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + '00');
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}

export function dot(c: Brush, x: number, y: number, r: number, color: Color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
}

export function line(c: Brush, color: Color, width = 1) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

export function ring(c: Brush, x: number, y: number, r: number, color: Color, width = 1) {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  line(c, color, width);
}

// Seeded coordinates stay in place across frames. Only audio changes their motion.
export const seeds = Float32Array.from({ length: 2048 }, (_, i) => {
  const n = Math.sin(213.343 * (i + 1)) * 3432.324;
  return n - Math.floor(n);
});

export function stars(c: Brush, count: number, phase: number, light: number) {
  c.fillStyle = '#f3faff';
  for (let i = 0; i < count; i++) {
    const x = seeds[i] * 350 - 175, y = seeds[256 + i] * 350 - 175;
    const r = .4 + seeds[512 + i] * (1.35 + light);
    c.globalAlpha = .53 + .42 * Math.sin(phase * 2.8 + i);
    c.fillRect(x, y, r, r);
    if (!(i % 16)) {
      c.fillRect(x - r * 1.4, y, 3.8 * r, .75);
      c.fillRect(x, y - r * 1.4, .75, 3.8 * r);
    }
  }
  c.globalAlpha = 1;
}
