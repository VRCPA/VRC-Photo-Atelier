/** 规范化后的 3D LUT：输入域 0~1，输出已 clamp 到 0~1 */
export interface LutData {
  title: string;
  size: number;            // N，2..65
  data: Float32Array;      // 长度 N*N*N*3，R 变化最快，其次 G，最后 B（与 .cube 数据行顺序一致）
}
/** .vrcpa 与 LUT 库中的存储格式 */
export interface LutAssetPayload {
  name: string;
  size: number;
  encoding: 'u16le-base64';  // 每个分量 round(v*65535) 的 Uint16 小端序列，再 base64
  data: string;
}
/** 解析结果（未规范化） */
export interface CubeParsed {
  kind: '3d' | '1d';
  title: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  data: Float32Array;      // 3D：N³*3；1D：N*3；原始值，不 clamp
}
export type CubeErrorCode =
  | 'empty' | 'noSize' | 'badSize' | 'badNumber' | 'countMismatch'
  | 'tooLarge' | 'combinedUnsupported' | 'badDomain';
export type CubeParseResult =
  | { ok: true; lut: CubeParsed; warnings: string[] }
  | { ok: false; error: { code: CubeErrorCode; line?: number; expected?: number; got?: number } };
