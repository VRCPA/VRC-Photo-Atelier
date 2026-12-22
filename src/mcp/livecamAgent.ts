/**
 * MCP · 相机推流工具（livecam_*）。与界面共用同一套操作：位姿存储、运镜播放器、VL2 设置与快门。
 * 坐标对外用米和度，换算成插件参数在这里完成；越界整条拒绝，不偷偷截断。
 */
import { buildAiView, aiViewContent } from '../ai/aiPrivacy/redact';
import { markAiActivity } from '../livecam/aiControl';
import { LIVE_OPEN_KEYS } from '../livecam/caps';
import { getLastShotSize, VL2_RESOLUTION_LABEL } from '../livecam/lastShot';
import { getLiveParamsSnapshot, resetLiveParams, updateLiveParams } from '../livecam/liveParams';
import {
  DEFAULT_PATH_OPTIONS, fromMetric, keyframePath, presetPath, toMetric, transitionPath, validatePath,
  type CameraPath, type MetricPose, type PathKey, type PathOptions, type PathPreset, type PathProblem,
} from '../livecam/path';
import { getPathState, playPath, stopPath } from '../livecam/pathPlayer';
import { getPose, setPose } from '../livecam/pose';
import { cameraBasis, PITCH_RANGE_DEG, POS_RANGE_M, YAW_RANGE_DEG } from '../livecam/poseMath';
import { liveCamActions } from '../livecam/session';
import type { LiveCamStatus, LiveLens, LiveLensRanges, Vl2SettingName } from '../livecam/types';
import { getSettings } from '../settings/settings';
import type { DevelopParams, ModuleMode } from '../types/editor';
import type { McpContent, McpToolResult } from '../platform/bridge';
import { getLiveCamController, waitForLiveCamController, type LiveCamController } from './livecamBridge';

type Args = Record<string, any>;
const text = (value: unknown): McpContent => ({ type: 'text', text: JSON.stringify(value, null, 1) });
const ok = (value: unknown): McpToolResult => ({ content: [text(value)] });
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

const AF_MODES = ['point', 'face', 'selfie'] as const;
const SPEEDS = ['instant', 'fast', 'medium', 'slow'] as const;
/** 预设 / LUT 由界面管理，不开放给 AI */
const GRADE_KEYS = [...LIVE_OPEN_KEYS].filter((k) => !['activePresetId', 'presetIntensity', 'lut'].includes(k));

export interface LiveCamToolDeps {
  setModuleMode: (mode: ModuleMode) => void;
  applyPatch: (base: DevelopParams, patch: Record<string, unknown>, notes: string[]) => DevelopParams;
}

/* ------------------------------ 换算 ------------------------------ */

function lensToReal(lens: LiveLens, r: LiveLensRanges | null) {
  if (!r) return { zoom: round(lens.zoom, 3), aperture: round(lens.aperture, 3), exposure: round(lens.exposure, 3), units: 'normalized' };
  return {
    focal_mm: round(r.zoomMin * Math.pow(r.zoomMax / r.zoomMin, lens.zoom), 1),
    f_number: round(r.apertureMin * Math.pow(r.apertureMax / r.apertureMin, 1 - lens.aperture), 1),
    ev: round((2 * lens.exposure - 1) * r.exposureRange, 2),
  };
}

function realToLens(a: Args, r: LiveLensRanges | null, notes: string[]): Partial<LiveLens> {
  const out: Partial<LiveLens> = {};
  const want = ['focal_mm', 'f_number', 'ev'].filter((k) => num(a[k]));
  if (want.length && !r) throw new Error('This avatar’s VirtualLens2 does not report its lens ranges, so real units cannot be converted.');
  const log = (v: number, min: number, max: number, name: string) => {
    const x = Math.log(v / min) / Math.log(max / min);
    if (x < 0 || x > 1) notes.push(`${name} clamped to ${min}–${max}`);
    return clamp(x, 0, 1);
  };
  if (a.focal_mm !== undefined && (!num(a.focal_mm) || a.focal_mm <= 0)) {
    throw new Error('focal_mm must be a positive number.');
  }
  if (a.f_number !== undefined && (!num(a.f_number) || a.f_number <= 0)) {
    throw new Error('f_number must be a positive number.');
  }
  if (a.ev !== undefined && !num(a.ev)) {
    throw new Error('ev must be a finite number.');
  }
  if (num(a.focal_mm)) out.zoom = log(a.focal_mm, r!.zoomMin, r!.zoomMax, 'focal_mm');
  if (num(a.f_number)) out.aperture = 1 - log(a.f_number, r!.apertureMin, r!.apertureMax, 'f_number');
  if (num(a.ev)) {
    const x = (a.ev / r!.exposureRange + 1) / 2;
    if (x < 0 || x > 1) notes.push(`ev clamped to ±${r!.exposureRange}`);
    out.exposure = clamp(x, 0, 1);
  }
  return out;
}

