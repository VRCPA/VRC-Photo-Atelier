import { brushRaster, type BrushRasterEntry } from './brushRaster';
import { componentsAvailable, modelInstalled } from '../ai/optionalModels';
import { FS_OVERLAY, rasterOverlay, loadOverlayAssets, assertOverlayAssets } from './overlays';
import { frameConfigCacheKey } from './frames';
import { FS_MASK_BLUR_COMPOSITE, localBlurValue } from './maskBlur';
import { applyShapedBokeh } from './light/bokehShape';
import { createGpuKit, LightFxRenderer } from './light/LightFxRenderer';
import { locateLightSource } from './light/locate';
import { computeLightOrient, planLight, qualityPlan, rimColorLinear } from './light/plan';
import type { GpuKit, GpuTex } from './light/types';
import { SourceFilter } from './quality/sourceFilter';
import { AiMaskKind, DevelopParams, MaskComponent, MaskLayer } from '../types/editor';
import { createDefaultParams, HSL_BANDS } from '../constants/defaults';
import type { LutData } from '../lut/types';
import { t } from '../i18n';
import {
  LUT_SIZE,
  buildCurveLUT,
  hueToOklabDir,
  isIdentityCurve,
  linearToOklab,
  srgbToLinear,
} from './colorMath';
import { applyLensDistortion, computeGeometry, effectiveCropScale, outputSize, outputToSource, sourceToOutput } from './geometry';
import {
  FS_BLUR1,
  FS_BLUR2,
  FS_COPY,
  FS_DEVELOP,
  FS_GF_COEF,
  FS_GF_PREP,
  FS_GF_RESOLVE,
  FS_LUMA,
  FS_MASK_COMPONENT,
  FS_MASK_HALO_DOWN,
  FS_PACK4,
  FS_PRESENT,
  FS_RAW_BEFORE,
  FS_RESAMPLE,
  FS_FX_DOWN,
  MAX_LIQUIFY,
  MAX_MASKS,
  VS_FULLSCREEN,
} from './shaders';

export { evaluateCurveSpline, buildToneCurveLUT } from './colorMath';

/** AI 原始蒙版（模型输出，0..255） */
export interface RawMask {
  data: Uint8Array;
  width: number;
  height: number;
}

/** 人脸关键点（原图 UV） */
export interface FaceGeometry {
  landmarks: Array<{ x: number; y: number }>;
}

/** 输出画面中当前可见的区域 (输出 UV) 及画布像素尺寸 */
export interface ViewInfo {
  x: number;
  y: number;
  w: number;
  h: number;
  canvasW: number;
  canvasH: number;
}

export interface RenderOptions {
  bypass?: boolean;
  splitPos?: number;
  /** LUT 额外权重缩放（0..1，默认 1；用于过程视频平滑渐入 3D LUT） */
  lutWeight?: number;
  showClipping?: boolean;
  showMaskOverlay?: boolean;
  activeMaskId?: string | null;
  /** 裁剪工具激活时显示完整画面 */
  ignoreCrop?: boolean;
  /** 仅 macOS 交互拖动中跳过超采样以保跟手，松手后立即补绘完整超采样帧 */
  interactive?: boolean;
  view?: ViewInfo;
}

function histogramFromPixels(pixels: Uint8Array) {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const lum = new Uint32Array(256);
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const rv = pixels[i];
    const gv = pixels[i + 1];
    const bv = pixels[i + 2];
    r[rv]++;
    g[gv]++;
    b[bv]++;
    lum[Math.min(255, Math.round(0.2126 * rv + 0.7152 * gv + 0.0722 * bv))]++;
    if (rv >= 254 || gv >= 254 || bv >= 254) hi++;
    if (rv <= 1 && gv <= 1 && bv <= 1) lo++;
  }
  const threshold = (pixels.length / 4) * 0.002;
  return { r, g, b, lum, highlightClipped: hi > threshold, shadowClipped: lo > threshold };
}

export interface ExportRenderOptions {
  bypass?: boolean;
  splitPos?: number;
  lutWeight?: number;
}

export interface AsyncRenderHooks {
  signal?: AbortSignal;
  onProgress?: (doneTiles: number, totalTiles: number) => void;
}

interface Tex {
  tex: WebGLTexture;
  w: number;
  h: number;
  id: number;
}

interface BakeGrid {
  size: number;
  cols: number;
  rows: number;
  curves: WebGLTexture;
}

/** 导向滤波结果：低分辨率线性系数，q = A·I + B */
interface GfCoef {
  A: Tex;
  B: Tex;
}

class Prog {
  readonly name: string;
  program: WebGLProgram;
  private locs = new Map<string, WebGLUniformLocation | null>();
  constructor(private gl: WebGL2RenderingContext, vs: WebGLShader, fsSrc: string, name: string) {
    this.name = name;
    const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc, name);
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`Program link error (${name}): ${gl.getProgramInfoLog(p)}`);
    }
    gl.deleteShader(fs);
    this.program = p;
  }
  loc(n: string): WebGLUniformLocation | null {
    let l = this.locs.get(n);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.program, n);
      this.locs.set(n, l);
    }
    return l;
  }
}

