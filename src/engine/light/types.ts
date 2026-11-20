/** 引擎提供给光效 / 画质模块的 GPU 工具（不暴露 WebGLPhotoEngine 本身） */
export interface GpuTex {
  tex: WebGLTexture;
  w: number;
  h: number;
  id: number;
}

export interface GpuKit {
  gl: WebGL2RenderingContext;
  /** 编译并缓存程序（按 name 缓存；fs 为完整 #version 300 es 源码） */
  program(name: string, fs: string): GpuProgram;
  /**
   * 分配 2D 纹理（CLAMP_TO_EDGE + LINEAR）。
   * 传入 `{ mips: true }` 时 min filter 设为 `LINEAR_MIPMAP_LINEAR`，调用方写入内容后须自行调用 `gl.generateMipmap(gl.TEXTURE_2D)`。
   */
  makeTex(
    w: number,
    h: number,
    kind: 'r8' | 'rgba8' | 'rgba16f' | 'r16f' | 'rgb10a2',
    opts?: { mips?: boolean },
  ): GpuTex;
  freeTex(t: GpuTex | null | undefined): void;
  /** 全屏绘制到 targets（null = 默认帧缓冲） */
  pass(p: GpuProgram, targets: GpuTex[] | null, w: number, h: number, setup: (bind: Binder) => void): void;
  /** 可分离高斯（sigma 以像素计），src 不变，返回新纹理（调用方负责 free） */
  blur(src: GpuTex, sigmaPx: number, kind?: 'r8' | 'rgba16f'): GpuTex;
  /** 原图线性下采样到长边 maxSide（RGBA16F，线性光） */
  downsampleSource(maxSide: number): GpuTex;
  source: GpuTex; // srcTex（线性采样）
  aiMask(kind: 'subject' | 'sky'): { tex: GpuTex; version: number } | null;
  imageW: number;
  imageH: number; // 工作分辨率
}

export interface GpuProgram {
  readonly name: string;
  loc(n: string): WebGLUniformLocation | null;
}

export interface Binder {
  tex(name: string, t: GpuTex | WebGLTexture): void; // 自动分配纹理单元
  f(name: string, ...v: number[]): void; // uniform1f..4f
  i(name: string, v: number): void;
  f1v(name: string, v: Float32Array): void; // uniform1fv
  f4v(name: string, v: Float32Array): void; // uniform4fv
}

/** 由 DevelopParams 纯函数推导出的、已归一化的光效计划（light/plan.ts） */
export interface LightPlan {
  active: boolean; // 任一光效开启 → 需要合成 pass
  light: { x: number; y: number }; // 输出 UV
  lightSrc: { x: number; y: number }; // 原图 UV（引擎用 outputToSource 填入）
  /**
   * 输出画面的 +x（向右）与 +y（向下）单位方向，换算到原图**像素**空间后的单位向量；引擎填入。
   * 输出方向 (dx, dy) → 原图方向 = dx·ax + dy·ay。星芒 / 拉丝 / 爱心 / 轮廓光都用它，
   * 保证用户看到的「水平」「向上」在裁剪、旋转、翻转后不变
   */
  orient: { ax: [number, number]; ay: [number, number] };
  flare: { amount: number; rainbow: number; ghosts: number; size: number; dust: number } | null;
  leak: { amount: number; hue: number } | null;
  rays: { amount: number; length: number; threshold: number } | null;
  star: { amount: number; points: 4 | 6 | 8; length: number; angle: number; rainbow: number; threshold: number } | null;
  streak: { amount: number; length: number; hue: number; threshold: number } | null;
  rim: { amount: number; angle: number; width: number; feather: number; color: [number, number, number] } | null;
  /** 所有数值已归一化到 0..1（amount 已乘 k，角度为弧度，颜色为线性 RGB），null = 关闭 */
}

/** 每个光效模块（rays / flare / streaks / rim）导出一个实现 */
export interface LightModule {
  /** GLSL：自己的 uniform / sampler 声明 + 下面约定的函数，名字一律带模块前缀，避免冲突 */
  readonly glsl: string;
  /** 准备缓存纹理（有 key 缓存，参数未变不重算）。返回 false = 本帧不参与 */
  prepare(kit: GpuKit, plan: LightPlan): boolean;
  /** 合成 pass 中设置 uniform / 纹理 */
  bind(b: Binder, plan: LightPlan, frame: CompositeFrame): void;
  /** 新图片载入时清缓存；dispose 时释放 */
  reset(kit: GpuKit): void;
}

export interface CompositeFrame {
  outW: number;
  outH: number;
  srcW: number;
  srcH: number;
  enabled: boolean;
}