function metricOut(m: MetricPose) {
  return { x: round(m.x), y: round(m.y), z: round(m.z), yaw: round(m.yaw, 1), pitch: round(m.pitch, 1), roll: round(m.roll, 1) };
}

/** 目标位姿越界 → 抛出说明（不截断） */
function checkTarget(m: MetricPose) {
  for (const axis of ['x', 'y', 'z'] as const) {
    if (Math.abs(m[axis]) > POS_RANGE_M + 1e-6) throw new Error(`Target ${axis} = ${round(m[axis])} m is outside ±${POS_RANGE_M} m. Use livecam_set_world_lock and a smaller move, or reset closer to the avatar.`);
  }
  if (Math.abs(m.pitch) > PITCH_RANGE_DEG + 1e-6) throw new Error(`Target pitch ${round(m.pitch, 1)}° is outside ±${PITCH_RANGE_DEG}°.`);
}

function describeProblem(p: PathProblem): string {
  if (p.kind === 'range') return `The path leaves the allowed range at ${p.t} s (${p.axis === 'pitch' ? `pitch beyond ±${PITCH_RANGE_DEG}°` : `${p.axis} beyond ±${POS_RANGE_M} m`}). Nothing was played.`;
  if (p.kind === 'shots') return 'shots must lie inside the duration and be at least 1 s apart. Nothing was played.';
  if (p.kind === 'keys') return 'At least 2 keyframes are required for a custom path. Nothing was played.';
  return 'duration must be between 0.5 and 120 seconds. Nothing was played.';
}

/* ------------------------------ 工具 ------------------------------ */