function compile(gl: WebGL2RenderingContext, type: number, src: string, name: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Shader compile error (${name}): ${info}`);
  }
  return s;
}

/** 浅比较：同一对象引用 → 同一版本号 */
const objVersion = new WeakMap<object, number>();
let versionCounter = 1;
function versionOf(o: object): number {
  let v = objVersion.get(o);
  if (!v) {
    v = versionCounter++;
    objVersion.set(o, v);
  }
  return v;
}

/** AI 蒙版边缘精修参数（半径相对蒙版长边） */
const AI_REFINE: Partial<Record<AiMaskKind, { r: number; eps: number }>> = {
  subject: { r: 0.003, eps: 0.0005 },
  background: { r: 0.003, eps: 0.0005 },
  person: { r: 0.003, eps: 0.0005 },
  sky: { r: 0.006, eps: 0.0012 },
  vegetation: { r: 0.005, eps: 0.0015 },
  water: { r: 0.006, eps: 0.0015 },
  mountain: { r: 0.006, eps: 0.0015 },
  architecture: { r: 0.005, eps: 0.0015 },
  ground: { r: 0.006, eps: 0.0015 },
  hair: { r: 0.004, eps: 0.0006 },
  faceSkin: { r: 0.003, eps: 0.0012 },
  bodySkin: { r: 0.004, eps: 0.0012 },
  clothes: { r: 0.004, eps: 0.0012 },
};

const PARAM_TEXELS = 10;

/** Shallow compare of cache keys made of primitives (and immutable references). */
function sameKey(a: readonly unknown[], b: readonly unknown[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

export class WebGLPhotoEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private vs: WebGLShader;
  private progs: Record<string, Prog> = {};
  private texId = 1;
  private fboCache = new Map<string, WebGLFramebuffer>();
  private usedUnits = 0;
  private maxTex: number;

  private sourceCanvas: HTMLCanvasElement;
  private sourceCtx: CanvasRenderingContext2D;
  private maxWorkDim: number;
  private imageWidth = 0;
  private imageHeight = 0;
  private origWidth = 0;
  private hasImage = false;

  private srcTex: Tex | null = null;
  private srcFrameVer = 0;
  private dummy2D: Tex;
  private dummyArr: WebGLTexture;
  private identityLutTex: WebGLTexture;
  private lutTextures = new Map<string, { tex: WebGLTexture; size: number }>();
  private lutKey = '';
  private maskLutTex: WebGLTexture;
  private maskLutKeys: string[] = [];
  private maskParamTex: Tex;

  // 衍生（全部是低分辨率系数，与显示缩放无关）
  private packA: Tex | null = null;
  private packB: Tex | null = null;
  private basesReady = false;
  private airlight: [number, number, number] = [1, 1, 1];
  private darkRaw: RawMask | null = null;
  private liveMode = false;
  private lastAirlightAt = 0;
  private frameRawTex: Tex | null = null;
  private liveFrameSurface: OffscreenCanvasRenderingContext2D | null = null;
  private airlightTex: Tex | null = null;
  private airlightBuf: Uint8Array | null = null;
  private liveGuidedOut = new Map<string, GfCoef>();
  private liveDarkTex: Tex | null = null;
  private liveGlowTmp: Tex | null = null;
  private skin: GfCoef | null = null;
  private nr: GfCoef | null = null;
  private nrKey = '';
  private chromaAB: Tex | null = null;
  private chromaKey = '';
  private sharpTex: Tex | null = null;
  private sharpKey = '';
  private sharpTmp: Tex | null = null;
  private gfScratch = new Map<string, Tex[]>();

  // 蒙版
  private maskW = 0;
  private maskH = 0;
  private maskArr: WebGLTexture | null = null;
  private maskLayers = 0;
  private maskHasHalo = false;
  private maskSigs: string[] = [];
  private maskHaloScratch: [Tex, Tex] | null = null;
  private ping: Tex | null = null;
  private pong: Tex | null = null;
  private compTex = new Map<string, { tex: Tex; key: string }>();
  private brushCache = new Map<string, BrushRasterEntry>();
  private aiRefined = new Map<AiMaskKind, Tex>();
  private aiVersion = new Map<AiMaskKind, number>();
  private portraitTex: Tex | null = null;
  private portraitDirty = true;
  private faces: FaceGeometry[] = [];

  // 输出
  // 背景虚化 / 光晕
  private bokehTex: Tex | null = null;
  private localBokehTex: Tex | null = null;
  private localBokehKey = '';
  private bokehKey = '';
  private bokehLayerKey = '';
  private glowTex: Tex | null = null;
  private glowKey = '';
  private light = new LightFxRenderer();
  private sourceFilter = new SourceFilter();
  private lightBaseTex: Tex | null = null;
  private histLightBaseTex: Tex | null = null;
  private gpuKit: GpuKit | null = null;

  private viewTex: Tex | null = null;
  private halfTex: Tex | null = null;
  private histTex: Tex | null = null;
  private liveOutputTex: Tex | null = null;
  private liveOutputSlots: Array<{ pbo: WebGLBuffer; sync: WebGLSync | null; width: number; height: number; order: number }> = [];
  private liveOutputOrder = 0;
  private liveHistogramBuffer: WebGLBuffer | null = null;
  private liveHistogramRead: { sync: WebGLSync; bytes: number } | null = null;
  private lastParams: DevelopParams | null = null;
  private lastOptions: RenderOptions = {};
  private lastView: ViewInfo | null = null;

  constructor(canvas: HTMLCanvasElement, opts: { maxWorkDim?: number } = {}) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
      antialias: false,
      alpha: true,
    });
    if (!gl) throw new Error(t('err.webgl2'));
    this.gl = gl;
    if (!gl.getExtension('EXT_color_buffer_float')) {
      throw new Error(t('err.floatTex'));
    }
    gl.getExtension('OES_texture_float_linear');
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    // 默认以原始分辨率工作（最长边 10240，超大图才缩小）
    this.maxWorkDim = Math.min(opts.maxWorkDim ?? 10240, this.maxTex);

    this.vs = compile(gl, gl.VERTEX_SHADER, VS_FULLSCREEN, 'vs');
    const defs: Record<string, string> = {
      prep: FS_GF_PREP,
      coef: FS_GF_COEF,
      resolve: FS_GF_RESOLVE,
      blur2: FS_BLUR2,
      blur1: FS_BLUR1,
      luma: FS_LUMA,
      mask: FS_MASK_COMPONENT,
      maskHaloDown: FS_MASK_HALO_DOWN,
      develop: FS_DEVELOP,
      overlay: FS_OVERLAY,
      present: FS_PRESENT,
      rawBefore: FS_RAW_BEFORE,
      pack4: FS_PACK4,
      copy: FS_COPY,
      resample: FS_RESAMPLE,
      fxdown: FS_FX_DOWN,
      maskBlurComposite: FS_MASK_BLUR_COMPOSITE,
    };
    for (const [k, src] of Object.entries(defs)) this.progs[k] = new Prog(gl, this.vs, src, k);
    this.vao = gl.createVertexArray()!;

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.dummy2D = this.makeTex(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST, new Uint8Array([0, 0, 0, 0]));
    this.dummyArr = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.dummyArr);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, 1, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
    this.setFilter(gl.TEXTURE_2D_ARRAY, gl.NEAREST);
    this.identityLutTex = this.makeLutTex(2, new Float32Array([
      0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0,
      0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1,
    ]));
    this.maskLutTex = this.makeCurveTex();
    this.maskParamTex = this.makeTex(PARAM_TEXELS, MAX_MASKS, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST);

    this.sourceCanvas = document.createElement('canvas');
    this.sourceCtx = this.sourceCanvas.getContext('2d', { willReadFrequently: true })!;
  }

  private makeCurveTex(): WebGLTexture {
    const gl = this.gl;
    // Keep the original mask row coordinates in layer 0 to preserve filtering exactly.
    // Layer 1 holds the global curve in its last row, sampled at the clamped edge.
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA16F, LUT_SIZE, MAX_MASKS, 2, 0, gl.RGBA, gl.HALF_FLOAT, null);
    this.setFilter(gl.TEXTURE_2D_ARRAY, gl.LINEAR);
    return tex;
  }

  private makeLutTex(size: number, rgb: Float32Array): WebGLTexture {
    const gl = this.gl;
    const rgba = new Float32Array(size ** 3 * 4);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      rgba[j] = rgb[i];
      rgba[j + 1] = rgb[i + 1];
      rgba[j + 2] = rgb[i + 2];
      rgba[j + 3] = 1;
    }
    const tex = gl.createTexture();
    if (!tex) throw new Error('Unable to allocate 3D LUT texture');
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, size, size, size, 0, gl.RGBA, gl.FLOAT, rgba);
    this.setFilter(gl.TEXTURE_3D, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    if (gl.getError() !== gl.NO_ERROR) {
      gl.deleteTexture(tex);
      throw new Error('Unable to upload 3D LUT texture');
    }
    return tex;
  }

  public setLut(id: string, lut: LutData): void {
    const { size, data } = lut;
    if (!Number.isInteger(size) || size < 2 || size > 65 || data.length !== size ** 3 * 3) throw new Error('Invalid 3D LUT');
    const tex = this.makeLutTex(size, data);
    const previous = this.lutTextures.get(id);
    if (previous) this.gl.deleteTexture(previous.tex);
    this.lutTextures.delete(id);
    this.lutTextures.set(id, { tex, size });
    if (this.lutTextures.size > 4) {
      const oldest = this.lutTextures.keys().next().value!;
      this.gl.deleteTexture(this.lutTextures.get(oldest)!.tex);
      this.lutTextures.delete(oldest);
    }
  }

  public hasLut(id: string): boolean {
    return this.lutTextures.has(id);
  }

  public bakeLut(params: DevelopParams, size: number): Float32Array {
    if (!Number.isInteger(size) || size < 2 || size > 65) throw new RangeError('LUT size must be an integer from 2 to 65');
    const gl = this.gl;
    const cols = Math.ceil(Math.sqrt(size));
    const rows = Math.ceil(size / cols);
    const width = cols * size;
    const height = rows * size;
    const drawBuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const readBuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const curves = isIdentityCurve(params.toneCurve) ? this.maskLutTex : this.makeCurveTex();
    try {
      if (curves !== this.maskLutTex) this.uploadGlobalCurve(curves, params.toneCurve);
      const { setup } = this.prepare(params, {}, { size, cols, rows, curves });
      const rgba = new Float32Array(width * height * 4);
      for (const [format, type] of [[gl.RGBA32F, gl.FLOAT], [gl.RGBA16F, gl.HALF_FLOAT]]) {
        const target = this.makeTex(width, height, format, gl.RGBA, type, gl.NEAREST);
        try {
          if (gl.getError() !== gl.NO_ERROR) continue;
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo([target]));
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) continue;
          this.pass(this.progs.develop, [target], width, height, () => setup({ x: 0, y: 0, w: 1, h: 1 }, 0, false));
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, rgba);
          if (gl.getError() !== gl.NO_ERROR) continue;

          const rgb = new Float32Array(size ** 3 * 3);
          let output = 0;
          for (let b = 0; b < size; b++) {
            const tileX = b % cols * size;
            const tileY = Math.floor(b / cols) * size;
            for (let g = 0; g < size; g++) {
              let input = ((tileY + g) * width + tileX) * 4;
              for (let r = 0; r < size; r++, input += 4) {
                rgb[output++] = rgba[input];
                rgb[output++] = rgba[input + 1];
                rgb[output++] = rgba[input + 2];
              }
            }
          }
          return rgb;
        } finally {
          this.freeTex(target);
        }
      }
      throw new Error('Unable to read floating-point LUT pixels');
    } finally {
      if (curves !== this.maskLutTex) gl.deleteTexture(curves);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawBuffer);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readBuffer);
      gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    }
  }

  private uploadGlobalCurve(texture: WebGLTexture, curve: DevelopParams['toneCurve']): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, MAX_MASKS - 1, 1, LUT_SIZE, 1, 1, gl.RGBA, gl.FLOAT, buildCurveLUT(curve));
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }
  public getWorkSize() {
    return { w: this.imageWidth, h: this.imageHeight };
  }
  /** 调整实时帧的工作长边上限（例如性能自适应在 1280 / 1920 间切换） */
  public setMaxWorkDim(dim: number): void {
    this.maxWorkDim = Math.max(256, Math.min(Math.round(dim), this.maxTex));
  }
  /** 原图（未调整，工作分辨率）供 AI 推理、取色 */
  public getSourceCanvas(): HTMLCanvasElement {
    return this.sourceCanvas;
  }

  /* ============================ GL helpers ============================ */

  private setFilter(target: number, filter: number, minFilter = filter) {
    const gl = this.gl;
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, minFilter);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
  }

  private makeTex(
    w: number,
    h: number,
    ifmt: number,
    fmt: number,
    type: number,
    filter: number,
    data: ArrayBufferView | null = null
  ): Tex {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    this.setFilter(gl.TEXTURE_2D, filter);
    return { tex, w, h, id: this.texId++ };
  }

  private freeTex(t: Tex | null | undefined) {
    if (!t) return;
    for (const [k, fb] of this.fboCache) {
      if (k.split('|').includes(String(t.id))) {
        this.gl.deleteFramebuffer(fb);
        this.fboCache.delete(k);
      }
    }
    this.gl.deleteTexture(t.tex);
  }

  private freeCoef(c: GfCoef | null) {
    if (!c) return;
    this.freeTex(c.A);
    this.freeTex(c.B);
  }

  private fbo(targets: Tex[]): WebGLFramebuffer {
    const key = targets.map((t) => t.id).join('|');
    let fb = this.fboCache.get(key);
    const gl = this.gl;
    if (!fb) {
      fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      targets.forEach((t, i) =>
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.tex, 0)
      );
      const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (st !== gl.FRAMEBUFFER_COMPLETE) console.warn('FBO incomplete', st);
      this.fboCache.set(key, fb);
    }
    return fb;
  }

  private scaleTexture(source: Tex, target: Tex): void {
    const gl = this.gl;
    const read = this.fbo([source]);
    const draw = this.fbo([target]);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    gl.blitFramebuffer(0, 0, source.w, source.h, 0, 0, target.w, target.h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private unbindUnits() {
    const gl = this.gl;
    for (let i = 0; i < this.usedUnits; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      gl.bindTexture(gl.TEXTURE_3D, null);
    }
    this.usedUnits = 0;
  }

  private bindTex(p: Prog, name: string, tex: WebGLTexture, unit: number, target: number = this.gl.TEXTURE_2D) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, tex);
    gl.uniform1i(p.loc(name), unit);
    this.usedUnits = Math.max(this.usedUnits, unit + 1);
  }

  private pass(
    p: Prog,
    targets: Tex[] | null,
    w: number,
    h: number,
    setup: (p: Prog) => void,
    opts: { layer?: { tex: WebGLTexture; layer: number }; colorMask?: [boolean, boolean, boolean, boolean] } = {}
  ) {
    const gl = this.gl;
    this.unbindUnits();
    if (opts.layer) {
      const fb = this.fboCache.get('layer') ?? gl.createFramebuffer()!;
      this.fboCache.set('layer', fb);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, opts.layer.tex, 0, opts.layer.layer);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    } else if (targets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo(targets));
      gl.drawBuffers(targets.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.program);
    gl.bindVertexArray(this.vao);
    setup(p);
    if (opts.colorMask) gl.colorMask(...opts.colorMask);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (opts.colorMask) gl.colorMask(true, true, true, true);
  }

  private kit(): GpuKit {
    return (this.gpuKit ??= createGpuKit({
      gl: this.gl,
      program: (name, fs) => (this.progs[name] ??= new Prog(this.gl, this.vs, fs, name)),
      makeTex: (w, h, ifmt, fmt, type, filter) => this.makeTex(w, h, ifmt, fmt, type, filter),
      freeTex: (t) => this.freeTex(t),
      pass: (p, targets, w, h, setup) => this.pass(p as Prog, targets, w, h, setup),
      bindTex: (p, name, tex, unit) => this.bindTex(p as Prog, name, tex, unit),
      blur1: this.progs.blur1,
      fxdown: this.progs.fxdown,
      dummy2D: this.dummy2D,
      source: () => this.srcTex!,
      aiMask: (kind) => { const tex = this.aiRefined.get(kind); return tex ? { tex, version: this.aiVersion.get(kind) ?? 0 } : null; },
      size: () => ({ w: this.imageWidth, h: this.imageHeight }),
    }));
  }

  /* ============================ 图像载入 ============================ */

  public setImage(img: HTMLImageElement | HTMLCanvasElement | ImageBitmap): void {
    const gl = this.gl;
    const rawW = (img as HTMLImageElement).naturalWidth || img.width || 1200;
    const rawH = (img as HTMLImageElement).naturalHeight || img.height || 800;
    this.origWidth = rawW;
    const scale = Math.min(1, this.maxWorkDim / Math.max(rawW, rawH));
    const w = Math.max(16, Math.round(rawW * scale));
    const h = Math.max(16, Math.round(rawH * scale));
    this.imageWidth = w;
    this.imageHeight = h;

    this.sourceCanvas.width = w;
    this.sourceCanvas.height = h;
    this.sourceCtx.imageSmoothingEnabled = true;
    this.sourceCtx.imageSmoothingQuality = 'high';
    this.sourceCtx.clearRect(0, 0, w, h);
    this.sourceCtx.drawImage(img as CanvasImageSource, 0, 0, w, h);

    this.freeTex(this.srcTex);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, this.sourceCanvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.setFilter(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
    this.srcTex = { tex, w, h, id: this.texId++ };

    this.freeTex(this.packA);
    this.freeTex(this.packB);
    this.packA = this.packB = null;
    this.basesReady = false;
    this.freeCoef(this.skin);
    this.skin = null;
    this.freeCoef(this.nr);
    this.nr = null;
    this.nrKey = '';
    this.freeTex(this.chromaAB);
    this.chromaAB = null;
    this.chromaKey = '';
    this.freeTex(this.sharpTex);
    this.sharpTex = null;
    this.freeTex(this.sharpTmp);
    this.sharpTmp = null;
    this.sharpKey = '';
    for (const set of this.gfScratch.values()) set.forEach((t) => this.freeTex(t));
    this.gfScratch.clear();
    for (const c of this.liveGuidedOut.values()) this.freeCoef(c);
    this.liveGuidedOut.clear();
    this.freeTex(this.liveDarkTex);
    this.liveDarkTex = null;
    this.freeTex(this.liveGlowTmp);
    this.liveGlowTmp = null;

    // 蒙版分辨率：长边最多 3072
    const ms = Math.min(1, 3072 / Math.max(w, h));
    this.maskW = Math.max(16, Math.round(w * ms));
    this.maskH = Math.max(16, Math.round(h * ms));
    this.freeTex(this.ping);
    this.freeTex(this.pong);
    this.ping = this.makeTex(this.maskW, this.maskH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.pong = this.makeTex(this.maskW, this.maskH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR);
    if (this.maskArr) gl.deleteTexture(this.maskArr);
    this.maskArr = null;
    this.maskLayers = 0;
    this.maskHasHalo = false;
    this.maskSigs = [];
    this.maskHaloScratch?.forEach((tex) => this.freeTex(tex));
    this.maskHaloScratch = null;
    this.maskLutKeys = [];
    for (const c of this.compTex.values()) this.freeTex(c.tex);
    this.compTex.clear();
    this.brushCache.clear();
    for (const t of this.aiRefined.values()) this.freeTex(t);
    this.aiRefined.clear();
    this.aiVersion.clear();
    this.freeTex(this.portraitTex);
    this.portraitTex = null;
    this.portraitDirty = true;
    this.faces = [];
    this.freeTex(this.bokehTex);
    this.bokehTex = null;
    this.freeTex(this.localBokehTex);
    this.localBokehTex = null;
    this.localBokehKey = '';
    this.bokehKey = '';
    this.bokehLayerKey = '';
    this.freeTex(this.glowTex);
    this.glowTex = null;
    this.glowKey = '';
    if (this.gpuKit) {
      this.light.reset(this.gpuKit);
      this.sourceFilter.reset(this.gpuKit);
    }
    this.freeLightBaseTextures();

    this.freeTex(this.frameRawTex);
    this.freeTex(this.airlightTex);
    this.freeTex(this.liveDarkTex);
    this.freeTex(this.liveGlowTmp);
    for (const c of this.liveGuidedOut.values()) this.freeCoef(c);
    this.liveGuidedOut.clear();
    this.frameRawTex = this.airlightTex = this.liveDarkTex = this.liveGlowTmp = null;
    this.airlightBuf = null;
    this.liveMode = false;
    this.lastAirlightAt = 0;
    this.estimateAirlight();
    this.hasImage = true;
  }

  /**
   * 实时帧快速路径：尺寸不变时复用源纹理（texSubImage2D），不画 CPU 源画布，只让依赖源图的缓存失效。
   * 约束：实时模式下不更新 sourceCanvas（CPU 副本）；推流页不调用 samplePixel / sampleSource / autoTone。
   */
  public setFrame(image: TexImageSource | { kind: 'rgba8'; data: Uint8Array }, width: number, height: number): void {
    const gl = this.gl;
    let rawW = Math.max(16, Math.round(width));
    let rawH = Math.max(16, Math.round(height));
    this.origWidth = rawW;
    const scale = Math.min(1, this.maxWorkDim / Math.max(rawW, rawH));
    const w = Math.max(16, Math.round(rawW * scale));
    const h = Math.max(16, Math.round(rawH * scale));
    if (typeof VideoFrame !== 'undefined' && image instanceof VideoFrame) {
      // Import the shared frame through a GPU-backed canvas. Uploading the full
      // VideoFrame directly into an sRGB WebGL texture stalls the 4K stream on D3D11.
      const surface = this.liveFrameSurface ??= new OffscreenCanvas(w, h).getContext('2d');
      if (surface) {
        if (surface.canvas.width !== w || surface.canvas.height !== h) {
          surface.canvas.width = w;
          surface.canvas.height = h;
        }
        surface.globalCompositeOperation = 'copy';
        surface.drawImage(image, 0, 0, w, h);
        image = surface.canvas;
        rawW = w;
        rawH = h;
      }
    }
    const sizeChanged = !this.hasImage || !this.srcTex || this.imageWidth !== w || this.imageHeight !== h;

    this.liveMode = true;
    this.imageWidth = w;
    this.imageHeight = h;

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    if (rawW === w && rawH === h) {
      if (this.frameRawTex) {
        this.freeTex(this.frameRawTex);
        this.frameRawTex = null;
      }
      if (sizeChanged) {
        this.freeTex(this.srcTex);
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        this.uploadFrameTexImage(image, w, h, true);
        gl.generateMipmap(gl.TEXTURE_2D);
        this.setFilter(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
        this.srcTex = { tex, w, h, id: this.texId++ };
      } else {
        gl.bindTexture(gl.TEXTURE_2D, this.srcTex!.tex);
        this.uploadFrameTexImage(image, w, h, false);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    } else {
      // Use a single GPU blit to scale the incoming texture to the live working size.
      if (!this.frameRawTex || this.frameRawTex.w !== rawW || this.frameRawTex.h !== rawH) {
        this.freeTex(this.frameRawTex);
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        this.uploadFrameTexImage(image, rawW, rawH, true);
        this.setFilter(gl.TEXTURE_2D, gl.LINEAR);
        this.frameRawTex = { tex, w: rawW, h: rawH, id: this.texId++ };
      } else {
        gl.bindTexture(gl.TEXTURE_2D, this.frameRawTex.tex);
        this.uploadFrameTexImage(image, rawW, rawH, false);
      }
      if (sizeChanged) {
        this.freeTex(this.srcTex);
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        this.setFilter(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
        this.srcTex = { tex, w, h, id: this.texId++ };
      }
      this.scaleTexture(this.frameRawTex, this.srcTex!);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex!.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }

    this.srcFrameVer++;
    if (sizeChanged) {
      this.resetCachesForNewSize(w, h);
      this.darkRaw = null;
      this.lastAirlightAt = 0;
    } else {
      // 同尺寸：只让依赖源图的缓存失效，不重建 mask ping/pong、LUT、曲线纹理
      this.basesReady = false;
      if (this.skin) {
        this.freeCoef(this.skin);
        this.skin = null;
      }
      this.nrKey = '';
      this.chromaKey = '';
      this.sharpKey = '';
      this.bokehKey = '';
      this.localBokehKey = '';
      this.glowKey = '';
      if (this.gpuKit) {
        this.light.reset(this.gpuKit);
        this.sourceFilter.reset(this.gpuKit);
      }
    }

    this.hasImage = true;
  }

  private isRgbaPixels(
    image: TexImageSource | { kind: 'rgba8'; data: Uint8Array },
  ): image is { kind: 'rgba8'; data: Uint8Array } {
    return typeof image === 'object' && image !== null && 'kind' in image && image.kind === 'rgba8';
  }

  private uploadFrameTexImage(
    image: TexImageSource | { kind: 'rgba8'; data: Uint8Array },
    w: number,
    h: number,
    allocate: boolean,
  ): void {
    const gl = this.gl;
    if (this.isRgbaPixels(image)) {
      if (allocate) gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
      else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
    } else {
      if (allocate) gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
      else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }
  }

  private resetCachesForNewSize(w: number, h: number): void {
    const gl = this.gl;
    this.freeTex(this.packA);
    this.freeTex(this.packB);
    this.packA = this.packB = null;
    this.basesReady = false;
    this.freeCoef(this.skin);
    this.skin = null;
    this.freeCoef(this.nr);
    this.nr = null;
    this.nrKey = '';
    this.freeTex(this.chromaAB);
    this.chromaAB = null;
    this.chromaKey = '';
    this.freeTex(this.sharpTex);
    this.sharpTex = null;
    this.freeTex(this.sharpTmp);
    this.sharpTmp = null;
    this.sharpKey = '';
    for (const set of this.gfScratch.values()) set.forEach((t) => this.freeTex(t));
    this.gfScratch.clear();
    for (const c of this.liveGuidedOut.values()) this.freeCoef(c);
    this.liveGuidedOut.clear();
    this.freeTex(this.liveDarkTex);
    this.liveDarkTex = null;
    this.freeTex(this.liveGlowTmp);
    this.liveGlowTmp = null;

    const ms = Math.min(1, 3072 / Math.max(w, h));
    this.maskW = Math.max(16, Math.round(w * ms));
    this.maskH = Math.max(16, Math.round(h * ms));
    this.freeTex(this.ping);
    this.freeTex(this.pong);
    this.ping = this.makeTex(this.maskW, this.maskH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.pong = this.makeTex(this.maskW, this.maskH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR);
    if (this.maskArr) gl.deleteTexture(this.maskArr);
    this.maskArr = null;
    this.maskLayers = 0;
    this.maskHasHalo = false;
    this.maskSigs = [];
    this.maskHaloScratch?.forEach((tex) => this.freeTex(tex));
    this.maskHaloScratch = null;
    this.maskLutKeys = [];
    for (const c of this.compTex.values()) this.freeTex(c.tex);
    this.compTex.clear();
    this.brushCache.clear();
    for (const t of this.aiRefined.values()) this.freeTex(t);
    this.aiRefined.clear();
    this.aiVersion.clear();
    this.freeTex(this.portraitTex);
    this.portraitTex = null;
    this.portraitDirty = true;
    this.faces = [];
    this.freeTex(this.bokehTex);
    this.bokehTex = null;
    this.freeTex(this.localBokehTex);
    this.localBokehTex = null;
    this.localBokehKey = '';
    this.bokehKey = '';
    this.bokehLayerKey = '';
    this.freeTex(this.glowTex);
    this.glowTex = null;
    this.glowKey = '';
    if (this.gpuKit) {
      this.light.reset(this.gpuKit);
      this.sourceFilter.reset(this.gpuKit);
    }
    this.freeLightBaseTextures();
  }

  /* ============================ 导向滤波 ============================ */

  private scratch(wl: number, hl: number): Tex[] {
    const key = `${wl}x${hl}`;
    let set = this.gfScratch.get(key);
    if (!set) {
      const gl = this.gl;
      set = [0, 1, 2, 3].map(() => this.makeTex(wl, hl, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST));
      set.push(...[0, 1].map(() => this.makeTex(wl, hl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR)));
      this.gfScratch.set(key, set);
      if (this.gfScratch.size > 6) {
        const first = this.gfScratch.keys().next().value as string;
        this.gfScratch.get(first)!.forEach((t) => this.freeTex(t));
        this.gfScratch.delete(first);
      }
    }
    return set;
  }

  private blur2(a: Tex, b: Tex, oa: Tex, ob: Tex, sigma: number, horizontal: boolean) {
    const p = this.progs.blur2;
    this.pass(p, [oa, ob], oa.w, oa.h, () => {
      this.bindTex(p, 'u_t0', a.tex, 0);
      this.bindTex(p, 'u_t1', b.tex, 1);
      this.gl.uniform2f(p.loc('u_dir'), horizontal ? 1 / a.w : 0, horizontal ? 0 : 1 / a.h);
      this.gl.uniform1f(p.loc('u_sigma'), Math.max(0.3, sigma));
      this.gl.uniform1i(p.loc('u_radius'), Math.min(48, Math.ceil(sigma * 3)));
    });
  }

  /**
   * 快速导向滤波 (He et al.)：在低分辨率计算线性系数 A,B（返回值），
   * 使用时在任意分辨率求 q = A·I + B，边缘始终贴合全分辨率引导图 → 无光晕、无重影、缩放不糊。
   * @param r 半径（以 refW×refH 网格的像素计）
   */
  private guided(o: {
    mode: 0 | 1 | 2 | 3;
    r: number;
    eps: number;
    refW: number;
    refH: number;
    pTex?: Tex;
    minS?: number;
    reuseKey?: string;
  }): GfCoef {
    const gl = this.gl;
    const src = this.srcTex!;
    const s = Math.max(o.minS ?? 2, o.r / 3);
    const wl = Math.max(4, Math.ceil(o.refW / s));
    const hl = Math.max(4, Math.ceil(o.refH / s));
    const sigma = o.r / s;
    const [m0, m1, n0, n1, t0, t1] = this.scratch(wl, hl);
    let A: Tex;
    let B: Tex;
    if (o.reuseKey) {
      let cached = this.liveGuidedOut.get(o.reuseKey);
      if (!cached || cached.A.w !== wl || cached.A.h !== hl) {
        this.freeCoef(cached ?? null);
        cached = {
          A: this.makeTex(wl, hl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR),
          B: this.makeTex(wl, hl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR),
        };
        this.liveGuidedOut.set(o.reuseKey, cached);
      }
      A = cached.A;
      B = cached.B;
    } else {
      A = this.makeTex(wl, hl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
      B = this.makeTex(wl, hl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    }
    const lodP = Math.max(0, Math.log2(src.w / wl));

    const prep = this.progs.prep;
    this.pass(prep, [m0, m1], wl, hl, () => {
      this.bindTex(prep, 'u_src', src.tex, 0);
      this.bindTex(prep, 'u_p', (o.pTex ?? this.dummy2D).tex, 1);
      gl.uniform1f(prep.loc('u_lod'), lodP);
      gl.uniform1i(prep.loc('u_mode'), o.mode);
    });
    this.blur2(m0, m1, n0, n1, sigma, true);
    this.blur2(n0, n1, m0, m1, sigma, false);
    const coef = this.progs.coef;
    this.pass(coef, [t0, t1], wl, hl, () => {
      this.bindTex(coef, 'u_m0', m0.tex, 0);
      this.bindTex(coef, 'u_m1', m1.tex, 1);
      gl.uniform1f(coef.loc('u_eps'), o.eps);
    });
    this.blur2(t0, t1, n0, n1, sigma, true);
    this.blur2(n0, n1, A, B, sigma, false);
    return { A, B };
  }

  /** 把系数 A/B（或其 rg）写入目标纹理的指定通道 */
  private copyChannel(src: Tex, dst: Tex, channel: number) {
    const cm: [boolean, boolean, boolean, boolean] = [channel === 0, channel === 1, channel === 2, channel === 3];
    const cp = this.progs.copy;
    this.pass(
      cp,
      [dst],
      dst.w,
      dst.h,
      () => {
        this.bindTex(cp, 'u_t0', src.tex, 0);
        this.bindTex(cp, 'u_t1', src.tex, 1);
        this.gl.uniform1i(cp.loc('u_mode'), 0);
      },
      { colorMask: cm }
    );
  }

  private get longEdge() {
    return Math.max(this.imageWidth, this.imageHeight);
  }

  /** 大气光估计 + 暗通道（CPU, 低分辨率） */
  private estimateAirlight() {
    const L = 384;
    const sc = Math.min(1, L / Math.max(this.imageWidth, this.imageHeight));
    const w = Math.max(8, Math.round(this.imageWidth * sc));
    const h = Math.max(8, Math.round(this.imageHeight * sc));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.sourceCanvas, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    this.computeAirlightFromPixels(px, w, h, true);
  }

  /** 实时帧用的 GPU 低分辨率回读大气光估计（不依赖 sourceCanvas；最多每 500ms 一次） */
  private estimateAirlightFromGpu() {
    if (!this.srcTex) return;
    const gl = this.gl;
    const L = 384;
    const sc = Math.min(1, L / Math.max(this.imageWidth, this.imageHeight));
    const w = Math.max(8, Math.round(this.imageWidth * sc));
    const h = Math.max(8, Math.round(this.imageHeight * sc));
    if (!this.airlightTex || this.airlightTex.w !== w || this.airlightTex.h !== h) {
      this.freeTex(this.airlightTex);
      this.airlightTex = this.makeTex(w, h, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
      this.airlightBuf = new Uint8Array(w * h * 4);
    }
    const pr = this.progs.present;
    this.pass(pr, [this.airlightTex], w, h, () => {
      this.bindTex(pr, 'u_img', this.srcTex!.tex, 0);
      gl.uniform1i(pr.loc('u_flipY'), 0);
      gl.uniform1i(pr.loc('u_ss'), 1);
    });
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.airlightBuf!);
    this.computeAirlightFromPixels(this.airlightBuf!, w, h, true);
    this.lastAirlightAt = performance.now();
  }

  private computeAirlightFromPixels(px: ArrayLike<number>, w: number, h: number, srgbInput: boolean) {
    const n = w * h;
    const lin = new Float32Array(n * 3);
    const lut = new Float32Array(256);
    for (let i = 0; i < 256; i++) lut[i] = srgbInput ? srgbToLinear(i / 255) : i / 255;
    const minc = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = lut[px[i * 4]];
      const g = lut[px[i * 4 + 1]];
      const b = lut[px[i * 4 + 2]];
      lin[i * 3] = r;
      lin[i * 3 + 1] = g;
      lin[i * 3 + 2] = b;
      minc[i] = Math.min(r, g, b);
    }
    const rad = 4;
    const minFilter = (src: Float32Array) => {
      const tmp = new Float32Array(n);
      const out = new Float32Array(n);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let m = 1e9;
          for (let k = -rad; k <= rad; k++) m = Math.min(m, src[y * w + Math.min(w - 1, Math.max(0, x + k))]);
          tmp[y * w + x] = m;
        }
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let m = 1e9;
          for (let k = -rad; k <= rad; k++) m = Math.min(m, tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x]);
          out[y * w + x] = m;
        }
      return out;
    };
    const dark0 = minFilter(minc);
    const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => dark0[b] - dark0[a]);
    const top = Math.max(1, Math.floor(n * 0.002));
    let ar = 0,
      ag = 0,
      ab = 0;
    for (let i = 0; i < top; i++) {
      const k = idx[i];
      ar += lin[k * 3];
      ag += lin[k * 3 + 1];
      ab += lin[k * 3 + 2];
    }
    const A: [number, number, number] = [
      Math.min(1, Math.max(0.45, ar / top)),
      Math.min(1, Math.max(0.45, ag / top)),
      Math.min(1, Math.max(0.45, ab / top)),
    ];
    this.airlight = A;
    const norm = new Float32Array(n);
    for (let i = 0; i < n; i++) norm[i] = Math.min(lin[i * 3] / A[0], lin[i * 3 + 1] / A[1], lin[i * 3 + 2] / A[2]);
    const dark = minFilter(norm);
    const data = new Uint8Array(n);
    for (let i = 0; i < n; i++) data[i] = Math.max(0, Math.min(255, Math.round(dark[i] * 255)));
    this.darkRaw = { data, width: w, height: h };
  }

  private ensureBases() {
    if (this.basesReady) return;
    const gl = this.gl;
    const W = this.imageWidth;
    const H = this.imageHeight;
    const L = this.longEdge;
    const ref = { refW: W, refH: H };
    const reuse = this.liveMode;
    const tone = this.guided({ mode: 0, r: 0.03 * L, eps: 0.14, ...ref, reuseKey: reuse ? 'tone' : undefined });
    const clar = this.guided({ mode: 0, r: 0.011 * L, eps: 0.05, ...ref, reuseKey: reuse ? 'clar' : undefined });
    const tex = this.guided({ mode: 0, r: Math.max(2.5, 0.0022 * L), eps: 0.012, ...ref, reuseKey: reuse ? 'tex' : undefined });
    let dark: GfCoef | null = null;
    if (this.darkRaw) {
      const d = this.darkRaw;
      let dt: Tex;
      if (reuse) {
        if (!this.liveDarkTex || this.liveDarkTex.w !== d.width || this.liveDarkTex.h !== d.height) {
          this.freeTex(this.liveDarkTex);
          this.liveDarkTex = this.makeTex(d.width, d.height, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR, d.data);
        } else {
          gl.bindTexture(gl.TEXTURE_2D, this.liveDarkTex.tex);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, d.width, d.height, gl.RED, gl.UNSIGNED_BYTE, d.data);
        }
        dt = this.liveDarkTex;
      } else {
        dt = this.makeTex(d.width, d.height, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR, d.data);
      }
      dark = this.guided({ mode: 3, r: 0.02 * L, eps: 0.002, pTex: dt, ...ref, reuseKey: reuse ? 'dark' : undefined });
      if (!reuse) this.freeTex(dt);
    }
    // 打包到纹理系数网格（最细的那一级；实时帧同尺寸时复用避免每帧重建纹理）
    const pw = tex.A.w;
    const ph = tex.A.h;
    if (!this.packA || this.packA.w !== pw || this.packA.h !== ph) {
      this.freeTex(this.packA);
      this.packA = this.makeTex(pw, ph, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    }
    if (!this.packB || this.packB.w !== pw || this.packB.h !== ph) {
      this.freeTex(this.packB);
      this.packB = this.makeTex(pw, ph, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    }
    [tone, clar, tex, dark].forEach((c, ch) => {
      if (!c) return;
      this.copyChannel(c.A, this.packA!, ch);
      this.copyChannel(c.B, this.packB!, ch);
    });
    if (!reuse) [tone, clar, tex, dark].forEach((c) => this.freeCoef(c));
    this.basesReady = true;
  }

  private ensureSkin() {
    if (this.skin) return;
    this.skin = this.guided({ mode: 1, r: 0.0065 * this.longEdge, eps: 0.0035, refW: this.imageWidth, refH: this.imageHeight });
  }

  private ensureNr(amount: number, detail: number) {
    const key = `${amount.toFixed(2)}|${detail.toFixed(2)}`;
    if (this.nr && this.nrKey === key) return;
    this.freeCoef(this.nr);
    const pxScale = Math.max(1, this.longEdge / 3000);
    const r = (2 + amount * 4) * pxScale;
    const eps = (0.00025 + amount * amount * 0.0045) * (1 - detail * 0.85);
    this.nr = this.guided({ mode: 1, r, eps, refW: this.imageWidth, refH: this.imageHeight });
    this.nrKey = key;
  }

  private ensureChroma(amount: number) {
    const key = amount.toFixed(2);
    if (this.chromaAB && this.chromaKey === key) return;
    const gl = this.gl;
    const r = (0.002 + amount * 0.008) * this.longEdge;
    const c = this.guided({ mode: 2, r, eps: 0.0015 + amount * 0.004, refW: this.imageWidth, refH: this.imageHeight });
    this.freeTex(this.chromaAB);
    this.chromaAB = this.makeTex(c.A.w, c.A.h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    const cp = this.progs.copy;
    this.pass(cp, [this.chromaAB], c.A.w, c.A.h, () => {
      this.bindTex(cp, 'u_t0', c.A.tex, 0);
      this.bindTex(cp, 'u_t1', c.B.tex, 1);
      gl.uniform1i(cp.loc('u_mode'), 1);
    });
    this.freeCoef(c);
    this.chromaKey = key;
  }

  private ensureSharp(radiusOrigPx: number) {
    const sigma = Math.max(0.6, radiusOrigPx * (this.imageWidth / Math.max(1, this.origWidth)));
    const key = sigma.toFixed(3);
    if (this.sharpTex && this.sharpKey === key) return;
    const gl = this.gl;
    const W = this.imageWidth;
    const H = this.imageHeight;
    if (!this.sharpTex) this.sharpTex = this.makeTex(W, H, gl.R16F, gl.RED, gl.HALF_FLOAT, gl.LINEAR);
    if (!this.sharpTmp) this.sharpTmp = this.makeTex(W, H, gl.R16F, gl.RED, gl.HALF_FLOAT, gl.LINEAR);
    const setMin = (t: Tex, f: number) => {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    };
    setMin(this.sharpTex, gl.LINEAR);
    setMin(this.sharpTmp, gl.LINEAR);
    const lp = this.progs.luma;
    this.pass(lp, [this.sharpTmp], W, H, () => this.bindTex(lp, 'u_src', this.srcTex!.tex, 0));
    const b = this.progs.blur1;
    const run = (inp: Tex, out: Tex, hor: boolean) =>
      this.pass(b, [out], W, H, () => {
        this.bindTex(b, 'u_t0', inp.tex, 0);
        gl.uniform2f(b.loc('u_dir'), hor ? 1 / W : 0, hor ? 0 : 1 / H);
        gl.uniform1f(b.loc('u_sigma'), sigma);
        gl.uniform1i(b.loc('u_radius'), Math.min(48, Math.ceil(sigma * 3)));
      });
    run(this.sharpTmp, this.sharpTex, true);
    run(this.sharpTex, this.sharpTmp, false);
    [this.sharpTex, this.sharpTmp] = [this.sharpTmp, this.sharpTex];
    setMin(this.sharpTex, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.sharpKey = key;
  }

  /* ============================ 背景虚化 / 光晕 ============================ */

  /**
   * 生成低分辨率模糊纹理。sigmaFrac = 模糊半径（相对长边）。
   * 分辨率随半径自动降低，使单次可分离高斯的半径保持在 16 像素以内。
   */
  private blurredSource(mode: 0 | 1 | 2, sigmaFrac: number, maxRes: number, mask: Tex | null): Tex {
    const gl = this.gl;
    const L = this.longEdge;
    const res = Math.max(96, Math.min(maxRes, Math.round(14 / Math.max(1e-4, sigmaFrac))));
    const sc = Math.min(1, res / L);
    const w = Math.max(8, Math.round(this.imageWidth * sc));
    const h = Math.max(8, Math.round(this.imageHeight * sc));
    const a = this.makeTex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    const b = this.makeTex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    const fd = this.progs.fxdown;
    this.pass(fd, [a], w, h, () => {
      this.bindTex(fd, 'u_src', this.srcTex!.tex, 0);
      this.bindTex(fd, 'u_mask', (mask ?? this.dummy2D).tex, 1);
      gl.uniform1f(fd.loc('u_lod'), Math.max(0, Math.log2(1 / sc)));
      gl.uniform1i(fd.loc('u_mode'), mode);
    });
    const sigma = Math.max(0.6, sigmaFrac * Math.max(w, h));
    const bl = this.progs.blur1;
    const run = (inp: Tex, out: Tex, hor: boolean) =>
      this.pass(bl, [out], w, h, () => {
        this.bindTex(bl, 'u_t0', inp.tex, 0);
        gl.uniform2f(bl.loc('u_dir'), hor ? 1 / w : 0, hor ? 0 : 1 / h);
        gl.uniform1f(bl.loc('u_sigma'), sigma);
        gl.uniform1i(bl.loc('u_radius'), Math.min(48, Math.ceil(sigma * 3)));
      });
    run(a, b, true);
    run(b, a, false);
    this.freeTex(b);
    return a;
  }

  private ensureBokeh(amount: number, shape: DevelopParams['bokehShape'] = 'circle', highlights = 0, crop?: DevelopParams['crop'], ignoreCrop?: boolean): boolean {
    const subject = this.aiRefined.get('subject');
    if (!subject) return false;
    const shapedOn = highlights > 0.005;
    const orientKey = shapedOn && shape !== 'circle' && crop
      ? `${crop.rotate90}|${crop.flipH ? 1 : 0}|${crop.flipV ? 1 : 0}|${crop.straighten.toFixed(1)}|${ignoreCrop ? 1 : 0}` : '';
    const key = `${amount.toFixed(3)}|${this.aiVersion.get('subject') ?? 0}` + (shapedOn ? `|${shape}|${highlights.toFixed(3)}|${orientKey}` : '');
    if (this.bokehTex && this.bokehKey === key) return true;
    this.freeTex(this.bokehTex);
    const radiusFrac = 0.004 + amount * 0.045;
    let tex = this.blurredSource(0, radiusFrac, 1024, subject);
    if (shapedOn) {
      const shaped = applyShapedBokeh(this.kit(), tex, subject, {
        shape, highlights, radiusFrac,
        orient: crop ? computeLightOrient(this.imageWidth, this.imageHeight, crop, ignoreCrop) : undefined,
      });
      if (shaped !== tex) { this.freeTex(tex); tex = shaped; }
    }
    this.bokehTex = tex;
    this.bokehKey = key;
    return true;
  }

  /** Local blur uses the same weighted linear-light source as global bokeh.
   * Feather affects only blur coverage; the original mask still drives all color edits.
   */
  private ensureLocalBokeh(masks: MaskLayer[], k: number, global: boolean): boolean {
    const list = masks.filter(m => localBlurValue(m.adjustments.blur) * k > 0.5 && m.amount > 0);
    if (!list.length) {
      this.freeTex(this.localBokehTex); this.localBokehTex = null; this.localBokehKey = '';
      return false;
    }
    const key = JSON.stringify([global ? this.bokehKey : '', k, ...list.map(m => [m.id, this.maskSignature(m), m.amount, localBlurValue(m.adjustments.blur), localBlurValue(m.adjustments.blurFeather)])]);
    if (this.localBokehTex && key === this.localBokehKey) return true;
    const gl = this.gl;
    const scale = Math.min(1, 1536 / Math.max(this.maskW, this.maskH));
    const w = Math.max(8, Math.round(this.maskW * scale)), h = Math.max(8, Math.round(this.maskH * scale));
    const make = (width = w, height = h) => this.makeTex(width, height, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    let accumulated = make(), next = make();
    const mask = make(this.maskW, this.maskH);
    // Feather at a bounded resolution so large images retain the same relative softness.
    const fs = Math.min(1, 512 / Math.max(w, h));
    const soft = make(Math.max(8, Math.round(w * fs)), Math.max(8, Math.round(h * fs)));
    const temp = make(soft.w, soft.h);
    const p = this.progs.maskBlurComposite;
    let first = true;
    const composite = (blur: Tex, coverage: Tex, amount: number, inverse: boolean) => {
      this.pass(p, [next], w, h, () => {
        this.bindTex(p, 'u_previous', first ? this.dummy2D.tex : accumulated.tex, 0);
        this.bindTex(p, 'u_blur', blur.tex, 1);
        this.bindTex(p, 'u_coverage', coverage.tex, 2);
        gl.uniform1f(p.loc('u_amount'), amount);
        gl.uniform1i(p.loc('u_inverse'), inverse ? 1 : 0);
      });
      [accumulated, next] = [next, accumulated]; first = false;
    };
    try {
      if (global) composite(this.bokehTex!, this.aiRefined.get('subject')!, 1, true);
      for (const m of list) {
        this.foldComponents(m.components, m.inverted, [mask]);
        const amount = Math.min(1, localBlurValue(m.adjustments.blur) / 100 * k);
        const blur = this.blurredSource(2, 0.004 + amount * 0.045, 1024, mask);
        try {
          const feather = localBlurValue(m.adjustments.blurFeather) / 100;
          if (feather > 0) {
            const b = this.progs.blur1;
            const sigma = Math.max(0.5, feather * 0.03 * Math.max(soft.w, soft.h));
            const run = (input: Tex, output: Tex, horizontal: boolean) => this.pass(b, [output], output.w, output.h, () => {
              this.bindTex(b, 'u_t0', input.tex, 0);
              gl.uniform2f(b.loc('u_dir'), horizontal ? 1 / soft.w : 0, horizontal ? 0 : 1 / soft.h);
              gl.uniform1f(b.loc('u_sigma'), sigma);
              gl.uniform1i(b.loc('u_radius'), Math.min(48, Math.ceil(sigma * 3)));
            });
            run(mask, temp, true); run(temp, soft, false);
          }
          composite(blur, feather > 0 ? soft : mask, Math.max(0, Math.min(1, m.amount / 100)), false);
        } finally { this.freeTex(blur); }
      }
      this.freeTex(this.localBokehTex);
      this.localBokehTex = accumulated; this.localBokehKey = key;
      return true;
    } finally {
      if (this.localBokehTex !== accumulated) this.freeTex(accumulated);
      this.freeTex(next); this.freeTex(mask); this.freeTex(soft); this.freeTex(temp);
    }
  }

  /** 把主体蒙版复制到蒙版数组的指定层，供 develop pass 以全分辨率读取 */
  private ensureBokehLayer(layer: number) {
    const subject = this.aiRefined.get('subject');
    if (!subject || !this.maskArr) return;
    const key = `${layer}|${this.aiVersion.get('subject') ?? 0}`;
    if (this.bokehLayerKey === key) return;
    const p = this.progs.mask;
    this.pass(
      p,
      null,
      this.maskW,
      this.maskH,
      () => {
        this.bindTex(p, 'u_prev', subject.tex, 0);
        this.gl.uniform1i(p.loc('u_type'), 99);
        this.gl.uniform1i(p.loc('u_inv'), 0);
      },
      { layer: { tex: this.maskArr, layer } }
    );
    this.bokehLayerKey = key;
  }

  private ensureGlow(size: number) {
    const key = size.toFixed(3);
    if (this.glowTex && this.glowKey === key) return;
    if (this.liveMode) {
      const gl = this.gl;
      const sigmaFrac = 0.008 + size * 0.05;
      const L = this.longEdge;
      const res = Math.max(96, Math.min(512, Math.round(14 / Math.max(1e-4, sigmaFrac))));
      const sc = Math.min(1, res / L);
      const w = Math.max(8, Math.round(this.imageWidth * sc));
      const h = Math.max(8, Math.round(this.imageHeight * sc));
      if (!this.glowTex || this.glowTex.w !== w || this.glowTex.h !== h) {
        this.freeTex(this.glowTex);
        this.glowTex = this.makeTex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
      }
      if (!this.liveGlowTmp || this.liveGlowTmp.w !== w || this.liveGlowTmp.h !== h) {
        this.freeTex(this.liveGlowTmp);
        this.liveGlowTmp = this.makeTex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
      }
      const fd = this.progs.fxdown;
      this.pass(fd, [this.glowTex], w, h, () => {
        this.bindTex(fd, 'u_src', this.srcTex!.tex, 0);
        this.bindTex(fd, 'u_mask', this.dummy2D.tex, 1);
        gl.uniform1f(fd.loc('u_lod'), Math.max(0, Math.log2(1 / sc)));
        gl.uniform1i(fd.loc('u_mode'), 1);
      });
      const sigma = Math.max(0.6, sigmaFrac * Math.max(w, h));
      const bl = this.progs.blur1;
      const run = (inp: Tex, out: Tex, hor: boolean) =>
        this.pass(bl, [out], w, h, () => {
          this.bindTex(bl, 'u_t0', inp.tex, 0);
          gl.uniform2f(bl.loc('u_dir'), hor ? 1 / w : 0, hor ? 0 : 1 / h);
          gl.uniform1f(bl.loc('u_sigma'), sigma);
          gl.uniform1i(bl.loc('u_radius'), Math.min(48, Math.ceil(sigma * 3)));
        });
      run(this.glowTex, this.liveGlowTmp, true);
      run(this.liveGlowTmp, this.glowTex, false);
      this.glowKey = key;
      return;
    }
    this.freeTex(this.glowTex);
    this.glowTex = this.blurredSource(1, 0.008 + size * 0.05, 512, null);
    this.glowKey = key;
  }

  /* ============================ AI 蒙版 ============================ */

  public hasAiMask(kind: AiMaskKind): boolean {
    return this.aiRefined.has(kind);
  }

  /** 设置 AI 原始蒙版：上传 → 导向滤波边缘精修（发丝级） → 缓存 */
  public setAiMask(kind: AiMaskKind, raw: RawMask | null) {
    const gl = this.gl;
    if (!this.hasImage) return;
    const old = this.aiRefined.get(kind);
    if (old) this.freeTex(old);
    this.aiRefined.delete(kind);
    if (raw) {
      const rt = this.makeTex(raw.width, raw.height, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR, raw.data);
      const out = this.makeTex(this.maskW, this.maskH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR);
      const cfg = AI_REFINE[kind];
      if (cfg) {
        const ML = Math.max(this.maskW, this.maskH);
        const c = this.guided({ mode: 3, r: Math.max(2.5, cfg.r * ML), eps: cfg.eps, pTex: rt, refW: this.maskW, refH: this.maskH, minS: 1.5 });
        const res = this.progs.resolve;
        this.pass(res, [out], this.maskW, this.maskH, () => {
          this.bindTex(res, 'u_src', this.srcTex!.tex, 0);
          this.bindTex(res, 'u_A', c.A.tex, 1);
          this.bindTex(res, 'u_B', c.B.tex, 2);
          gl.uniform1f(res.loc('u_lod'), Math.max(0, Math.log2(this.imageWidth / this.maskW)));
          gl.uniform1i(res.loc('u_mode'), 3);
          gl.uniform1i(res.loc('u_clamp01'), 1);
        });
        this.freeCoef(c);
      } else {
        const p = this.progs.mask;
        this.pass(p, [out], this.maskW, this.maskH, () => {
          this.bindTex(p, 'u_prev', rt.tex, 0);
          this.bindTex(p, 'u_compTex', this.dummy2D.tex, 1);
          this.bindTex(p, 'u_src', this.srcTex!.tex, 2);
          gl.uniform1i(p.loc('u_type'), 99);
          gl.uniform1i(p.loc('u_inv'), 0);
        });
      }
      this.freeTex(rt);
      this.aiRefined.set(kind, out);
    }
    this.aiVersion.set(kind, (this.aiVersion.get(kind) ?? 0) + 1);
    this.portraitDirty = true;
  }

  public setFaces(faces: FaceGeometry[]) {
    this.faces = faces;
  }

  private ensurePortrait(): boolean {
    const kinds: AiMaskKind[] = ['faceSkin', 'sclera', 'iris', 'teeth', 'bodySkin'];
    if (!kinds.some((k) => this.aiRefined.has(k))) return false;
    if (!this.portraitDirty && this.portraitTex) return true;
    const gl = this.gl;
    if (!this.portraitTex) {
      this.portraitTex = this.makeTex(this.maskW, this.maskH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    }
    const p = this.progs.pack4;
    this.pass(p, [this.portraitTex], this.maskW, this.maskH, () => {
      kinds.forEach((k, i) => this.bindTex(p, `u_t${i}`, (this.aiRefined.get(k) ?? this.dummy2D).tex, i));
      gl.uniform4f(
        p.loc('u_has'),
        this.aiRefined.has('faceSkin') ? 1 : 0,
        this.aiRefined.has('sclera') ? 1 : 0,
        this.aiRefined.has('iris') ? 1 : 0,
        this.aiRefined.has('teeth') ? 1 : 0
      );
      gl.uniform1f(p.loc('u_has4'), this.aiRefined.has('bodySkin') ? 1 : 0);
    });
    this.portraitDirty = false;
    return true;
  }

  /* ============================ 蒙版合成 ============================ */

  private dabCache = new Map<string, HTMLCanvasElement>();

  private brushRaster(comp: MaskComponent): HTMLCanvasElement {
    return brushRaster(comp, this.maskW, this.maskH, this.brushCache, this.dabCache, document);
  }

  private componentTexture(comp: MaskComponent): Tex | null {
    const gl = this.gl;
    if (comp.type === 'ai') return comp.aiKind ? this.aiRefined.get(comp.aiKind) ?? null : null;
    if (comp.type === 'group') return this.compTex.get(comp.id)?.tex ?? null;
    if (comp.type !== 'brush') return null;
    const key = `${versionOf(comp.strokes)}`;
    let e = this.compTex.get(comp.id);
    if (e && e.key === key) return e.tex;
    const canvas = this.brushRaster(comp);
    if (!e) {
      e = { tex: this.makeTex(this.maskW, this.maskH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR), key };
      this.compTex.set(comp.id, e);
    }
    gl.bindTexture(gl.TEXTURE_2D, e.tex.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, canvas);
    e.key = key;
    return e.tex;
  }

  private compSignature(list: MaskComponent[]): string {
    return list
      .map((c) => {
        const ai = c.type === 'ai' && c.aiKind ? `@${this.aiVersion.get(c.aiKind) ?? 0}` : '';
        const frame = c.type === 'colorRange' || c.type === 'lumRange' ? `#${this.srcFrameVer}` : '';
        const sub = c.type === 'group' ? `[${this.compSignature(c.children ?? [])}]` : '';
        return `${c.id}:${versionOf(c)}${ai}${frame}${sub}`;
      })
      .join(',');
  }

  private maskSignature(m: MaskLayer): string {
    return `${m.inverted ? 1 : 0}|` + this.compSignature(m.components);
  }

  /** 组合形状：先把子组件合成到独立纹理（必须在外层合成开始前完成，因为会占用 ping/pong） */
  private prepareGroups(list: MaskComponent[]) {
    const gl = this.gl;
    for (const c of list) {
      if (c.type !== 'group') continue;
      const children = c.children ?? [];
      const key = this.compSignature(children);
      let e = this.compTex.get(c.id);
      if (e && e.key === key) continue;
      if (!e) {
        e = { tex: this.makeTex(this.maskW, this.maskH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR), key: '' };
        this.compTex.set(c.id, e);
      }
      this.foldComponents(children, false, [e.tex]);
      e.key = key;
    }
  }

  /** 按组件顺序合成蒙版，结果写入 targets 或纹理数组的某一层 */
  private foldComponents(list: MaskComponent[], inverted: boolean, targets: Tex[] | null, layer?: { tex: WebGLTexture; layer: number }) {
    const gl = this.gl;
    const p = this.progs.mask;
    const srcLod = Math.max(0, Math.log2(this.imageWidth / this.maskW) + 0.5);
    this.prepareGroups(list);
    let cur = this.ping!;
    let other = this.pong!;
    this.pass(p, [cur], this.maskW, this.maskH, () => {
      this.bindTex(p, 'u_prev', this.dummy2D.tex, 0);
      gl.uniform1i(p.loc('u_type'), 99);
      gl.uniform1i(p.loc('u_inv'), 0);
    });
    list.forEach((c, ci) => {
      const ctex = this.componentTexture(c);
      const typeNum =
        c.type === 'linear' ? 0 : c.type === 'radial' ? 1 : c.type === 'colorRange' ? 3 : c.type === 'lumRange' ? 4 : 2;
      this.pass(p, [other], this.maskW, this.maskH, () => {
        this.bindTex(p, 'u_prev', cur.tex, 0);
        this.bindTex(p, 'u_compTex', (ctex ?? this.dummy2D).tex, 1);
        this.bindTex(p, 'u_src', this.srcTex!.tex, 2);
        gl.uniform2f(p.loc('u_srcSize'), this.maskW, this.maskH);
        gl.uniform1f(p.loc('u_srcLod'), srcLod);
        gl.uniform1i(p.loc('u_type'), typeNum);
        gl.uniform1i(p.loc('u_mode'), c.mode === 'add' ? 0 : c.mode === 'subtract' ? 1 : 2);
        gl.uniform1i(p.loc('u_first'), ci === 0 ? 1 : 0);
        gl.uniform1i(p.loc('u_inv'), c.inverted ? 1 : 0);
        if (c.type === 'linear') gl.uniform4f(p.loc('u_g0'), c.x1, c.y1, c.x2, c.y2);
        else gl.uniform4f(p.loc('u_g0'), c.cx, c.cy, c.rx, c.ry);
        gl.uniform4f(p.loc('u_g1'), ((c.angle ?? 0) * Math.PI) / 180, (c.feather ?? 50) / 100, 0, 0);
        const samples = this.ubuf.samples;
        samples.fill(0);
        (c.samples ?? []).slice(0, 5).forEach((s, i) => {
          samples.set(linearToOklab(srgbToLinear(s.r), srgbToLinear(s.g), srgbToLinear(s.b)), i * 3);
        });
        gl.uniform3fv(p.loc('u_samples'), samples);
        gl.uniform1i(p.loc('u_sampleCount'), Math.min(5, c.samples?.length ?? 0));
        gl.uniform1f(p.loc('u_tol'), 0.03 + ((c.refine ?? 40) / 100) * 0.3);
        gl.uniform3f(p.loc('u_lum'), c.lumMin ?? 0.5, c.lumMax ?? 1, Math.max(0.002, c.lumFeather ?? 0.15));
      });
      [cur, other] = [other, cur];
    });
    this.pass(
      p,
      targets,
      this.maskW,
      this.maskH,
      () => {
        this.bindTex(p, 'u_prev', cur.tex, 0);
        gl.uniform1i(p.loc('u_type'), 99);
        gl.uniform1i(p.loc('u_inv'), inverted ? 1 : 0);
      },
      layer ? { layer } : {}
    );
  }

  private writeMaskHalo(layer: number, spread: number, array: WebGLTexture, mode: 'holyLight' | 'rim' = 'holyLight') {
    const gl = this.gl;
    if (!this.maskHaloScratch) {
      const scale = Math.min(1, 512 / Math.max(this.maskW, this.maskH));
      const w = Math.max(1, Math.round(this.maskW * scale));
      const h = Math.max(1, Math.round(this.maskH * scale));
      const make = () => this.makeTex(w, h, gl.R16F, gl.RED, gl.HALF_FLOAT, gl.LINEAR);
      this.maskHaloScratch = [make(), make()];
    }
    const [coverage, temp] = this.maskHaloScratch;
    const { w, h } = coverage;
    const down = this.progs.maskHaloDown;
    this.pass(down, [coverage], w, h, () => {
      this.bindTex(down, 'u_masks', array, 0, gl.TEXTURE_2D_ARRAY);
      gl.uniform1f(down.loc('u_layer'), layer);
      gl.uniform2f(down.loc('u_step'), 0.25 / w, 0.25 / h);
    });

    const sigma = mode === 'rim'
      ? Math.max(0.8, (0.002 + spread * 0.018) * Math.max(w, h))
      : Math.max(0.5, (0.0015 + 0.0285 * Math.pow(spread, 1.35)) * Math.max(w, h));
    const blur = this.progs.blur1;
    const run = (input: Tex, output: Tex, dx: number, dy: number) => this.pass(blur, [output], w, h, () => {
      this.bindTex(blur, 'u_t0', input.tex, 0);
      gl.uniform2f(blur.loc('u_dir'), dx, dy);
      gl.uniform1f(blur.loc('u_sigma'), sigma);
      gl.uniform1i(blur.loc('u_radius'), Math.min(48, Math.ceil(sigma * 3)));
    });
    run(coverage, temp, 1 / w, 0);
    run(temp, coverage, 0, 1 / h);

    // Coverage stays in red. The green channel holds the halo/soft mask without a new sampler.
    const copy = this.progs.copy;
    this.pass(copy, null, this.maskW, this.maskH, () => {
      this.bindTex(copy, 'u_t0', coverage.tex, 0);
      gl.uniform1i(copy.loc('u_mode'), 0);
    }, { layer: { tex: array, layer }, colorMask: [false, true, false, false] });
  }

  private updateMasks(masks: MaskLayer[], extraLayers = 0) {
    const gl = this.gl;
    const list = masks.slice(0, MAX_MASKS);
    const halos = list.map((m) => {
      if (m.effect === 'holyLight') return { mode: 'holyLight' as const, spread: (m.effectAmount ?? 50) / 100 };
      if ((m.adjustments.rimAmount ?? 0) > 0.5) return { mode: 'rim' as const, spread: Math.max(0, Math.min(1, (m.adjustments.rimFeather ?? 40) / 100)) };
      return null;
    });
    const withHalo = this.maskHasHalo || halos.some(Boolean);
    const need = Math.max(1, list.length + extraLayers);
    if (!this.maskArr || this.maskLayers < need || withHalo !== this.maskHasHalo) {
      if (this.maskArr) gl.deleteTexture(this.maskArr);
      this.bokehLayerKey = '';
      const layers = Math.min(MAX_MASKS + 1, Math.max(need, this.maskLayers + 2, 2));
      this.maskArr = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.maskArr);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, withHalo ? gl.RG8 : gl.R8, this.maskW, this.maskH, layers, 0,
        withHalo ? gl.RG : gl.RED, gl.UNSIGNED_BYTE, null);
      this.setFilter(gl.TEXTURE_2D_ARRAY, gl.LINEAR);
      this.maskLayers = layers;
      this.maskHasHalo = withHalo;
      this.maskSigs = [];
    }
    list.forEach((m, li) => {
      const h = halos[li];
      const sig = `${h ? `${h.mode}:${h.spread.toFixed(3)}` : 'none'}|${this.maskSignature(m)}`;
      if (this.maskSigs[li] === sig) return;
      if (this.bokehLayerKey.startsWith(`${li}|`)) this.bokehLayerKey = '';
      this.foldComponents(m.components, m.inverted, null, { tex: this.maskArr!, layer: li });
      if (h) this.writeMaskHalo(li, h.spread, this.maskArr!, h.mode);
      this.maskSigs[li] = sig;
    });
    this.maskSigs.length = list.length;
  }

  /** 每个蒙版的独立曲线 LUT 与 HSL/色彩分级参数（不受全局预设浓度影响） */
  private updateMaskExtras(masks: MaskLayer[]) {
    const gl = this.gl;
    const params = this.ubuf.maskParams;
    params.fill(0);
    masks.forEach((m, i) => {
      const a = m.adjustments;
      const row = i * PARAM_TEXELS * 4;
      if (a.hsl) {
        HSL_BANDS.forEach((b, bi) => {
          const ch = a.hsl![b.key];
          if (!ch) return;
          params[row + bi] = ch.hue / 100;
          params[row + 8 + bi] = ch.sat / 100;
          params[row + 16 + bi] = ch.lum / 100;
        });
      }
      const cg = a.colorGrading;
      if (cg) {
        const wheel = (w: { hue: number; sat: number; lum: number } | undefined, mag: number, off: number) => {
          if (!w) return;
          const d = hueToOklabDir(w.hue);
          const s = (w.sat / 100) * mag;
          params[row + off] = d[0] * s;
          params[row + off + 1] = d[1] * s;
          params[row + off + 2] = w.lum / 100;
        };
        wheel(cg.shadows, 0.1, 24);
        wheel(cg.midtones, 0.08, 28);
        wheel(cg.highlights, 0.09, 32);
        wheel(cg.global, 0.06, 36);
        params[row + 35] = (cg.blending ?? 50) / 100;
        params[row + 39] = (cg.balance ?? 0) / 100;
      }
      const hasCurve = !!a.toneCurve && !isIdentityCurve(a.toneCurve);
      params[row + 31] = hasCurve ? 1 : 0;
      if (hasCurve) {
        const key = JSON.stringify(a.toneCurve);
        if (this.maskLutKeys[i] !== key) {
          const lut = buildCurveLUT(a.toneCurve!);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.maskLutTex);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, i, 0, LUT_SIZE, 1, 1, gl.RGBA, gl.FLOAT, lut);
          this.maskLutKeys[i] = key;
        }
      }
    });
    gl.bindTexture(gl.TEXTURE_2D, this.maskParamTex.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, PARAM_TEXELS, MAX_MASKS, 0, gl.RGBA, gl.FLOAT, params);
  }

  /* ============================ 渲染 ============================ */

  public getOutputSize(params: DevelopParams, ignoreCrop = false) {
    return outputSize(this.imageWidth, this.imageHeight, params.crop, ignoreCrop);
  }

  /** 准备所有依赖纹理并返回 develop pass 的 uniform 设置函数 */
  private prepare(params: DevelopParams, options: RenderOptions, bake?: BakeGrid) {
    const P = this.developParams(params, bake);
    const k = (P.presetIntensity ?? 100) / 100;
    const enabledMasks = P.masks.slice(0, MAX_MASKS).filter((m) => m && m.enabled && m.components.length > 0 && componentsAvailable(m.components));
    const imageCaches = this.prepareImageCaches(P, enabledMasks, bake);
    const maskCaches = this.prepareMaskCaches(P, enabledMasks, k, options, bake);
    const colorTextures = this.prepareColorTextures(P, bake);
    const geometry = this.prepareGeometry(P, options, bake);
    const liquify = this.prepareLiquify(P, k, bake);
    const quality = bake || options.bypass ? { antialias: 0, deband: 0 } : qualityPlan(P);
    const condSrc = !bake && !options.bypass && (quality.antialias > 0 || quality.deband > 0 || this.gpuKit)
      ? this.sourceFilter.prepare(this.kit(), quality.antialias, quality.deband)
      : null;
    const lightActive = this.prepareLight(P, options, k, bake);
    const setup = this.developUniforms(
      P, options, bake, k, enabledMasks, imageCaches, maskCaches, colorTextures, geometry, liquify,
      condSrc, !bake && quality.deband > 0, lightActive,
    );
    return { setup, out: geometry.out, P, geometry, liquify, lightActive, hasCondSrc: condSrc !== null };
  }

  private prepareLight(P: DevelopParams, options: RenderOptions, k: number, bake?: BakeGrid): boolean {
    if (bake) return false;
    const plan = planLight(P, k, { hasSubject: modelInstalled('subject') && this.aiRefined.has('subject') });
    if (!plan.active) {
      if (this.gpuKit) this.light.prepare(this.gpuKit, plan);
      this.freeLightBaseTextures();
      return false;
    }
    plan.lightSrc = applyLensDistortion(
      outputToSource(plan.light, this.imageWidth, this.imageHeight, P.crop, options.ignoreCrop),
      this.imageWidth, this.imageHeight, P.lensDistortion,
    );
    plan.orient = computeLightOrient(this.imageWidth, this.imageHeight, P.crop, options.ignoreCrop);
    const active = this.light.prepare(this.kit(), plan);
    if (!active) this.freeLightBaseTextures();
    return active;
  }

  private developParams(params: DevelopParams, bake?: BakeGrid): DevelopParams {
    return bake ? {
      ...createDefaultParams(),
      temp: params.temp,
      tint: params.tint,
      exposure: params.exposure,
      contrast: params.contrast,
      highlights: params.highlights,
      shadows: params.shadows,
      whites: params.whites,
      blacks: params.blacks,
      toneCurve: params.toneCurve,
      hsl: params.hsl,
      vibrance: params.vibrance,
      saturation: params.saturation,
      colorGrading: params.colorGrading,
      lut: params.lut,
      presetIntensity: params.presetIntensity,
    } : params;
  }

  private prepareImageCaches(P: DevelopParams, enabledMasks: MaskLayer[], bake?: BakeGrid) {
    const anyLocal = (f: (m: MaskLayer) => number) => enabledMasks.some((m) => Math.abs(f(m) || 0) > 0.01);
    const needBases = !bake && (
      [P.highlights, P.shadows, P.clarity, P.texture, P.dehaze].some((v) => Math.abs(v) > 0.01) ||
      anyLocal((m) => m.adjustments.highlights) ||
      anyLocal((m) => m.adjustments.shadows) ||
      anyLocal((m) => m.adjustments.clarity) ||
      anyLocal((m) => m.adjustments.texture) ||
      anyLocal((m) => m.adjustments.dehaze));
    if (this.liveMode && !bake && (Math.abs(P.dehaze) > 0.01 || anyLocal((m) => m.adjustments.dehaze))) {
      if (!this.darkRaw || performance.now() - this.lastAirlightAt >= 500) {
        this.estimateAirlightFromGpu();
        this.basesReady = false;
      }
    }
    if (needBases) this.ensureBases();

    const hasPortrait = !bake && this.ensurePortrait();
    const needSkin = P.skinSmooth > 0.5 || P.skinUnify > 0.5 || anyLocal((m) => m.adjustments.skinSmooth) || anyLocal((m) => m.adjustments.skinUnify || 0);
    if (needSkin) this.ensureSkin();

    const localNoise = Math.max(0, ...enabledMasks.map((m) => (m.adjustments.noise || 0) / 100));
    const nrAmount = Math.max(P.noiseLuminance / 100, localNoise);
    if (nrAmount > 0.005) this.ensureNr(nrAmount, (P.noiseLumDetail ?? 50) / 100);
    const localChroma = Math.max(0, ...enabledMasks.map((m) => (m.adjustments.noiseColor || 0) / 100));
    const chromaAmount = Math.max(P.noiseColor / 100, localChroma);
    if (chromaAmount > 0.005) this.ensureChroma(chromaAmount);
    const needSharp = P.sharpenAmount > 0.5 || needSkin || P.eyeBrighten > 0.5 || anyLocal((m) => m.adjustments.sharpness);
    if (needSharp) this.ensureSharp(P.sharpenRadius ?? 1);

    return { needBases, hasPortrait, needSkin, nrAmount, chromaAmount, needSharp };
  }

  private prepareMaskCaches(P: DevelopParams, enabledMasks: MaskLayer[], k: number, options: RenderOptions, bake?: BakeGrid) {
    const bgAmt = modelInstalled('subject') ? Math.min(1, ((P.bgBlur ?? 0) / 100) * k) : 0;
    const bokehHi = ((P.bokehHighlights ?? 0) / 100) * k;
    const useBokeh = bgAmt > 0.005 && this.ensureBokeh(bgAmt, P.bokehShape ?? 'circle', bokehHi, P.crop, options.ignoreCrop);
    const bokehLayer = useBokeh ? enabledMasks.length : -1;
    if (enabledMasks.length || useBokeh) this.updateMasks(enabledMasks, useBokeh ? 1 : 0);
    if (enabledMasks.length) this.updateMaskExtras(enabledMasks);
    if (useBokeh) this.ensureBokehLayer(bokehLayer);
    const useLocalBokeh = !bake && this.ensureLocalBokeh(enabledMasks, k, useBokeh);
    const glowSoft = ((P.glowSoft ?? 0) / 100) * k;
    const glowBloom = ((P.glowBloom ?? 0) / 100) * k;
    const anyLocalGlow = enabledMasks.some((m) => (m.adjustments.glowSoft ?? 0) > 0.5 || (m.adjustments.glowBloom ?? 0) > 0.5);
    const useGlow = glowSoft > 0.005 || glowBloom > 0.005 || anyLocalGlow;
    if (useGlow) this.ensureGlow((P.glowSize ?? 50) / 100);

    return { useBokeh, bokehLayer, useLocalBokeh, useGlow, glowSoft, glowBloom };
  }

  private prepareColorTextures(P: DevelopParams, bake?: BakeGrid) {
    const useCurve = !isIdentityCurve(P.toneCurve);
    if (useCurve && !bake) {
      const key = JSON.stringify(P.toneCurve);
      if (key !== this.lutKey) {
        this.uploadGlobalCurve(this.maskLutTex, P.toneCurve);
        this.lutKey = key;
      }
    }

    const lutId = P.lut?.id;
    const lut = lutId ? this.lutTextures.get(lutId) : undefined;
    if (lutId && lut && !bake) {
      this.lutTextures.delete(lutId);
      this.lutTextures.set(lutId, lut);
    }

    return { useCurve, lut };
  }

  private prepareGeometry(P: DevelopParams, options: RenderOptions, bake?: BakeGrid) {
    const srcW = bake ? 1 : this.imageWidth;
    const srcH = bake ? 1 : this.imageHeight;
    const geo = computeGeometry(srcW, srcH, P.crop);
    const crop = options.ignoreCrop ? { x: 0, y: 0, w: 1, h: 1 } : P.crop;
    const out = bake ? { w: bake.cols * bake.size, h: bake.rows * bake.size } : outputSize(srcW, srcH, P.crop, options.ignoreCrop);

    return { srcW, srcH, geo, crop, out };
  }

  private prepareLiquify(P: DevelopParams, k: number, bake?: BakeGrid) {
    const liq: number[] = [];
    let liqR = 1;
    if (P.faceSlim > 0.5 && this.faces.length) {
      const amt = (P.faceSlim / 100) * k;
      const jaw = [93, 58, 136, 149, 148, 152, 377, 378, 365, 288, 323];
      for (const f of this.faces.slice(0, 2)) {
        const lm = f.landmarks;
        if (lm.length < 400) continue;
        const ctr = lm[1] ?? lm[4];
        const left = lm[234];
        const right = lm[454];
        const faceW = Math.hypot((right.x - left.x) * this.imageWidth, (right.y - left.y) * this.imageHeight);
        liqR = Math.max(liqR, faceW * 0.2);
        for (const idx of jaw) {
          const p = lm[idx];
          if (!p) continue;
          const px = p.x * this.imageWidth;
          const py = p.y * this.imageHeight;
          liq.push(px, py, (ctr.x * this.imageWidth - px) * 0.075 * amt, (ctr.y * this.imageHeight - py) * 0.05 * amt);
        }
      }
    }

    if (!bake) this.overlayLiquify = { values: liq, radius: liqR };
    return { liq, liqR };
  }

  private geometryUniforms(
    p: Prog,
    view: { x: number; y: number; w: number; h: number },
    P: DevelopParams,
    options: RenderOptions,
    { srcW, srcH, geo, crop, out }: ReturnType<WebGLPhotoEngine['prepareGeometry']>,
    { liq, liqR }: ReturnType<WebGLPhotoEngine['prepareLiquify']>,
  ) {
    const gl = this.gl;
    gl.uniform4f(p.loc('u_view'), view.x, view.y, view.w, view.h);
    gl.uniform2f(p.loc('u_srcSize'), srcW, srcH);
    gl.uniform2f(p.loc('u_outSize'), out.w, out.h);
    gl.uniform4f(p.loc('u_crop'), crop.x, crop.y, crop.w, crop.h);
    gl.uniform2f(p.loc('u_orientSize'), geo.orientedW, geo.orientedH);
    gl.uniform1f(p.loc('u_theta'), geo.theta);
    // 裁剪模式与 canvas 空间裁剪均不额外放大，直接以裁剪框表示最终范围
    gl.uniform1f(p.loc('u_kStraight'), effectiveCropScale(geo, P.crop, options.ignoreCrop));
    gl.uniform1i(p.loc('u_rot90'), P.crop.rotate90);
    gl.uniform2f(p.loc('u_flip'), P.crop.flipH ? 1 : 0, P.crop.flipV ? 1 : 0);
    gl.uniform1f(p.loc('u_lensK'), (P.lensDistortion / 100) * 0.3);
    gl.uniform4fv(p.loc('u_liq'), this.fillLiquify(liq));
    gl.uniform1i(p.loc('u_liqCount'), Math.min(MAX_LIQUIFY, liq.length / 4));
    gl.uniform1f(p.loc('u_liqR'), liqR);
  }

  private developUniforms(
    P: DevelopParams, options: RenderOptions, bake: BakeGrid | undefined, k: number, enabledMasks: MaskLayer[],
    { needBases, hasPortrait, needSkin, nrAmount, chromaAmount, needSharp }: ReturnType<WebGLPhotoEngine['prepareImageCaches']>,
    { useBokeh, bokehLayer, useLocalBokeh, useGlow, glowSoft, glowBloom }: ReturnType<WebGLPhotoEngine['prepareMaskCaches']>,
    { useCurve, lut }: ReturnType<WebGLPhotoEngine['prepareColorTextures']>,
    geometry: ReturnType<WebGLPhotoEngine['prepareGeometry']>,
    liquify: ReturnType<WebGLPhotoEngine['prepareLiquify']>,
    condSrc: { tex: GpuTex; srgbEncoded: boolean } | null,
    tpdf: boolean,
    lightActive: boolean,
  ) {
    const gl = this.gl;
    const p = this.progs.develop;
    const { out } = geometry;
    return (view: { x: number; y: number; w: number; h: number }, lod: number, display: boolean) => {
      const u1 = (n: string, v: number) => gl.uniform1f(p.loc(n), v);
      const i1 = (n: string, v: number) => gl.uniform1i(p.loc(n), v);
      const d = this.dummy2D.tex;
      this.bindTex(p, 'u_src', bake ? d : (condSrc?.tex ?? this.srcTex!).tex, 0);
      this.bindTex(p, 'u_packA', needBases && this.packA ? this.packA.tex : d, 1);
      this.bindTex(p, 'u_packB', needBases && this.packB ? this.packB.tex : d, 2);
      this.bindTex(p, 'u_skinA', needSkin && this.skin ? this.skin.A.tex : d, 3);
      this.bindTex(p, 'u_skinB', needSkin && this.skin ? this.skin.B.tex : d, 4);
      this.bindTex(p, 'u_nrA', nrAmount > 0.005 && this.nr ? this.nr.A.tex : d, 5);
      this.bindTex(p, 'u_nrB', nrAmount > 0.005 && this.nr ? this.nr.B.tex : d, 6);
      this.bindTex(p, 'u_chromaAB', chromaAmount > 0.005 && this.chromaAB ? this.chromaAB.tex : d, 7);
      this.bindTex(p, 'u_sharpTex', needSharp && this.sharpTex ? this.sharpTex.tex : d, 8);
      this.bindTex(p, 'u_lut3d', lut?.tex ?? this.identityLutTex, 9, gl.TEXTURE_3D);
      this.bindTex(p, 'u_maskLut', bake?.curves ?? this.maskLutTex, 10, gl.TEXTURE_2D_ARRAY);
      this.bindTex(p, 'u_maskParams', this.maskParamTex.tex, 11);
      this.bindTex(p, 'u_portrait', hasPortrait && this.portraitTex ? this.portraitTex.tex : d, 12);
      this.bindTex(p, 'u_masks', (enabledMasks.length || useBokeh) && this.maskArr ? this.maskArr : this.dummyArr, 13, gl.TEXTURE_2D_ARRAY);
      this.bindTex(p, 'u_bokeh', useLocalBokeh ? this.localBokehTex!.tex : useBokeh && this.bokehTex ? this.bokehTex.tex : d, 14);
      this.bindTex(p, 'u_glow', useGlow && this.glowTex ? this.glowTex.tex : d, 15);
      i1('u_bokehLayer', useLocalBokeh ? -2 : bokehLayer);
      i1('u_hasGlow', useGlow ? 1 : 0);
      u1('u_glowSoft', glowSoft);
      u1('u_glowBloom', glowBloom);
      u1('u_lut3dAmount', lut ? Math.max(0, Math.min(1.5, k * (options.lutWeight ?? 1))) : 0);
      u1('u_lut3dSize', lut?.size ?? 2);
      i1('u_bake', bake ? 1 : 0);
      u1('u_bakeN', bake?.size ?? 0);
      gl.uniform2f(p.loc('u_bakeGrid'), bake?.cols ?? 0, bake?.rows ?? 0);

      u1('u_lod', lod);
      i1('u_srcSrgb', condSrc?.srgbEncoded ? 1 : 0);
      i1('u_tpdf', tpdf ? 1 : 0);
      u1('u_refScale', Math.max(out.w, out.h) / 2048);
      i1('u_hasBases', needBases ? 1 : 0);
      i1('u_hasSkin', needSkin ? 1 : 0);
      i1('u_hasNr', nrAmount > 0.005 ? 1 : 0);
      i1('u_hasChroma', chromaAmount > 0.005 ? 1 : 0);
      i1('u_hasSharp', needSharp ? 1 : 0);
      i1('u_useCurve', useCurve ? 1 : 0);
      u1('u_curveAmount', k);
      i1('u_portraitMode', hasPortrait ? 1 : 0);

      this.geometryUniforms(p, view, P, options, geometry, liquify);
      u1('u_lensVig', (P.lensVignette ?? 0) / 100);
      u1('u_ca', ((P.chromaticAberration ?? 0) / 100) * 0.004);

      u1('u_temp', (P.temp / 100) * k);
      u1('u_tint', (P.tint / 100) * k);
      u1('u_exposure', P.exposure * k);
      u1('u_contrast', (P.contrast / 100) * k);
      u1('u_highlights', (P.highlights / 100) * k);
      u1('u_shadows', (P.shadows / 100) * k);
      u1('u_whites', (P.whites / 100) * k);
      u1('u_blacks', (P.blacks / 100) * k);
      u1('u_texture', (P.texture / 100) * k);
      u1('u_clarity', (P.clarity / 100) * k);
      u1('u_dehaze', (P.dehaze / 100) * k);
      u1('u_vibrance', (P.vibrance / 100) * k);
      u1('u_saturation', (P.saturation / 100) * k);
      gl.uniform3f(p.loc('u_airlight'), ...this.airlight);

      const { hh, hs, hl } = this.ubuf;
      hh.fill(0); hs.fill(0); hl.fill(0);
      HSL_BANDS.forEach((b, i) => {
        const ch = P.hsl[b.key];
        hh[i] = (ch.hue / 100) * k;
        hs[i] = (ch.sat / 100) * k;
        hl[i] = (ch.lum / 100) * k;
      });
      gl.uniform1fv(p.loc('u_hslHue'), hh);
      gl.uniform1fv(p.loc('u_hslSat'), hs);
      gl.uniform1fv(p.loc('u_hslLum'), hl);

      const cg = P.colorGrading;
      const wheel = (w: { hue: number; sat: number; lum: number } | undefined, mag: number): [number, number, number] => {
        if (!w) return [0, 0, 0];
        const dd = hueToOklabDir(w.hue);
        const s = (w.sat / 100) * mag * k;
        return [dd[0] * s, dd[1] * s, (w.lum / 100) * k];
      };
      gl.uniform3f(p.loc('u_cgS'), ...wheel(cg.shadows, 0.1));
      gl.uniform3f(p.loc('u_cgM'), ...wheel(cg.midtones, 0.08));
      gl.uniform3f(p.loc('u_cgH'), ...wheel(cg.highlights, 0.09));
      gl.uniform3f(p.loc('u_cgG'), ...wheel(cg.global, 0.06));
      u1('u_cgBalance', cg.balance / 100);
      u1('u_cgBlending', cg.blending / 100);

      u1('u_skinSmooth', (P.skinSmooth / 100) * k);
      u1('u_skinUnify', (P.skinUnify / 100) * k);
      u1('u_skinWhiten', (P.skinWhiten / 100) * k);
      u1('u_skinRuddy', (P.skinRuddy / 50) * k);
      u1('u_eyeBrighten', (P.eyeBrighten / 100) * k);
      u1('u_teethWhiten', (P.teethWhiten / 100) * k);
      u1('u_sharpAmt', (P.sharpenAmount / 100) * k);
      u1('u_sharpDetail', (P.sharpenDetail ?? 25) / 100);
      u1('u_sharpMask', (P.sharpenMasking ?? 0) / 100);
      u1('u_nrLum', (P.noiseLuminance / 100) * k);
      u1('u_nrColor', (P.noiseColor / 100) * k);

      gl.uniform4f(p.loc('u_vig'), (P.vignetteAmount / 100) * k, P.vignetteMidpoint / 100, (P.vignetteRoundness ?? 0) / 100, P.vignetteFeather / 100);
      u1('u_vigHi', (P.vignetteHighlights ?? 0) / 100);
      gl.uniform4f(p.loc('u_grain'), (P.grainAmount / 100) * k, P.grainSize / 100, (P.grainRoughness ?? 50) / 100, 17.0);

      const la = this.ubuf.la;
      la.fill(0);
      let overlayIdx = -1;
      enabledMasks.forEach((m, i) => {
        const a = m.adjustments;
        const o = i * 28;
        la[o] = a.exposure; la[o + 1] = a.contrast / 100; la[o + 2] = a.highlights / 100; la[o + 3] = a.shadows / 100;
        la[o + 4] = (a.whites ?? 0) / 100; la[o + 5] = (a.blacks ?? 0) / 100; la[o + 6] = a.temp / 100; la[o + 7] = a.tint / 100;
        la[o + 8] = (a.hue ?? 0) / 100; la[o + 9] = a.saturation / 100; la[o + 10] = (a.texture ?? 0) / 100; la[o + 11] = a.clarity / 100;
        la[o + 12] = (a.dehaze ?? 0) / 100; la[o + 13] = (a.sharpness ?? 0) / 100; la[o + 14] = (a.noise ?? 0) / 100; la[o + 15] = (a.skinSmooth ?? 0) / 100;
        const dd = hueToOklabDir(a.colorHue ?? 0);
        const cs = ((a.colorSat ?? 0) / 100) * 0.09;
        la[o + 16] = dd[0] * cs; la[o + 17] = dd[1] * cs; la[o + 18] = (m.amount ?? 100) / 100; la[o + 19] = (a.vibrance ?? 0) / 100;
        la[o + 20] = (a.glowSoft ?? 0) / 100; la[o + 21] = (a.glowBloom ?? 0) / 100; la[o + 22] = (a.skinUnify ?? 0) / 100; la[o + 23] = (a.skinWhiten ?? 0) / 100;
        la[o + 24] = (a.skinRuddy ?? 0) / 50; la[o + 25] = (a.noiseColor ?? 0) / 100; la[o + 26] = (a.grain ?? 0) / 100; la[o + 27] = 0;
        if (display && options.showMaskOverlay && m.id === options.activeMaskId) overlayIdx = i;
      });
      gl.uniform4fv(p.loc('u_la'), la);
      i1('u_maskCount', enabledMasks.length);
      const rimA = this.ubuf.rimA;
      const rimB = this.ubuf.rimB;
      rimA.fill(0);
      rimB.fill(0);
      let hasRimMask = false;
      if (!bake && enabledMasks.some((m) => (m.adjustments.rimAmount ?? 0) > 0.5)) {
        const { ax, ay } = computeLightOrient(geometry.srcW, geometry.srcH, P.crop, options.ignoreCrop);
        const longSrc = Math.max(geometry.srcW, geometry.srcH);
        enabledMasks.forEach((m, i) => {
          const amt = ((m.adjustments.rimAmount ?? 0) / 100) * ((m.amount ?? 100) / 100);
          if (amt <= 0.005) return;
          hasRimMask = true;
          const rad = ((m.adjustments.rimAngle ?? 90) * Math.PI) / 180;
          const ox = Math.cos(rad);
          const oy = -Math.sin(rad);
          let sx = ox * ax[0] + oy * ay[0];
          let sy = ox * ax[1] + oy * ay[1];
          const len = Math.hypot(sx, sy) || 1;
          sx /= len;
          sy /= len;
          const width01 = Math.max(0, Math.min(1, (m.adjustments.rimWidth ?? 30) / 100));
          const widthPx = (0.003 + width01 * 0.03) * longSrc;
          const o = i * 4;
          rimA[o] = amt;
          rimA[o + 1] = (sx * widthPx) / geometry.srcW;
          rimA[o + 2] = (sy * widthPx) / geometry.srcH;
          const col = rimColorLinear(m.adjustments.rimHue ?? 40, Math.max(0, Math.min(1, (m.adjustments.rimSat ?? 35) / 100)));
          rimB[o] = col[0];
          rimB[o + 1] = col[1];
          rimB[o + 2] = col[2];
        });
      }
      i1('u_hasRimMask', hasRimMask ? 1 : 0);
      gl.uniform4fv(p.loc('u_rimA'), rimA);
      gl.uniform4fv(p.loc('u_rimB'), rimB);
      const fx = this.ubuf.fx;
      fx.fill(0);
      let fxN = 0;
      enabledMasks.forEach((m, i) => {
        const o = fxN * 4;
        if (m.effect === 'holyLight') {
          const opacity = (m.lightOpacity ?? 100) / 100;
          if (opacity <= 0) return;
          fx[o] = i; fx[o + 1] = 1; fx[o + 2] = (m.lightBrightness ?? 100) / 100; fx[o + 3] = opacity;
        } else if (m.effect === 'mosaic') {
          fx[o] = i; fx[o + 1] = 2; fx[o + 2] = (m.effectAmount ?? 50) / 100;
        } else return;
        fxN++;
      });
      gl.uniform4fv(p.loc('u_fx'), fx);
      i1('u_fxCount', fxN);
      i1('u_overlayMask', overlayIdx);
      gl.uniform3f(p.loc('u_overlayColor'), 1.0, 0.18, 0.22);

      i1('u_bypass', display && options.bypass ? 1 : 0);
      u1('u_split', display ? options.splitPos ?? -1 : -1);
      i1('u_showClip', display && options.showClipping && !lightActive ? 1 : 0);
    };
  }

  private freeLightBaseTextures(): void {
    this.freeTex(this.lightBaseTex);
    this.freeTex(this.histLightBaseTex);
    this.lightBaseTex = this.histLightBaseTex = null;
  }

  /** 光效开启时先渲染到 base，再合成到 target；直方图独立复用，视口与导出按需共用。 */
  private developInto(
    target: Tex, w: number, h: number, prep: ReturnType<WebGLPhotoEngine['prepare']>,
    region: { x: number; y: number; w: number; h: number }, lod: number, display: boolean, options: RenderOptions,
    role: 'view' | 'histogram' = 'view',
  ): void {
    const patchRawBefore = () => {
      const split = display ? (options.splitPos ?? -1) : -1;
      if (!prep.hasCondSrc || split < 0 || region.x >= split || !this.srcTex) return;
      const p = this.progs.rawBefore;
      this.pass(p, [target], w, h, () => {
        this.bindTex(p, 'u_src', this.srcTex!.tex, 0);
        this.gl.uniform1f(p.loc('u_lod'), lod);
        this.gl.uniform1f(p.loc('u_split'), split);
        this.geometryUniforms(p, region, prep.P, options, prep.geometry, prep.liquify);
      });
    };
    if (!prep.lightActive) {
      this.pass(this.progs.develop, [target], w, h, () => prep.setup(region, lod, display));
      patchRawBefore();
      return;
    }
    const gl = this.gl;
    const slot = role === 'histogram' ? 'histLightBaseTex' : 'lightBaseTex';
    let base = this[slot];
    if (!base || base.w !== w || base.h !== h) {
      this.freeTex(base);
      this[slot] = null;
      base = this[slot] = this.makeTex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    }
    this.pass(this.progs.develop, [base], w, h, () => prep.setup(region, lod, display));
    this.light.composite(
      this.kit(), base, target,
      { outW: prep.out.w, outH: prep.out.h, srcW: prep.geometry.srcW, srcH: prep.geometry.srcH },
      { bypass: !!(display && options.bypass), split: display ? (options.splitPos ?? -1) : -1, showClip: !!(display && options.showClipping), seed: 17.0 },
      (prog) => this.geometryUniforms(prog as Prog, region, prep.P, options, prep.geometry, prep.liquify),
    );
    patchRawBefore();
  }

  /**
   * 视口渲染：只渲染当前可见区域，分辨率 = 屏幕像素 ×2（缩小显示时）→ Lanczos 抽取上屏。
   * 原图始终以原始分辨率参与计算，因此放大到 100%+ 仍然是真实像素。
   */
  public render(params: DevelopParams, options: RenderOptions = {}): void {
    if (!this.hasImage || !this.srcTex) return;
    const gl = this.gl;
    this.lastParams = params;
    this.lastOptions = options;
    const prep = this.prepare(params, options);
    const { out } = prep;
    const view: ViewInfo = options.view ?? { x: 0, y: 0, w: 1, h: 1, canvasW: Math.min(out.w, 1600), canvasH: Math.round((Math.min(out.w, 1600) * out.h) / out.w) };
    this.lastView = view;
    const cw = Math.max(1, Math.round(view.canvasW));
    const ch = Math.max(1, Math.round(view.canvasH));
    // 每个屏幕像素对应多少原图像素 → 超采样倍数（最多 4×），剩余部分才交给 mip
    const ratio = (out.w * view.w) / cw;
    // 超采样像素总量上限约 4000 万，避免低端 GPU 卡顿，同时不超过单边纹理尺寸上限
    const ssCap = Math.max(1, Math.floor(Math.sqrt(40e6 / Math.max(1, cw * ch))));
    const ssTexCap = Math.max(1, Math.floor(this.maxTex / Math.max(1, cw, ch)));
    const ss = this.liveMode || options.interactive ? 1 : Math.max(1, Math.min(6, ssCap, ssTexCap, Math.ceil(ratio - 0.05)));
    const vw = cw * ss;
    const vh = ch * ss;
    const rawLod = Math.log2(ratio / ss) - 0.5;
    const lod = rawLod < 0.2 ? 0 : rawLod;
    if (!this.viewTex || this.viewTex.w !== vw || this.viewTex.h !== vh) {
      this.freeTex(this.viewTex);
      this.viewTex = this.makeTex(vw, vh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    }
    this.developInto(this.viewTex, vw, vh, prep, view, lod, true, options);
    const overlayCap = Math.min(
      this.maxTex,
      8192,
      Math.max(1024, Math.ceil((Math.max(cw / Math.max(0.05, view.w), ch / Math.max(0.05, view.h)) * 1.25) / 256) * 256),
    );
    this.drawOverlays(params, this.viewTex, view, options, overlayCap);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    const rs = this.progs.resample;
    if (ss === 1) {
      const pr = this.progs.present;
      this.pass(pr, null, cw, ch, () => {
        this.bindTex(pr, 'u_img', this.viewTex!.tex, 0);
        gl.uniform1i(pr.loc('u_flipY'), 1);
        gl.uniform1i(pr.loc('u_ss'), 1);
      });
      return;
    }
    // 可分离 Lanczos-2：先水平（vw→cw），再垂直（vh→ch）上屏
    if (!this.halfTex || this.halfTex.w !== cw || this.halfTex.h !== vh) {
      this.freeTex(this.halfTex);
      this.halfTex = this.makeTex(cw, vh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    }
    this.pass(rs, [this.halfTex], cw, vh, () => {
      this.bindTex(rs, 'u_img', this.viewTex!.tex, 0);
      gl.uniform2f(rs.loc('u_dir'), 1, 0);
      gl.uniform1f(rs.loc('u_scale'), ss);
      gl.uniform2f(rs.loc('u_dstSize'), cw, vh);
      gl.uniform1i(rs.loc('u_flipY'), 0);
    });
    this.pass(rs, null, cw, ch, () => {
      this.bindTex(rs, 'u_img', this.halfTex!.tex, 0);
      gl.uniform2f(rs.loc('u_dir'), 0, 1);
      gl.uniform1f(rs.loc('u_scale'), ss);
      gl.uniform2f(rs.loc('u_dstSize'), cw, ch);
      gl.uniform1i(rs.loc('u_flipY'), 1);
    });
  }

  private overlayLiquify = { values: [] as number[], radius: 1 };
  /** Per-frame uniform scratch buffers; uniform uploads copy, so reuse is safe. */
  private readonly ubuf = {
    liq: new Float32Array(MAX_LIQUIFY * 4),
    hh: new Float32Array(8),
    hs: new Float32Array(8),
    hl: new Float32Array(8),
    la: new Float32Array(MAX_MASKS * 7 * 4),
    rimA: new Float32Array(MAX_MASKS * 4),
    rimB: new Float32Array(MAX_MASKS * 4),
    fx: new Float32Array(MAX_MASKS * 4),
    samples: new Float32Array(15),
    maskParams: new Float32Array(PARAM_TEXELS * MAX_MASKS * 4),
  };

  private fillLiquify(values: ArrayLike<number>): Float32Array {
    const out = this.ubuf.liq;
    const n = Math.min(out.length, values.length);
    for (let i = 0; i < n; i++) out[i] = values[i];
    out.fill(0, n);
    return out;
  }
  private overlayTextures = new Map<string, { key: unknown[]; tex: Tex }>();
  private overlayLoading = new Set<string>();
  private disposed = false;

  private drawOverlays(
    params: DevelopParams,
    target: Tex,
    view: { x: number; y: number; w: number; h: number },
    options: RenderOptions = {},
    maxDim = Math.min(this.maxTex, 8192),
  ) {
    if (options.bypass) return;
    const gl = this.gl;
    const layers = params.overlays ?? [];
    const ids = new Set(layers.map(l => l.id));
    for (const [id, entry] of this.overlayTextures) if (!ids.has(id)) {
      this.freeTex(entry.tex); this.overlayTextures.delete(id);
    }
    if (!layers.length) return;
    const out = outputSize(this.imageWidth, this.imageHeight, params.crop);
    const mapSource = (x: number, y: number) => outputToSource({ x, y }, this.imageWidth, this.imageHeight, params.crop, options.ignoreCrop);
    const affine = (fn: (x: number, y: number) => { x: number; y: number }) => {
      const a = fn(0, 0), b = fn(1, 0), c = fn(0, 1);
      return new Float32Array([b.x-a.x, b.y-a.y, 0, c.x-a.x, c.y-a.y, 0, a.x, a.y, 1]);
    };
    const source = affine(mapSource);
    const composition = affine((x, y) => sourceToOutput(mapSource(x, y), this.imageWidth, this.imageHeight, params.crop));
    const masks = params.masks.slice(0, MAX_MASKS).filter(m => m.enabled && m.components.length > 0 && componentsAvailable(m.components));
    const p = this.progs.overlay;
    const rasterLimit = Math.min(this.maxTex, 8192, Math.max(256, maxDim));
    for (const l of layers) {
      if (!l.visible || l.opacity <= 0) continue;
      // Placement changes do not rerasterize artwork.
      const key: unknown[] = [out.w, out.h, rasterLimit, l.kind, l.w, l.h, l.src, l.text, l.fontFamily, l.fontSize, l.bold, l.vertical, l.align, l.color, l.fill, l.stroke, l.strokeWidth, l.frameStyle, frameConfigCacheKey(l.frameConfig)];
      let entry = this.overlayTextures.get(l.id);
      if (!entry || !sameKey(entry.key, key)) {
        const canvas = rasterOverlay(l, out.w, out.h, rasterLimit);
        if (!canvas) {
          if (!this.overlayLoading.has(l.id)) {
            this.overlayLoading.add(l.id);
            void loadOverlayAssets([l]).then(() => {
              if (!this.disposed && this.lastParams) this.render(this.lastParams, this.lastOptions);
            }).catch(console.error).finally(() => this.overlayLoading.delete(l.id));
          }
          continue;
        }
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        if (entry && entry.tex.w === canvas.width && entry.tex.h === canvas.height) {
          // Reuse existing GPU texture in-place while dragging colors or sliders.
          gl.bindTexture(gl.TEXTURE_2D, entry.tex.tex);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
          entry.key = key;
        } else {
          if (entry) this.freeTex(entry.tex);
          const tex = this.makeTex(canvas.width, canvas.height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
          gl.bindTexture(gl.TEXTURE_2D, tex.tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
          entry = { key, tex }; this.overlayTextures.set(l.id, entry);
        }
      }
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      try {
        this.pass(p, [target], target.w, target.h, () => {
          this.bindTex(p, 'u_art', entry!.tex.tex, 0);
          this.bindTex(p, 'u_masks', this.maskArr ?? this.dummyArr, 1, gl.TEXTURE_2D_ARRAY);
          gl.uniform4f(p.loc('u_view'), view.x, view.y, view.w, view.h);
          gl.uniform4f(p.loc('u_rect'), l.x, l.y, l.w, l.h);
          gl.uniform2f(p.loc('u_outputSize'), out.w, out.h);
          gl.uniformMatrix3fv(p.loc('u_source'), false, source);
          gl.uniformMatrix3fv(p.loc('u_composition'), false, composition);
          gl.uniform1f(p.loc('u_angle'), l.rotation * Math.PI / 180);
          gl.uniform1f(p.loc('u_opacity'), l.opacity / 100);
          gl.uniform1f(p.loc('u_split'), options.splitPos ?? -1);
          gl.uniform2f(p.loc('u_srcSize'), this.imageWidth, this.imageHeight);
          gl.uniform1f(p.loc('u_lensK'), params.lensDistortion / 100 * .3);
          gl.uniform4fv(p.loc('u_liq'), this.fillLiquify(this.overlayLiquify.values));
          gl.uniform1i(p.loc('u_liqCount'), Math.min(MAX_LIQUIFY, this.overlayLiquify.values.length / 4));
          gl.uniform1f(p.loc('u_liqR'), this.overlayLiquify.radius);
          gl.uniform1i(p.loc('u_mask'), masks.findIndex(m => m.id === l.behindMaskId));
        });
      } finally { gl.disable(gl.BLEND); }
    }
  }

  /** 导出：按输出分辨率分块渲染 (每块 ≤2048)，返回自上而下行序的 ImageData */
  public renderFull(params: DevelopParams, opts: ExportRenderOptions = {}): ImageData {
    assertOverlayAssets(params.overlays);
    const gl = this.gl;
    const renderOpts: RenderOptions = {
      bypass: opts.bypass,
      splitPos: opts.splitPos,
      lutWeight: opts.lutWeight,
    };
    const useDisplay = Boolean(opts.bypass || (opts.splitPos !== undefined && opts.splitPos >= 0));
    const prep = this.prepare(params, renderOpts);
    const { out } = prep;
    const W = out.w;
    const H = out.h;
    const data = new Uint8ClampedArray(W * H * 4);
    const T = 2048;
    const tileBuf = new Uint8Array(Math.min(T, W) * Math.min(T, H) * 4);
    let tile: Tex | null = null;
    for (let ty = 0; ty < H; ty += T) {
      for (let tx = 0; tx < W; tx += T) {
        const tw = Math.min(T, W - tx);
        const th = Math.min(T, H - ty);
        if (!tile || tile.w !== tw || tile.h !== th) {
          this.freeTex(tile);
          tile = this.makeTex(tw, th, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
        }
        const region = { x: tx / W, y: ty / H, w: tw / W, h: th / H };
        this.developInto(tile, tw, th, prep, region, 0, useDisplay, renderOpts);
        this.drawOverlays(params, tile, region, renderOpts);
        const buf = tileBuf.subarray(0, tw * th * 4);
        gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        for (let r = 0; r < th; r++) {
          data.set(buf.subarray(r * tw * 4, (r + 1) * tw * 4), ((ty + r) * W + tx) * 4);
        }
      }
    }
    this.freeTex(tile);
    // 恢复显示
    if (this.lastParams) this.render(this.lastParams, this.lastOptions);
    return new ImageData(data, W, H);
  }

  /** 异步全分辨率导出：逐块让出主线程，取消或失败时同样释放纹理并恢复视口。 */
  public async renderFullAsync(
    params: DevelopParams,
    opts: ExportRenderOptions = {},
    hooks?: AsyncRenderHooks,
  ): Promise<ImageData> {
    hooks?.signal?.throwIfAborted();
    assertOverlayAssets(params.overlays);
    const gl = this.gl;
    const source = this.srcTex;
    const renderOpts: RenderOptions = {
      bypass: opts.bypass,
      splitPos: opts.splitPos,
      lutWeight: opts.lutWeight,
    };
    const useDisplay = Boolean(opts.bypass || (opts.splitPos !== undefined && opts.splitPos >= 0));
    let tile: Tex | null = null;
    try {
      let prep = this.prepare(params, renderOpts);
      const { w: W, h: H } = prep.out;
      const data = new Uint8ClampedArray(W * H * 4);
      const T = 2048;
      const totalTiles = Math.ceil(W / T) * Math.ceil(H / T);
      const tileBuf = new Uint8Array(Math.min(T, W) * Math.min(T, H) * 4);
      let doneTiles = 0;
      for (let ty = 0; ty < H; ty += T) {
        for (let tx = 0; tx < W; tx += T) {
          hooks?.signal?.throwIfAborted();
          // 换图/卸载不能把不同源图拼进同一次导出。应用导出使用专用离屏实例。
          if (this.disposed || this.srcTex !== source) throw new Error(t('err.render'));
          // 让出期间同步视口渲染可改写曲线、蒙版和光效缓存；重新准备后再使用。
          if (doneTiles > 0) prep = this.prepare(params, renderOpts);
          const tw = Math.min(T, W - tx);
          const th = Math.min(T, H - ty);
          if (!tile || tile.w !== tw || tile.h !== th) {
            this.freeTex(tile);
            tile = null;
            tile = this.makeTex(tw, th, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
          }
          const region = { x: tx / W, y: ty / H, w: tw / W, h: th / H };
          this.developInto(tile, tw, th, prep, region, 0, useDisplay, renderOpts);
          this.drawOverlays(params, tile, region, renderOpts);
          const buf = tileBuf.subarray(0, tw * th * 4);
          gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          for (let r = 0; r < th; r++) {
            data.set(buf.subarray(r * tw * 4, (r + 1) * tw * 4), ((ty + r) * W + tx) * 4);
          }
          doneTiles++;
          hooks?.onProgress?.(doneTiles, totalTiles);
          if (doneTiles < totalTiles) await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
      hooks?.signal?.throwIfAborted();
      return new ImageData(data, W, H);
    } finally {
      this.freeTex(tile);
      if (!this.disposed && this.lastParams) this.render(this.lastParams, this.lastOptions);
    }
  }

  /**
   * 给外部（MCP / AI / 对比预览）看的预览：直接以目标尺寸渲染一次，不经过全分辨率。
   * region 为输出画面中的归一化区域（用于看局部细节），默认整幅。
   */
  public renderPreview(
    params: DevelopParams,
    maxDim: number,
    region: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: 1, h: 1 },
    opts: ExportRenderOptions = {}
  ): ImageData {
    const gl = this.gl;
    const renderOpts: RenderOptions = {
      bypass: opts.bypass,
      splitPos: opts.splitPos,
      lutWeight: opts.lutWeight,
    };
    const useDisplay = Boolean(opts.bypass || (opts.splitPos !== undefined && opts.splitPos >= 0));
    const prep = this.prepare(params, renderOpts);
    const { out } = prep;
    const rw = out.w * region.w;
    const rh = out.h * region.h;
    const s = Math.min(1, maxDim / Math.max(rw, rh));
    const W = Math.max(1, Math.round(rw * s));
    const H = Math.max(1, Math.round(rh * s));
    const tile = this.makeTex(W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.developInto(tile, W, H, prep, region, Math.max(0, Math.log2(1 / s)), useDisplay, renderOpts);
    this.drawOverlays(params, tile, region, renderOpts);
    const buf = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    this.freeTex(tile);
    if (this.lastParams) this.render(this.lastParams, this.lastOptions);
    return new ImageData(new Uint8ClampedArray(buf.buffer), W, H);
  }

  /**
   * 过程视频高速帧渲染：直接渲染到引擎自带 WebGL canvas（跳过 readPixels CPU 回读）。
   * 仅应在专用离屏引擎实例上调用，不会覆盖主修图画布。
   */
  public renderFrameToCanvas(
    params: DevelopParams,
    width: number,
    height: number,
    opts: ExportRenderOptions = {},
  ): HTMLCanvasElement {
    if (!this.hasImage || !this.srcTex) return this.canvas;
    const gl = this.gl;
    const renderOpts: RenderOptions = {
      bypass: opts.bypass,
      splitPos: opts.splitPos,
      lutWeight: opts.lutWeight,
    };
    const useDisplay = Boolean(opts.bypass || (opts.splitPos !== undefined && opts.splitPos >= 0));
    const prep = this.prepare(params, renderOpts);
    const { out } = prep;
    const cw = Math.max(2, Math.round(width));
    const ch = Math.max(2, Math.round(height));
    const ratio = out.w / cw;
    // 最多 2× 超采样 + Lanczos-2 抽取，兼顾视频锐度与每帧编码吞吐
    const ss = ratio > 1.35 && cw * ch * 4 <= 24e6 ? 2 : 1;
    const vw = cw * ss;
    const vh = ch * ss;
    const rawLod = Math.log2(ratio / ss) - 0.5;
    const lod = rawLod < 0.2 ? 0 : rawLod;
    const fullRegion = { x: 0, y: 0, w: 1, h: 1 };
    if (!this.viewTex || this.viewTex.w !== vw || this.viewTex.h !== vh) {
      this.freeTex(this.viewTex);
      this.viewTex = this.makeTex(vw, vh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    }
    this.developInto(this.viewTex, vw, vh, prep, fullRegion, lod, useDisplay, renderOpts);
    const overlayCap = Math.min(this.maxTex, 4096, Math.max(1024, Math.ceil(Math.max(cw, ch) * 1.25 / 256) * 256));
    this.drawOverlays(params, this.viewTex, fullRegion, renderOpts, overlayCap);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    if (ss === 1) {
      const pr = this.progs.present;
      this.pass(pr, null, cw, ch, () => {
        this.bindTex(pr, 'u_img', this.viewTex!.tex, 0);
        gl.uniform1i(pr.loc('u_flipY'), 1);
        gl.uniform1i(pr.loc('u_ss'), 1);
      });
      return this.canvas;
    }
    const rs = this.progs.resample;
    if (!this.halfTex || this.halfTex.w !== cw || this.halfTex.h !== vh) {
      this.freeTex(this.halfTex);
      this.halfTex = this.makeTex(cw, vh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    }
    this.pass(rs, [this.halfTex], cw, vh, () => {
      this.bindTex(rs, 'u_img', this.viewTex!.tex, 0);
      gl.uniform2f(rs.loc('u_dir'), 1, 0);
      gl.uniform1f(rs.loc('u_scale'), ss);
      gl.uniform2f(rs.loc('u_dstSize'), cw, vh);
      gl.uniform1i(rs.loc('u_flipY'), 0);
    });
    this.pass(rs, null, cw, ch, () => {
      this.bindTex(rs, 'u_img', this.halfTex!.tex, 0);
      gl.uniform2f(rs.loc('u_dir'), 0, 1);
      gl.uniform1f(rs.loc('u_scale'), ss);
      gl.uniform2f(rs.loc('u_dstSize'), cw, ch);
      gl.uniform1i(rs.loc('u_flipY'), 1);
    });
    return this.canvas;
  }

  public computeHistogram(): ReturnType<typeof histogramFromPixels> {
    if (!this.lastParams || !this.hasImage) return histogramFromPixels(new Uint8Array(0));
    const gl = this.gl;
    const histOpts = { ignoreCrop: this.lastOptions.ignoreCrop };
    const prep = this.prepare(this.lastParams, histOpts);
    const { out } = prep;
    const sc = Math.min(1, 360 / Math.max(out.w, out.h));
    const w = Math.max(1, Math.round(out.w * sc));
    const h = Math.max(1, Math.round(out.h * sc));
    if (!this.histTex || this.histTex.w !== w || this.histTex.h !== h) {
      this.freeTex(this.histTex);
      this.histTex = this.makeTex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    }
    const lod = Math.max(0, Math.log2(1 / sc));
    this.developInto(this.histTex, w, h, prep, { x: 0, y: 0, w: 1, h: 1 }, lod, false, histOpts, 'histogram');
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return histogramFromPixels(px);
  }

  public requestLiveOutputFrame(width: number, height: number): boolean {
    if (this.disposed || !this.liveMode || !this.viewTex || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > Math.min(3840, this.maxTex) || height > Math.min(3840, this.maxTex)) return false;
    const gl = this.gl;
    if (this.liveOutputTex && (this.liveOutputTex.w !== width || this.liveOutputTex.h !== height)) this.disposeLiveOutput();
    if (!this.liveOutputTex) this.liveOutputTex = this.makeTex(width, height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    while (this.liveOutputSlots.length < 2) {
      const pbo = gl.createBuffer();
      if (!pbo) { this.disposeLiveOutput(); return false; }
      this.liveOutputSlots.push({ pbo, sync: null, width, height, order: 0 });
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, width * height * 4, gl.STREAM_READ);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }
    const slot = this.liveOutputSlots.find(s => !s.sync);
    if (!slot) return false;
    // viewTex already honors bypass in developInto. It excludes DOM/SVG HUD.
    const source = this.viewTex;
    const read = this.fbo([source]);
    const draw = this.fbo([this.liveOutputTex]);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    gl.clearBufferfv(gl.COLOR, 0, new Float32Array([0, 0, 0, 1]));
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    const scale = Math.min(width / source.w, height / source.h);
    const w = Math.round(source.w * scale), h = Math.round(source.h * scale);
    const x = Math.floor((width - w) / 2), y = Math.floor((height - h) / 2);
    // The develop pipeline stores its first image row at texture y=0 (the
    // screen presenter flips it). readPixels already yields top-to-bottom here.
    gl.blitFramebuffer(0, 0, source.w, source.h, x, y, x + w, y + h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, draw);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.pbo);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    slot.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    slot.order = ++this.liveOutputOrder;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.flush();
    if (!slot.sync) { this.disposeLiveOutput(); return false; }
    return true;
  }

  public pollLiveOutputFrame(): { width: number; height: number; buffer: ArrayBuffer } | null {
    let slot: typeof this.liveOutputSlots[number] | undefined;
    for (const candidate of this.liveOutputSlots) {
      if (candidate.sync && (!slot || candidate.order < slot.order)) slot = candidate;
    }
    if (!slot?.sync) return null;
    const gl = this.gl;
    const ready = gl.clientWaitSync(slot.sync, 0, 0);
    if (ready === gl.TIMEOUT_EXPIRED) return null;
    gl.deleteSync(slot.sync); slot.sync = null;
    if (ready === gl.WAIT_FAILED) return null;
    const buffer = new ArrayBuffer(slot.width * slot.height * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.pbo);
    try { gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, new Uint8Array(buffer)); }
    finally { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); }
    return { width: slot.width, height: slot.height, buffer };
  }

  public disposeLiveOutput(): void {
    for (const slot of this.liveOutputSlots) {
      if (slot.sync) this.gl.deleteSync(slot.sync);
      this.gl.deleteBuffer(slot.pbo);
    }
    this.liveOutputSlots = [];
    this.liveOutputOrder = 0;
    this.freeTex(this.liveOutputTex); this.liveOutputTex = null;
  }

  public requestLiveHistogram(): void {
    if (!this.liveMode || !this.viewTex || this.liveHistogramRead || this.lastOptions.bypass) return;
    const gl = this.gl;
    const buffer = (this.liveHistogramBuffer ??= gl.createBuffer());
    if (!buffer) return;
    const scale = Math.min(1, 360 / Math.max(this.viewTex.w, this.viewTex.h));
    const w = Math.max(1, Math.round(this.viewTex.w * scale));
    const h = Math.max(1, Math.round(this.viewTex.h * scale));
    if (!this.histTex || this.histTex.w !== w || this.histTex.h !== h) {
      this.freeTex(this.histTex);
      this.histTex = this.makeTex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    }
    this.scaleTexture(this.viewTex, this.histTex);
    const bytes = w * h * 4;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo([this.histTex]));
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    if (sync) {
      this.liveHistogramRead = { sync, bytes };
      gl.flush();
    }
  }

  public pollLiveHistogram(): ReturnType<typeof histogramFromPixels> | null {
    const pending = this.liveHistogramRead;
    if (!pending || !this.liveHistogramBuffer) return null;
    const gl = this.gl;
    const status = gl.clientWaitSync(pending.sync, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return null;
    gl.deleteSync(pending.sync);
    this.liveHistogramRead = null;
    if (status === gl.WAIT_FAILED) return null;
    const pixels = new Uint8Array(pending.bytes);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.liveHistogramBuffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return histogramFromPixels(pixels);
  }

  /** 读取画面某点颜色（u,v 为输出 UV） */
  public samplePixel(u: number, v: number): { r: number; g: number; b: number } {
    const view = this.lastView;
    if (!view) return { r: 0, g: 0, b: 0 };
    const gl = this.gl;
    const x = Math.floor(((u - view.x) / view.w) * this.canvas.width);
    const y = Math.floor(((v - view.y) / view.h) * this.canvas.height);
    if (x < 0 || y < 0 || x >= this.canvas.width || y >= this.canvas.height) return { r: 0, g: 0, b: 0 };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const px = new Uint8Array(4);
    gl.readPixels(x, this.canvas.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { r: px[0], g: px[1], b: px[2] };
  }

  /** 读取原图（未调整）某点颜色，sRGB 0..1 */
  public sampleSource(su: number, sv: number, radius = 2): { r: number; g: number; b: number } {
    const x = Math.max(0, Math.min(this.imageWidth - 1, Math.floor(su * this.imageWidth)));
    const y = Math.max(0, Math.min(this.imageHeight - 1, Math.floor(sv * this.imageHeight)));
    const x0 = Math.max(0, x - radius);
    const y0 = Math.max(0, y - radius);
    const w = Math.min(this.imageWidth - x0, radius * 2 + 1);
    const h = Math.min(this.imageHeight - y0, radius * 2 + 1);
    const d = this.sourceCtx.getImageData(x0, y0, w, h).data;
    let r = 0,
      g = 0,
      b = 0;
    const n = w * h;
    for (let i = 0; i < n; i++) {
      r += d[i * 4];
      g += d[i * 4 + 1];
      b += d[i * 4 + 2];
    }
    return { r: r / n / 255, g: g / n / 255, b: b / n / 255 };
  }

  /** 在当前图像（已应用参数）中找最亮的光源，返回输出 UV；找不到明显光源返回 null */
  public findLightSource(params: DevelopParams): { x: number; y: number } | null {
    if (!this.hasImage || !this.srcTex) return null;
    const pt = locateLightSource(this.kit(), params, this.lastOptions.ignoreCrop);
    if (this.lastParams) this.render(this.lastParams, this.lastOptions);
    return pt;
  }

  public dispose() {
    this.disposeLiveOutput();
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    // Free GPU objects explicitly: WEBGL_lose_context is optional, and even when present
    // the JS-side caches below would keep large textures/canvases reachable.
    if (!gl.isContextLost()) {
      if (this.gpuKit) {
        this.light.reset(this.gpuKit);
        this.sourceFilter.reset(this.gpuKit);
      }
      const texs: (Tex | null | undefined)[] = [
        this.srcTex, this.dummy2D, this.maskParamTex, this.packA, this.packB,
        this.frameRawTex, this.airlightTex, this.liveDarkTex, this.liveGlowTmp,
        ...[...this.liveGuidedOut.values()].flatMap(c => [c.A, c.B]),
        this.skin?.A, this.skin?.B, this.nr?.A, this.nr?.B, this.chromaAB, this.sharpTex, this.sharpTmp,
        ...(this.maskHaloScratch ?? []), this.ping, this.pong, this.portraitTex,
        this.bokehTex, this.localBokehTex, this.glowTex, this.lightBaseTex, this.histLightBaseTex, this.viewTex, this.halfTex, this.histTex,
        ...[...this.gfScratch.values()].flat(), ...[...this.compTex.values()].map(e => e.tex),
        ...this.aiRefined.values(), ...[...this.overlayTextures.values()].map(e => e.tex),
      ];
      const seen = new Set<WebGLTexture>();
      const del = (t: WebGLTexture | null | undefined) => {
        if (!t || seen.has(t)) return;
        seen.add(t);
        gl.deleteTexture(t);
      };
      for (const t of texs) del(t?.tex);
      del(this.dummyArr); del(this.identityLutTex); del(this.maskLutTex); del(this.maskArr);
      for (const e of this.lutTextures.values()) del(e.tex);
      for (const fb of this.fboCache.values()) gl.deleteFramebuffer(fb);
      for (const p of Object.values(this.progs)) gl.deleteProgram(p.program);
      gl.deleteShader(this.vs);
      gl.deleteVertexArray(this.vao);
      gl.deleteBuffer(this.liveHistogramBuffer);
      if (this.liveHistogramRead) gl.deleteSync(this.liveHistogramRead.sync);
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.fboCache.clear(); this.gfScratch.clear(); this.compTex.clear(); this.brushCache.clear();
    this.aiRefined.clear(); this.aiVersion.clear(); this.overlayTextures.clear(); this.overlayLoading.clear();
    this.lutTextures.clear();
    this.srcTex = this.packA = this.packB = this.chromaAB = this.sharpTex = this.sharpTmp = null;
    this.frameRawTex = this.airlightTex = this.liveDarkTex = this.liveGlowTmp = null;
    this.liveHistogramBuffer = this.liveHistogramRead = null;
    if (this.liveFrameSurface) {
      this.liveFrameSurface.canvas.width = this.liveFrameSurface.canvas.height = 0;
      this.liveFrameSurface = null;
    }
    this.liveGuidedOut.clear();
    this.airlightBuf = null;
    this.ping = this.pong = this.portraitTex = this.bokehTex = this.localBokehTex = this.glowTex = this.lightBaseTex = null;
    this.histLightBaseTex = null;
    this.viewTex = this.halfTex = this.histTex = null;
    this.gpuKit = null;
    this.skin = this.nr = null; this.maskHaloScratch = null; this.maskArr = null;
    this.darkRaw = null; this.faces = []; this.lastParams = null; this.lastView = null; this.hasImage = false;
    this.overlayLiquify = { values: [], radius: 1 };
    // Release the CPU-side copy of the source image.
    this.sourceCanvas.width = this.sourceCanvas.height = 0;
  }
}
