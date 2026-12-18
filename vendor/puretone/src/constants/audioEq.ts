export type EqPresetId =
  | 'flat'
  | 'pop'
  | 'rock'
  | 'classical'
  | 'jazz'
  | 'electronic'
  | 'metal'
  | 'folk'
  | 'vocal'
  | 'bass'
  | 'night'
  | 'live'
  | 'custom';

export const EQ_BAND_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const EQ_BAND_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const;

export const EQ_PRESET_BANDS: Record<Exclude<EqPresetId, 'custom'>, readonly number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  pop: [3, 3, 2.3, 0.7, -1.4, -4, -4, -3.2, -1.2, 3],
  rock: [5, 5, 4.3, 3.4, 0.8, -1, -1, -0.6, 1.2, 5],
  classical: [4, 4, 3.3, 2.4, 1.3, 0, 0, 0.4, 1.4, 4],
  jazz: [3, 3, 2.3, 1.4, 1.7, -1, -1, -0.6, 0.4, 3],
  electronic: [6, 6, 5.3, 1.8, -1.4, -4, -1.5, 0.8, 2.8, 6],
  metal: [4, 4.1, 5.4, 4.7, 1.1, -2, -0.7, 0.8, 3.2, 4],
  folk: [2, 2, 1.3, 0.4, 0.7, 2, 2, 1.6, 0.6, 2],
  vocal: [-3.0, -2.5, -1.5, -0.5, 1.5, 3.6, 4.0, 4.2, 2.0, 1.5],
  bass: [6.8, 6.0, 4.5, 2.5, 0.0, -1.5, -0.5, 0.4, 1.0, 1.2],
  night: [1.5, 2.0, 1.5, 0.5, -0.5, -1.2, -3.2, -5.5, -9.5, -11.5],
  live: [4.0, 3.5, 1.0, -2.0, -2.0, 0.8, 2.0, 3.6, 4.5, 5.0],
};
