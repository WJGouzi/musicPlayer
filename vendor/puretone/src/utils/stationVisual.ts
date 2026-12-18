import iconDisc from '@iconify/icons-tabler/disc';
import iconFlame from '@iconify/icons-tabler/flame';
import iconMusic from '@iconify/icons-tabler/music';
import iconRadio from '@iconify/icons-tabler/radio';
import iconUsers from '@iconify/icons-tabler/users';
import iconWorld from '@iconify/icons-tabler/world';

export function stationVisualFor(cat?: string, idx = 0) {
  const clean = String(cat || '').trim();
  if (clean.includes('DJ')) {
    return { icon: iconDisc, bg: 'linear-gradient(135deg, #f97316 0%, #ef4444 100%)' };
  }
  if (clean.includes('语言')) {
    return { icon: iconWorld, bg: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)' };
  }
  if (clean.includes('人群')) {
    return { icon: iconUsers, bg: 'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)' };
  }
  if (clean.includes('风格')) {
    return { icon: iconMusic, bg: 'linear-gradient(135deg, #10b981 0%, #059669 100%)' };
  }
  if (clean.includes('主题')) {
    return { icon: iconFlame, bg: 'linear-gradient(135deg, #fa2d48 0%, #f59e0b 100%)' };
  }
  const fallbacks = [
    'linear-gradient(135deg, #fa2d48 0%, #f97316 100%)',
    'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
    'linear-gradient(135deg, #10b981 0%, #14b8a6 100%)',
    'linear-gradient(135deg, #8b5cf6 0%, #ec4899 100%)',
  ];
  return { icon: iconRadio, bg: fallbacks[idx % fallbacks.length] };
}
