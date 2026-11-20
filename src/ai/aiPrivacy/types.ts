export type CensorLabel = 'nipple_f' | 'penis' | 'pussy';
/** 归一化到「被检测图像」的坐标 0..1 */
export interface CensorBox { x: number; y: number; w: number; h: number; label: CensorLabel; score: number }
export interface RatingResult { safe: number; r15: number; r18: number }
export type WithheldReason = 'blocked_by_user' | 'model_missing' | 'still_sensitive' | 'check_failed';
export interface AiViewReport {
  image: ImageData | null;             // null = 不发送图像
  withheld: WithheldReason | null;
  manualRegions: number;
  autoRegions: number;
  /** 被盖住区域的颜色信息，发给 AI 作为补偿 */
  regions: Array<{ x: number; y: number; w: number; h: number; source: 'manual' | 'auto'; meanRgb: [number, number, number]; meanLuma: number }>;
  /** 整图统计（遮挡前计算，图像被扣下时尤其重要） */
  stats: ImageStats;
}
export interface ImageStats {
  meanRgb: [number, number, number];
  lumaPercentiles: { p1: number; p5: number; p50: number; p95: number; p99: number }; // 0..255
  clippedHighlights: number;  // 比例 0..1，任一通道 ≥ 254
  clippedShadows: number;     // 比例 0..1，三通道均 ≤ 1
  lumaHistogram16: number[];  // 16 档，比例，和为 1
}
