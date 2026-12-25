export type SoundProfileKind = 'effect' | 'headphone';

export interface SoundProfileItem {
  id: string;
  kind: SoundProfileKind;
  name: string;
  brand?: string;
  badge: string;
  desc: string;
  gains: number[]; // 10 bands: 31, 62, 125, 250, 500, 1k, 2k, 4k, 8k, 16k
  builtin: boolean;
  /** Original preset id when duplicated / remixed so user can reset to baseline */
  originId?: string;
  originGains?: number[];
  /** Optional keywords for matching connected Bluetooth / USB headphone name */
  matchKeywords?: string[];
}

export const SOUND_PROFILE_FREQS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const;

export const BUILTIN_EFFECT_PRESETS: SoundProfileItem[] = [
  {
    id: 'fx-flat',
    kind: 'effect',
    name: '原声直通',
    badge: 'Bit-Perfect',
    desc: '零风格染色，忠实还原母带信号',
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    builtin: true,
  },
  {
    id: 'fx-cinema',
    kind: 'effect',
    name: '影院环绕 · 沉浸',
    badge: '空间氛围',
    desc: '宽阔厅堂感与层次纵深，电影/原声推荐',
    gains: [2.5, 2.0, 1.0, -1.0, -0.5, 0, 1.5, 2.0, 2.5, 3.0],
    builtin: true,
  },
  {
    id: 'fx-vinyl',
    kind: 'effect',
    name: '暖声黑胶 · 醇厚',
    badge: '模拟韵味',
    desc: '温润低中频与柔和极高频滚降，爵士/老歌推荐',
    gains: [1.0, 2.0, 2.0, 1.5, 0.5, 0, -0.5, -1.5, -2.5, -3.5],
    builtin: true,
  },
  {
    id: 'fx-vocal',
    kind: 'effect',
    name: '晶透人声 · 贴耳',
    badge: '人声增强',
    desc: '剥离低频浑浊，抬升男女声泛音与口型轮廓',
    gains: [-1.5, -1.0, -1.5, -1.0, 1.0, 2.5, 3.0, 1.5, 0.5, 0],
    builtin: true,
  },
  {
    id: 'fx-bass',
    kind: 'effect',
    name: '深潜低音 · 律动',
    badge: '低频强化',
    desc: '弹性 Sub-bass 抬升并自动预衰减防破音',
    gains: [5.0, 4.5, 3.0, 0.5, -0.5, 0, 0.5, 1.0, 1.5, 1.0],
    builtin: true,
  },
  {
    id: 'fx-studio',
    kind: 'effect',
    name: '录音室监听 · 还原',
    badge: '参考曲线',
    desc: '克制平直的瞬态与频响平衡，抓细节耐听',
    gains: [0.5, 0.5, 0, -0.5, 0, 0, 0.5, 0.5, 0.5, 0],
    builtin: true,
  },
  {
    id: 'fx-night',
    kind: 'effect',
    name: '深夜微光 · 柔听',
    badge: '小音量补偿',
    desc: '睡前低音量等响补偿，压柔刺激齿音与高频',
    gains: [2.0, 1.5, 0.5, 0, -0.5, -0.5, -1.0, -2.0, -2.5, -3.0],
    builtin: true,
  },
];

