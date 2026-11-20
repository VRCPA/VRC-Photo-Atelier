import { buildCompositeShader } from './composite';
import { createFlareModule } from './flare';
import { createRaysModule } from './rays';
import { createRimModule } from './rim';
import { createStreaksModule } from './streaks';
import type { Binder, GpuKit, GpuProgram, GpuTex, LightModule, LightPlan } from './types';

export interface GpuKitHost {
  gl: WebGL2RenderingContext;
  program(name: string, fs: string): GpuProgram;
  makeTex(w: number, h: number, ifmt: number, fmt: number, type: number, filter: number): GpuTex;
  freeTex(t: GpuTex | null | undefined): void;
  pass(p: GpuProgram, targets: GpuTex[] | null, w: number, h: number, setup: () => void): void;
  bindTex(p: GpuProgram, name: string, tex: WebGLTexture, unit: number): void;
  blur1: GpuProgram;
  fxdown: GpuProgram;
  dummy2D: GpuTex;
  source(): GpuTex;
  aiMask(kind: 'subject' | 'sky'): { tex: GpuTex; version: number } | null;
  size(): { w: number; h: number };
}

/** 用引擎底层原语组装 GpuKit（把格式映射、Binder、blur 与下采样逻辑留在 light/ 目录内） */
export function createGpuKit(host: GpuKitHost): GpuKit {
  const { gl } = host;
  const kit: GpuKit = {
    gl,
    program: (name, fs) => host.program(name, fs),
    makeTex(w, h, kind, opts) {
      const [ifmt, fmt, type] =
        kind === 'r8' ? [gl.R8, gl.RED, gl.UNSIGNED_BYTE]
        : kind === 'rgba8' ? [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE]
        : kind === 'r16f' ? [gl.R16F, gl.RED, gl.HALF_FLOAT]
        : kind === 'rgb10a2' ? [gl.RGB10_A2, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV]
        : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
      const t = host.makeTex(w, h, ifmt, fmt, type, gl.LINEAR);
      if (opts?.mips) {
        gl.bindTexture(gl.TEXTURE_2D, t.tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      return t;
    },
    freeTex: (t) => host.freeTex(t),
    pass(p, targets, w, h, setup) {
      host.pass(p, targets, w, h, () => {
        let unit = 0;
        const bind: Binder = {
          tex: (name, t) => { if (p.loc(name) !== null) host.bindTex(p, name, 'tex' in t ? t.tex : t, unit++); },
          f: (name, ...v) => {
            const loc = p.loc(name);
            if (v.length === 1) gl.uniform1f(loc, v[0]);
            else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
            else if (v.length === 3) gl.uniform3f(loc, v[0], v[1], v[2]);
            else gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
          },
          i: (name, v) => gl.uniform1i(p.loc(name), v),
          f1v: (name, v) => gl.uniform1fv(p.loc(name), v),
          f4v: (name, v) => gl.uniform4fv(p.loc(name), v),
        };
        setup(bind);
      });
    },
    blur(src, sigmaPx, kind = 'rgba16f') {
      const sigmaIn = Math.max(0.3, sigmaPx);
      const scale = sigmaIn > 16 ? 16 / sigmaIn : 1;
      const w = Math.max(4, Math.round(src.w * scale));
      const h = Math.max(4, Math.round(src.h * scale));
      const sigma = Math.max(0.3, sigmaIn * (w / src.w));
      const rad = Math.min(48, Math.ceil(sigma * 3));
      const tmp = kit.makeTex(w, h, kind);
      const out = kit.makeTex(w, h, kind);
      const bl = host.blur1;
      const run = (inp: GpuTex, dst: GpuTex, dx: number, dy: number) =>
        host.pass(bl, [dst], w, h, () => {
          host.bindTex(bl, 'u_t0', inp.tex, 0);
          gl.uniform2f(bl.loc('u_dir'), dx, dy);
          gl.uniform1f(bl.loc('u_sigma'), sigma);
          gl.uniform1i(bl.loc('u_radius'), rad);
        });
      run(src, tmp, 1 / w, 0);
      run(tmp, out, 0, 1 / h);
      host.freeTex(tmp);
      return out;
    },
    downsampleSource(maxSide) {
      const { w: imgW, h: imgH } = host.size();
      const sc = Math.min(1, maxSide / Math.max(1, imgW, imgH));
      const w = Math.max(4, Math.round(imgW * sc));
      const h = Math.max(4, Math.round(imgH * sc));
      const out = host.makeTex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
      const fd = host.fxdown;
      host.pass(fd, [out], w, h, () => {
        host.bindTex(fd, 'u_src', host.source().tex, 0);
        host.bindTex(fd, 'u_mask', host.dummy2D.tex, 1);
        gl.uniform1f(fd.loc('u_lod'), Math.max(0, Math.log2(1 / sc)));
        gl.uniform1i(fd.loc('u_mode'), 1);
      });
      return out;
    },
    get source() { return host.source(); },
    aiMask: (kind) => host.aiMask(kind),
    get imageW() { return host.size().w; },
    get imageH() { return host.size().h; },
  };
  return kit;
}

export interface CompositeDisplay {
  bypass: boolean;
  split: number;
  showClip: boolean;
  seed: number;
}

export class LightFxRenderer {
  private readonly modules: LightModule[] = [
    createRaysModule(),
    createFlareModule(),
    createStreaksModule(),
    createRimModule(),
  ];
  private readonly compositeSrc: string;
  private enabled: boolean[] = [false, false, false, false];
  private plan: LightPlan | null = null;

  constructor() {
    this.compositeSrc = buildCompositeShader(this.modules);
  }

  /** 准备各模块缓存；所有光效关闭时直接返回 false（不编译合成 shader、不分配资源） */
  prepare(kit: GpuKit, plan: LightPlan): boolean {
    this.plan = plan;
    if (!plan.active) {
      this.enabled.fill(false);
      return false;
    }
    let any = false;
    for (let i = 0; i < this.modules.length; i++) {
      const ok = this.modules[i].prepare(kit, plan);
      this.enabled[i] = ok;
      if (ok) any = true;
    }
    return any;
  }

  /** 执行后置光效合成 pass，对每个模块都调用 bind（frame.enabled = 该模块本帧 prepare 返回值） */
  composite(
    kit: GpuKit,
    base: GpuTex,
    target: GpuTex,
    frame: { outW: number; outH: number; srcW: number; srcH: number },
    display: CompositeDisplay,
    bindGeometry: (prog: GpuProgram) => void,
  ): void {
    const plan = this.plan;
    if (!plan) return;
    const prog = kit.program('lightComposite', this.compositeSrc);
    const subject = kit.aiMask('subject');
    kit.pass(prog, [target], target.w, target.h, (b) => {
      bindGeometry(prog);
      b.tex('u_base', base);
      b.tex('u_subject', subject?.tex ?? base);
      b.i('u_hasSubject', subject ? 1 : 0);
      b.f('u_light', plan.light.x, plan.light.y);
      b.f('u_lightSrc', plan.lightSrc.x, plan.lightSrc.y);
      b.i('u_bypass', display.bypass ? 1 : 0);
      b.f('u_split', display.split);
      b.i('u_showClip', display.showClip ? 1 : 0);
      b.f('u_seed', display.seed);
      for (let i = 0; i < this.modules.length; i++) {
        this.modules[i].bind(b, plan, { ...frame, enabled: this.enabled[i] });
      }
    });
  }

  reset(kit: GpuKit): void {
    for (const m of this.modules) m.reset(kit);
    this.enabled.fill(false);
    this.plan = null;
  }
}