export function createLiveCamTools(deps: LiveCamToolDeps): Record<string, (a: Args) => Promise<McpToolResult>> {
  /** 打开相机推流页并等它就绪；name 用于画面上的「AI 正在操控」横幅 */
  async function ready(name: string): Promise<LiveCamController> {
    const s = getSettings();
    if (!s.livecam.enabled) throw new Error('VirtualLens2 mode is off. Ask the user to turn it on in Settings > Extra features.');
    if (!s.mcp.livecam) throw new Error('The user has not allowed AI to control Live Cam.');
    let c = getLiveCamController();
    const newlyOpened = !c;
    if (!c) {
      deps.setModuleMode('livecam');
      c = await waitForLiveCamController(5000);
    }
    if (!c) throw new Error('The Live Cam page did not open. Ask the user to switch to Live Cam.');
    if (newlyOpened) {
      const deadline = Date.now() + 1800;
      while (Date.now() < deadline) {
        const st = c.status();
        if (st.osc === 'ok' || st.osc === 'fail' || st.vrchat === 'fail') break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    markAiActivity(name);
    return c;
  }

  function requireOsc(st: LiveCamStatus) {
    if (st.vrchat === 'fail') throw new Error('VRChat is not running.');
    if (st.osc !== 'ok') throw new Error('Cannot reach VRChat OSC. Ask the user to enable OSC in the VRChat action menu (Options > OSC > Enabled).');
  }
  function requireRig(st: LiveCamStatus) {
    requireOsc(st);
    if (st.rig !== 'ok') throw new Error('The current avatar has no VRCPA plugin, so the camera cannot be moved.');
  }
  function requireVl2(st: LiveCamStatus) {
    requireOsc(st);
    if (st.vl2 !== 'ok') throw new Error('The current avatar has no VirtualLens2.');
  }

  /** 移动到目标位姿：duration > 0 时平滑过渡并等待完成 */
  async function moveTo(target: MetricPose, duration: number) {
    const to = fromMetric(target);
    if (duration > 0) {
      const reason = await playPath(transitionPath(getPose(), to, duration), { source: 'ai', label: 'ai:move' });
      if (reason !== 'done') return `stopped (${reason})`;
      return 'done';
    }
    stopPath('ai');
    setPose({ ...getPose(), ...to }, 'user');
    return 'done';
  }

  function stateOf(c: LiveCamController | null, st: LiveCamStatus) {
    const v = c?.vl2() ?? st.vl2Settings;
    const pose = toMetric({ ...getPose() });
    const path = getPathState();
    const shot = getLastShotSize();
    const afMode = typeof v?.afMode === 'number' ? v.afMode : null;
    const distance = typeof v?.distance === 'number' ? v.distance : null;
    return {
      live_cam_page_open: c !== null,
      checks: { vrchat: st.vrchat, osc: st.osc, vrchat_camera_open: st.vrcCamera, virtual_lens2: st.vl2, vrcpa_plugin: st.rig },
      camera: st.camera,
      takeover: st.takeover,
      world_lock: st.worldLocked,
      roll_supported: st.pose?.roll !== undefined,
      pose: st.rig === 'ok' ? metricOut(pose) : null,
      lens: st.lens ? {
        ...lensToReal(st.lens, st.lensRanges),
        ranges: st.lensRanges ? {
          focal_mm: [st.lensRanges.zoomMin, st.lensRanges.zoomMax],
          f_number: [st.lensRanges.apertureMin, st.lensRanges.apertureMax],
          ev: [-st.lensRanges.exposureRange, st.lensRanges.exposureRange],
        } : null,
      } : null,
      focus: v ? {
        mode: distance !== null && distance > 0 ? 'manual' : afMode !== null ? AF_MODES[afMode] ?? null : null,
        distance, lock: v.focusLock, click_to_focus: st.vl2Info?.touch === true,
      } : null,
      visibility: v ? { self: v.localPlayer, others: v.remotePlayer, ui: v.ui, items: v.items } : null,
      vl2: st.vl2Info ? {
        version: st.vl2Info.version,
        resolution: typeof v?.resolution === 'number' ? VL2_RESOLUTION_LABEL[v.resolution] ?? null : null,
      } : null,
      preview: { receiving: st.spout.state === 'receiving', width: st.spout.width, height: st.spout.height, fps: st.spout.fps },
      print_mode: { preferred: getSettings().livecam.printMode, active: st.vrcCameraMode === 5 },
      virtual_camera: {
        driver: st.vcam.driver,
        state: st.vcam.state,
        device_name: st.vcam.deviceName,
        width: st.vcam.width,
        height: st.vcam.height,
        fps: st.vcam.fps,
        connected: st.vcam.connected,
      },
      last_photo: shot ? { width: shot.width, height: shot.height } : null,
      open_in_develop_after_capture: getSettings().livecam.autoEdit,
      camera_move: path.playing || path.stoppedBy
        ? { playing: path.playing, by: path.source, t: round(path.t, 1), duration: round(path.duration, 1), shots_taken: path.shotsTaken, shots_total: path.shotsTotal, stopped_by: path.stoppedBy }
        : null,
      notes: [
        'VRChat photo resolution cannot be read or set over OSC; the user sets it in the in-game camera menu. Detail is limited by the VL2 resolution.',
      ],
    };
  }

  const setFocusMode = (c: LiveCamController, mode: string) => {
    const v = c.vl2();
    if (!v || v.afMode === null || v.distance === null) throw new Error('This VirtualLens2 version does not expose focus controls.');
    if (mode === 'manual') return;
    const i = AF_MODES.indexOf(mode as typeof AF_MODES[number]);
    if (i < 0) throw new Error('mode must be point, face, selfie or manual');
    if ((v.distance ?? 0) > 0) c.setVl2('distance', 0);
    c.setVl2('afMode', i);
  };

  function buildPath(a: Args): { path: CameraPath; label: string } {
    const preset = a.preset as PathPreset;
    if (preset === 'custom') {
      if (!Array.isArray(a.keyframes) || a.keyframes.length < 2) throw new Error('custom needs at least 2 keyframes.');
      const r = getLiveCamController()?.status().lensRanges ?? null;
      const notes: string[] = [];
      const keys: PathKey[] = a.keyframes.map((k: Args) => {
        if (![k.t, k.x, k.y, k.z, k.yaw, k.pitch].every(num)) throw new Error('Each keyframe needs t, x, y, z, yaw and pitch.');
        const lens = realToLens(k, r, notes);
        return {
          t: k.t, pose: { x: k.x, y: k.y, z: k.z, yaw: k.yaw, pitch: k.pitch, roll: num(k.roll) ? k.roll : 0 },
          ...(Object.keys(lens).length ? { lens } : {}),
        };
      });
      return { path: keyframePath(keys, a.ease === 'smooth' ? 'smooth' : 'linear'), label: 'custom' };
    }
    if (!['orbit', 'dolly', 'crane', 'pan'].includes(preset)) throw new Error('preset must be orbit, dolly, crane, pan or custom');
    const base = DEFAULT_PATH_OPTIONS[preset as Exclude<PathPreset, 'custom'>];
    const opts: PathOptions = {
      duration: num(a.duration) ? a.duration : base.duration,
      radius: num(a.radius) ? a.radius : base.radius,
      sweep: num(a.sweep) ? a.sweep : base.sweep,
      distance: num(a.distance) ? a.distance : base.distance,
      height: num(a.height) ? a.height : base.height,
      ease: a.ease === 'linear' ? 'linear' : 'smooth',
    };
    return { path: presetPath(preset as Exclude<PathPreset, 'custom'>, getPose(), opts), label: preset };
  }

  return {
    async livecam_get_state() {
      const c = getLiveCamController();
      const st = c?.status() ?? (await liveCamActions.getStatus());
      return ok(stateOf(c, st));
    },

    async livecam_set_session(a) {
      const c = await ready('livecam_set_session');
      requireOsc(c.status());
      const done: string[] = [];
      if (typeof a.camera === 'boolean') {
        const r = await c.setCamera(a.camera);
        if (!r.ok) throw new Error(r.error === 'vrcCameraClosed'
          ? 'The in-game camera is closed. Ask the user to double-click to open the VRChat camera first, then try again.'
          : `Could not ${a.camera ? 'open' : 'close'} the camera (${r.error}).`);
        done.push(`camera ${a.camera ? 'on' : 'off'}`);
      }
      if (typeof a.takeover === 'boolean') {
        const r = await c.setTakeover(a.takeover);
        if (!r.ok) throw new Error(`Could not change takeover (${r.error}).`);
        done.push(`takeover ${a.takeover ? 'on' : 'off'}`);
      }
      return ok({ ok: true, done, state: stateOf(c, c.status()) });
    },

    async livecam_move(a) {
      const c = await ready('livecam_move');
      const st = c.status();
      requireRig(st);
      const from = toMetric(getPose());
      const b = cameraBasis({ x: 0, y: 0, z: 0, yaw: from.yaw / YAW_RANGE_DEG, pitch: from.pitch / PITCH_RANGE_DEG });
      const f = num(a.forward) ? a.forward : 0;
      const r = num(a.right) ? a.right : 0;
      const u = num(a.up) ? a.up : 0;
      const target: MetricPose = {
        x: from.x + b.forward.x * f + b.right.x * r,
        y: from.y + b.forward.y * f + b.right.y * r + u,
        z: from.z + b.forward.z * f + b.right.z * r,
        yaw: from.yaw + (num(a.yaw) ? a.yaw : 0),
        pitch: from.pitch + (num(a.pitch) ? a.pitch : 0),
        roll: from.roll + (num(a.roll) && st.pose?.roll !== undefined ? a.roll : 0),
      };
      checkTarget(target);
      const result = await moveTo(target, num(a.duration) ? clamp(a.duration, 0, 10) : 0);
      return ok({ ok: result === 'done', result, pose: metricOut(toMetric(getPose())) });
    },

    async livecam_set_pose(a) {
      const c = await ready('livecam_set_pose');
      const st = c.status();
      requireRig(st);
      const from = toMetric(getPose());
      const target: MetricPose = {
        x: num(a.x) ? a.x : from.x, y: num(a.y) ? a.y : from.y, z: num(a.z) ? a.z : from.z,
        yaw: num(a.yaw) ? a.yaw : from.yaw, pitch: num(a.pitch) ? a.pitch : from.pitch,
        roll: num(a.roll) && st.pose?.roll !== undefined ? a.roll : from.roll,
      };
      if (a.look_at && [a.look_at.x, a.look_at.y, a.look_at.z].every(num)) {
        const dx = a.look_at.x - target.x;
        const dy = a.look_at.y - target.y;
        const dz = a.look_at.z - target.z;
        const len = Math.hypot(dx, dy, dz);
        if (len < 0.05) throw new Error('look_at is too close to the camera position.');
        target.pitch = (Math.asin(clamp(-dy / len, -1, 1)) * 180) / Math.PI;
        target.yaw = (Math.atan2(-dx, -dz) * 180) / Math.PI;
      }
      checkTarget(target);
      const result = await moveTo(target, num(a.duration) ? clamp(a.duration, 0, 10) : 0);
      return ok({ ok: result === 'done', result, pose: metricOut(toMetric(getPose())) });
    },

    async livecam_set_lens(a) {
      const c = await ready('livecam_set_lens');
      const st = c.status();
      requireVl2(st);
      const notes: string[] = [];
      const patch = realToLens(a, st.lensRanges, notes);
      if (!Object.keys(patch).length) throw new Error('Give focal_mm, f_number or ev.');
      c.setLens(patch);
      return ok({ ok: true, sent: lensToReal({ ...(st.lens ?? { zoom: 0, aperture: 0, exposure: 0.5 }), ...patch }, st.lensRanges), notes });
    },

    async livecam_set_focus(a) {
      const c = await ready('livecam_set_focus');
      requireVl2(c.status());
      const v = c.vl2();
      if (typeof a.mode === 'string') {
        setFocusMode(c, a.mode);
        if (a.mode === 'manual' && !num(a.distance)) c.setVl2('distance', Math.max(0.01, (v?.distance ?? 0) || 0.35));
      }
      if (num(a.distance)) c.setVl2('distance', a.distance > 0 ? clamp(a.distance, 0.01, 1) : 0);
      if (typeof a.lock === 'boolean') {
        if (v?.focusLock === null || v?.focusLock === undefined) throw new Error('This VirtualLens2 version has no focus lock.');
        c.setVl2('focusLock', a.lock);
      }
      if (a.point && num(a.point.x) && num(a.point.y)) {
        if (c.status().vl2Info?.touch !== true) throw new Error('Click-to-focus needs VirtualLens2 2.10.2 or later.');
        const r = await c.touch(clamp(a.point.x, 0, 1), clamp(a.point.y, 0, 1));
        if (!r.ok) throw new Error(`Could not focus on the point (${r.error}).`);
      }
      return ok({ ok: true });
    },

    async livecam_set_world_lock(a) {
      const c = await ready('livecam_set_world_lock');
      const st = c.status();
      requireRig(st);
      if (st.worldLocked === null) throw new Error('This plugin version has no world lock.');
      const done = await c.setWorldLock(a.locked === true);
      if (!done) throw new Error('VRChat did not confirm the world lock change.');
      return ok({ ok: true, world_lock: a.locked === true });
    },

    async livecam_set_visibility(a) {
      const c = await ready('livecam_set_visibility');
      requireVl2(c.status());
      const v = c.vl2();
      const map: Array<[string, Vl2SettingName]> = [['self', 'localPlayer'], ['others', 'remotePlayer'], ['ui', 'ui'], ['items', 'items']];
      const changed: string[] = [];
      const unsupported: string[] = [];
      for (const [arg, name] of map) {
        if (typeof a[arg] !== 'boolean') continue;
        if (v?.[name] === null || v?.[name] === undefined) { unsupported.push(arg); continue; }
        c.setVl2(name, a[arg]);
        changed.push(arg);
      }
      return ok({ ok: unsupported.length === 0, changed, unsupported, note: 'Restored to the original settings when the session ends.' });
    },

    async livecam_set_grade(a) {
      await ready('livecam_set_grade');
      if (!a.adjustments || typeof a.adjustments !== 'object') throw new Error('adjustments must be an object');
      const blocked = Object.keys(a.adjustments).filter((k) => !GRADE_KEYS.includes(k as keyof DevelopParams));
      if (blocked.length) throw new Error(`Not available on the live preview: ${blocked.join(', ')}. Allowed: ${GRADE_KEYS.join(', ')}.`);
      if (a.reset_first) resetLiveParams();
      const notes: string[] = [];
      const next = deps.applyPatch(getLiveParamsSnapshot(), a.adjustments, notes);
      const patch: Partial<DevelopParams> = {};
      for (const k of GRADE_KEYS) (patch as Record<string, unknown>)[k] = (next as unknown as Record<string, unknown>)[k];
      updateLiveParams(patch);
      return ok({ ok: true, changed: Object.keys(a.adjustments), notes });
    },

    async livecam_play_path(a) {
      const c = await ready('livecam_play_path');
      const st = c.status();
      requireRig(st);
      const { path, label } = buildPath(a);
      const shots = Array.isArray(a.shots) ? a.shots.filter(num) : [];
      if (shots.length && st.camera !== 'on') throw new Error('Open the camera (livecam_set_session camera=true) before planning shots.');
      const problem = validatePath(path, shots);
      if (problem) throw new Error(describeProblem(problem));
      const lock = a.lock_world !== false && st.worldLocked === false;
      if (lock && !(await c.setWorldLock(true))) throw new Error('Could not turn on world lock. Set lock_world=false to play without it.');
      if (label === 'custom') {
        const reason = await playPath(transitionPath(getPose(), path.sample(0).pose), { source: 'ai', label: 'ai:move' });
        if (reason !== 'done') throw new Error(`Stopped before the move started (${reason}).`);
      }
      void playPath(path, { source: 'ai', label: `ai:${label}`, shots, capture: () => c.capture() });
      return ok({ ok: true, started: label, duration: round(path.duration, 1), shots, world_lock: lock || st.worldLocked === true,
        note: 'Playing. Poll livecam_get_state for camera_move progress. Any user input stops it.' });
    },

    async livecam_stop_path() {
      const was = getPathState().playing;
      stopPath('ai');
      return ok({ ok: true, was_playing: was });
    },

    async livecam_capture() {
      const c = await ready('livecam_capture');
      const st = c.status();
      requireOsc(st);
      if (st.camera !== 'on') throw new Error('The camera is not open. Use livecam_set_session camera=true first.');
      const shot = await c.capture();
      if (!shot) throw new Error('The shutter did not fire (VRChat allows one photo per second). Try again shortly.');
      return ok({ ok: true, opens_in_develop: getSettings().livecam.autoEdit });
    },

    async livecam_get_preview(a) {
      const c = await ready('livecam_get_preview');
      const canvas = c.canvas();
      if (!canvas || !c.hasFrame()) throw new Error('No live frame. Open the camera and turn on the preview first.');
      const max = num(a.max_size) ? clamp(Math.round(a.max_size), 256, 1536) : 1024;
      const scale = Math.min(1, max / Math.max(canvas.width, canvas.height));
      const w = Math.max(1, Math.round(canvas.width * scale));
      const h = Math.max(1, Math.round(canvas.height * scale));
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const g = off.getContext('2d');
      if (!g) throw new Error('Could not read the live frame.');
      g.drawImage(canvas, 0, 0, w, h);
      const image = g.getImageData(0, 0, w, h);
      // 推流画面可能有其他玩家：总是自动遮挡；遮挡不可用时不发图
      const privacy = { ...getSettings().mcp.privacy, auto: true };
      const report = await buildAiView({ image, photo: null, crop: null }, privacy);
      return { content: [text({ width: w, height: h, note: 'Live frame with the current grade; guides are not included.' }), ...aiViewContent(report, 'image/jpeg')] };
    },

    async livecam_set_advanced(a) {
      const c = await ready('livecam_set_advanced');
      requireVl2(c.status());
      const v = c.vl2();
      const set = (name: Vl2SettingName, value: number | boolean | undefined, label: string, unsupported: string[]) => {
        if (value === undefined) return;
        if (v?.[name] === null || v?.[name] === undefined) { unsupported.push(label); return; }
        c.setVl2(name, value);
      };
      const unsupported: string[] = [];
      const idx = (list: readonly string[], value: unknown, label: string) => {
        if (value === undefined) return undefined;
        if (typeof value !== 'string' || !list.includes(value)) {
          throw new Error(`Invalid ${label}: expected one of ${list.join(', ')}.`);
        }
        return list.indexOf(value);
      };
      if (a.depth_enabler !== undefined && typeof a.depth_enabler !== 'boolean') {
        throw new Error('Invalid depth_enabler: expected boolean.');
      }
      set('resolution', idx(['FHD', 'QHD', '4K', '8K'], a.resolution, 'resolution'), 'resolution', unsupported);
      set('afSpeed', idx(SPEEDS, a.af_speed, 'af_speed'), 'af_speed', unsupported);
      set('trackingSpeed', idx(SPEEDS, a.tracking_speed, 'tracking_speed'), 'tracking_speed', unsupported);
      set('farPlane', idx(['default', 'x10', 'x100'], a.far_plane, 'far_plane'), 'far_plane', unsupported);
      set('depthEnabler', typeof a.depth_enabler === 'boolean' ? a.depth_enabler : undefined, 'depth_enabler', unsupported);
      set('depthCleaner', idx(['off', 'nearest', 'farthest'], a.depth_cleaner, 'depth_cleaner'), 'depth_cleaner', unsupported);
      return ok({ ok: unsupported.length === 0, unsupported, note: 'Restored to the original settings when the session ends. VRChat photo resolution must still be set in-game.' });
    },
  };
}