export const BUILTIN_HEADPHONE_PRESETS: SoundProfileItem[] = [
  {
    id: 'hp-none',
    kind: 'headphone',
    name: '关闭耳机适配',
    brand: '通用',
    badge: '直通',
    desc: '不做硬件频响校正（外放或无需校正时使用）',
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    builtin: true,
  },
  // 弱水时砂（Rose Technics）
  {
    id: 'hp-ceramics-u-ref',
    kind: 'headphone',
    name: '琉璃 Ultra · 参考均衡',
    brand: '弱水时砂',
    badge: 'Ceramics-U',
    desc: '微补 45Hz 下潜，清理 250Hz 堆积，舒展高频空气感',
    gains: [1.5, 1.0, 0, -1.5, -0.5, 0.5, 1.0, 0, 1.5, 2.0],
    builtin: true,
    matchKeywords: ['ceramics-u', 'ceramics u', 'ceramics ultra', '琉璃 ultra', '琉璃ultra'],
  },
  {
    id: 'hp-ceramics-u-vocal',
    kind: 'headphone',
    name: '琉璃 Ultra · 人声润色',
    brand: '弱水时砂',
    badge: 'Ceramics-U',
    desc: '强化人声贴耳密度，柔和压制齿音区，久听不累',
    gains: [0, -0.5, -1.0, -1.5, 0.5, 2.0, 2.5, 1.0, -1.0, -0.5],
    builtin: true,
  },
  {
    id: 'hp-ceramics-x',
    kind: 'headphone',
    name: '琉璃 X · 清透修正',
    brand: '弱水时砂',
    badge: 'Ceramics X',
    desc: '收紧低中频厚度，保持顺滑人声与通透延展',
    gains: [0.5, 0, -1.0, -1.5, 0, 0.5, 1.0, 0.5, 1.0, 1.0],
    builtin: true,
    matchKeywords: ['ceramics x', 'ceramics-x', '琉璃x', '琉璃 x'],
  },
  // Apple
  {
    id: 'hp-airpods-pro-2',
    kind: 'headphone',
    name: 'AirPods Pro 2 · 舒展曲线',
    brand: 'Apple',
    badge: '社区曲线',
    desc: '微提极低频质感与极高频泛音，声场更松弛',
    gains: [2.0, 1.0, 0, -0.5, 0, 0.5, 0, -0.5, 1.0, 2.0],
    builtin: true,
    matchKeywords: ['airpods pro'],
  },
  {
    id: 'hp-airpods-4',
    kind: 'headphone',
    name: 'AirPods 3 / 4 · 低频补足',
    brand: 'Apple',
    badge: '社区曲线',
    desc: '补偿半入耳式低频泄漏，保留自然中频',
    gains: [3.5, 2.5, 1.0, -0.5, 0, 0.5, 0, -0.5, 0.5, 1.0],
    builtin: true,
    matchKeywords: ['airpods'],
  },
  {
    id: 'hp-airpods-max',
    kind: 'headphone',
    name: 'AirPods Max · 参考均衡',
    brand: 'Apple',
    badge: '社区曲线',
    desc: '温和抚平高频金属感，低频更干净紧凑',
    gains: [0.5, 0, -1.0, -1.0, 0, 0.5, 1.0, -1.0, -0.5, 0.5],
    builtin: true,
    matchKeywords: ['airpods max'],
  },
  // Sony
  {
    id: 'hp-sony-wh-xm5',
    kind: 'headphone',
    name: 'WH-1000XM5 · 清透修正',
    brand: 'Sony',
    badge: '社区曲线',
    desc: '削减 150–300Hz 轰头淤积，补足高频透明度',
    gains: [-2.0, -3.0, -2.5, -1.5, 0, 1.0, 1.5, 2.0, 2.5, 1.5],
    builtin: true,
    matchKeywords: ['wh-1000xm5', 'xm5'],
  },
  {
    id: 'hp-sony-wf-xm5',
    kind: 'headphone',
    name: 'WF-1000XM5 · 通透平衡',
    brand: 'Sony',
    badge: '社区曲线',
    desc: '微收中低频暖糊，适度提亮 4kHz 以上解析',
    gains: [0, -1.0, -1.5, -1.0, 0, 0.5, 1.0, 1.5, 2.0, 1.5],
    builtin: true,
    matchKeywords: ['wf-1000xm5'],
  },
  {
    id: 'hp-sony-xm4',
    kind: 'headphone',
    name: 'WH-1000XM4 · 去闷清晰',
    brand: 'Sony',
    badge: '社区曲线',
    desc: '显著改善低频浑浊，人声轮廓更立体',
    gains: [-2.5, -3.5, -3.0, -1.5, 0.5, 1.5, 2.0, 2.0, 2.0, 1.0],
    builtin: true,
    matchKeywords: ['xm4'],
  },
  // Bose
  {
    id: 'hp-bose-qc-ultra',
    kind: 'headphone',
    name: 'QC Ultra · 均衡自然',
    brand: 'Bose',
    badge: '社区曲线',
    desc: '收敛过量低频并舒展高频空气感',
    gains: [-1.5, -2.0, -1.5, -0.5, 0, 0.5, 1.0, 1.5, 1.5, 1.0],
    builtin: true,
    matchKeywords: ['qc ultra', 'bose'],
  },
  // Samsung
  {
    id: 'hp-galaxy-buds2-pro',
    kind: 'headphone',
    name: 'Galaxy Buds2 / 3 Pro',
    brand: 'Samsung',
    badge: '社区曲线',
    desc: '压柔 4kHz–8kHz 轻微刺激，听感更顺滑耐听',
    gains: [0.5, 0, -0.5, 0, 0, 0, -1.0, -2.0, -1.5, 0],
    builtin: true,
    matchKeywords: ['galaxy buds', 'buds2 pro', 'buds3 pro'],
  },
  // 华为 / 小米 / OPPO / vivo / 一加
  {
    id: 'hp-huawei-freebuds-pro',
    kind: 'headphone',
    name: 'FreeBuds Pro 3 / 4',
    brand: '华为',
    badge: '社区曲线',
    desc: '清理低中频厚度，抬升人声细节与空间感',
    gains: [-0.5, -1.0, -1.5, -1.0, 0, 0.5, 1.0, 1.0, 1.5, 1.0],
    builtin: true,
    matchKeywords: ['freebuds'],
  },
  {
    id: 'hp-xiaomi-buds-pro',
    kind: 'headphone',
    name: 'Xiaomi / Redmi Buds Pro',
    brand: '小米',
    badge: '社区曲线',
    desc: '收敛轰头低频，增强人声穿透力',
    gains: [-1.5, -2.0, -1.5, -0.5, 0.5, 1.0, 1.5, 1.0, 1.0, 0.5],
    builtin: true,
    matchKeywords: ['xiaomi buds', 'redmi buds', 'airdots'],
  },
  {
    id: 'hp-oppo-enco-x',
    kind: 'headphone',
    name: 'Enco X2 / X3',
    brand: 'OPPO',
    badge: '社区曲线',
    desc: '保持丹拿温润底子，微修 250Hz 轻微浑浊',
    gains: [0, -0.5, -1.0, -1.0, 0, 0.5, 0.5, 0, 1.0, 1.0],
    builtin: true,
    matchKeywords: ['enco'],
  },
  {
    id: 'hp-vivo-tws',
    kind: 'headphone',
    name: 'vivo TWS 3 / 4 Hi-Fi',
    brand: 'vivo',
    badge: '社区曲线',
    desc: '适度收低频量感，增强极高频空气延伸',
    gains: [-0.5, -1.0, -1.0, -0.5, 0, 0.5, 1.0, 0.5, 1.0, 1.5],
    builtin: true,
    matchKeywords: ['vivo tws', 'iqoo tws'],
  },
  {
    id: 'hp-oneplus-buds',
    kind: 'headphone',
    name: 'OnePlus Buds Pro 2 / 3',
    brand: '一加',
    badge: '社区曲线',
    desc: '平衡强劲低频与中频人声比例，更耐听',
    gains: [-1.5, -2.0, -1.5, -0.5, 0.5, 1.0, 1.0, 0.5, 1.0, 0.5],
    builtin: true,
    matchKeywords: ['oneplus buds'],
  },
  // 漫步者 / 声阔 / JBL / Beats
  {
    id: 'hp-edifier',
    kind: 'headphone',
    name: '漫步者 NeoBuds / W820NB',
    brand: '漫步者',
    badge: '社区曲线',
    desc: '修整两头微翘曲线，中频人声更饱满',
    gains: [-1.0, -1.5, -1.0, 0, 1.0, 1.5, 0.5, -0.5, -0.5, 0],
    builtin: true,
    matchKeywords: ['edifier', 'neobuds', 'w820'],
  },
  {
    id: 'hp-soundcore',
    kind: 'headphone',
    name: 'Soundcore Liberty 4 / NC',
    brand: '声阔',
    badge: '社区曲线',
    desc: '克制 V 型刺激感，低频更紧实、高频不刺',
    gains: [-2.0, -2.0, -1.5, 0, 0.5, 1.0, 0, -1.5, -2.0, -1.0],
    builtin: true,
    matchKeywords: ['soundcore', 'liberty'],
  },
  {
    id: 'hp-jbl',
    kind: 'headphone',
    name: 'JBL Tour / Tune 系列',
    brand: 'JBL',
    badge: '社区曲线',
    desc: '保持招牌弹性鼓点，轻收中低频冗余',
    gains: [-0.5, -1.0, -1.0, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5],
    builtin: true,
    matchKeywords: ['jbl'],
  },
  {
    id: 'hp-beats',
    kind: 'headphone',
    name: 'Beats Studio Pro / Fit',
    brand: 'Beats',
    badge: '社区曲线',
    desc: '压制过度低频轰鸣，让吉他与人声更清晰',
    gains: [-2.5, -3.0, -2.0, -0.5, 0.5, 1.5, 1.5, 1.0, 1.0, 0.5],
    builtin: true,
    matchKeywords: ['beats'],
  },
  // 经典 HiFi 品牌
  {
    id: 'hp-sennheiser-hd600',
    kind: 'headphone',
    name: 'HD 600 / 650 · 低频延伸',
    brand: '森海塞尔',
    badge: '社区曲线',
    desc: '补偿开放式头戴 60Hz 以下滚降，保留经典中频',
    gains: [4.5, 3.0, 1.0, 0, 0, 0, -0.5, -0.5, 0, 0.5],
    builtin: true,
    matchKeywords: ['hd 600', 'hd600', 'hd 650', 'hd650', 'momentum'],
  },
  {
    id: 'hp-moondrop',
    kind: 'headphone',
    name: '水月雨 Aria / Blessing / 猫饼',
    brand: '水月雨',
    badge: '社区曲线',
    desc: '轻微补强极低频氛围，平滑高音区线条',
    gains: [1.5, 1.0, 0, -0.5, 0, 0, -0.5, -1.0, 0, 0.5],
    builtin: true,
    matchKeywords: ['moondrop', 'aria', 'blessing', 'nekocake'],
  },
  {
    id: 'hp-ath-m50x',
    kind: 'headphone',
    name: '铁三角 ATH-M50x · 监听均衡',
    brand: '铁三角',
    badge: '社区曲线',
    desc: '缓解中频凹陷与 8kHz 齿音，更平衡耐听',
    gains: [-1.0, -1.5, -1.0, 0, 1.0, 1.5, 0.5, -1.0, -2.0, -1.0],
    builtin: true,
    matchKeywords: ['m50x', 'ath-', 'audio-technica'],
  },
  {
    id: 'hp-beyerdynamic',
    kind: 'headphone',
    name: '拜雅 DT 770 / 990 · 去齿音',
    brand: '拜雅',
    badge: '社区曲线',
    desc: '柔和压制标志性高频峰，保留开阔声场与解析',
    gains: [0.5, 0, -0.5, 0, 0.5, 0.5, -1.0, -2.5, -3.5, -2.0],
    builtin: true,
    matchKeywords: ['dt 770', 'dt770', 'dt 990', 'dt990', 'beyerdynamic'],
  },
  {
    id: 'hp-fiio',
    kind: 'headphone',
    name: '飞傲 FH / FT 系列 · 舒展',
    brand: '飞傲',
    badge: '社区曲线',
    desc: '轻收低中频厚度，突出器乐定位与空气感',
    gains: [0.5, 0, -1.0, -0.5, 0, 0.5, 0.5, 0, 1.0, 1.0],
    builtin: true,
    matchKeywords: ['fiio', 'fh3', 'fh5', 'ft1', 'ft3'],
  },
];

export const HEADPHONE_BRANDS = [
  '全部',
  ...Array.from(new Set(BUILTIN_HEADPHONE_PRESETS.filter((x) => x.brand && x.brand !== '通用').map((x) => x.brand!))),
];

export function clampBandGain(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-12, Math.min(12, Math.round(value * 2) / 2));
}

export function combineBandGains(effectGains: number[], headphoneGains: number[]): {
  rawBands: number[];
  preampDb: number;
  appliedBands: number[];
} {
  const rawBands = SOUND_PROFILE_FREQS.map((_, i) =>
    clampBandGain((effectGains[i] || 0) + (headphoneGains[i] || 0)),
  );
  const maxPos = Math.max(0, ...rawBands);
  const preampDb = maxPos > 0 ? -maxPos : 0;
  // Apply automatic preamp attenuation so stacking headphone + effect never clips DSP output.
  const appliedBands = rawBands.map((g) => Math.max(-12, Math.min(12, Math.round((g + preampDb) * 10) / 10)));
  return { rawBands, preampDb, appliedBands };
}
