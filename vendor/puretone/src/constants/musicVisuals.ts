export const visualGroups = [
  { name: '唱片', items: [
    { id: 'ember', name: '流金黑胶' }, { id: 'prism', name: '霓虹声环' },
    { id: 'orbit', name: '星际唱片' }, { id: 'petal', name: '花火绽放' },
  ] },
  { name: '风景', items: [
    { id: 'aurora', name: '极光山谷' }, { id: 'sunset', name: '日落公路' },
    { id: 'skyline', name: '烟花海岸' }, { id: 'jelly', name: '深海水母' },
  ] },
  { name: '光影', items: [
    { id: 'galaxy', name: '旋臂星河' }, { id: 'helix', name: '双螺旋' },
    { id: 'terrain', name: '声波沙丘' }, { id: 'silk', name: '流光蝶影' },
  ] },
  { name: '经典', items: [
    { id: 'ripple', name: '水波纹' }, { id: 'tide', name: '声浪' },
    { id: 'bars', name: '律动' }, { id: 'moon', name: '静月 · 静态' },
  ] },
] as const;

export type WaveStyle = typeof visualGroups[number]['items'][number]['id'];
export const visualStyles = visualGroups.flatMap(g => [...g.items]);
export function sanitizeWaveStyle(raw: unknown): WaveStyle {
  return visualStyles.find(style => style.id === raw)?.id ?? 'ripple';
}
