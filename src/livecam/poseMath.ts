import type { LivePose } from './types';

export const POS_RANGE_M = 10;      // 参数 ±1 = ±10 米
export const YAW_RANGE_DEG = 180;
export const PITCH_RANGE_DEG = 80;
export const ROLL_RANGE_DEG = 180;

export const ZERO_POSE: Readonly<Required<LivePose>> = Object.freeze({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MoveInput {
  forward: number; // -1..1
  right: number;   // -1..1
  lift: number;    // -1..1（沿 Anchor +Y）
}

export interface LookInput {
  yawDeg: number;   // 本次增量（度，正值右转）
  pitchDeg: number; // 本次增量（度，正值低头）
}

const DEADZONE = 0.12;
const JOYSTICK_EXP = 1.6;
const SPEED_MIN = 0.1;
const SPEED_MAX = 10;

function isFinitePose(p: LivePose): boolean {
  return (
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    Number.isFinite(p.z) &&
    Number.isFinite(p.yaw) &&
    Number.isFinite(p.pitch)
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function cleanZero(v: number): number {
  return Object.is(v, -0) ? 0 : v;
}

/** 回绕 yaw 参数到 [-1, 1)（±180° 是同一朝向，跨边界连续） */
export function wrapYaw(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0;
  const wrapped = ((((yaw + 1) % 2) + 2) % 2) - 1;
  return cleanZero(wrapped);
}

/**
 * 计算镜头在 Anchor 坐标系下的三个正交基向量。
 * 零位：镜头在模型视点正前方 1 米处看向模型，forward=(0,0,-1)，right=(-1,0,0)，up=(0,1,0)。
 */
export function cameraBasis(pose: LivePose): { forward: Vec3; right: Vec3; up: Vec3 } {
  const yaw = Number.isFinite(pose.yaw) ? pose.yaw : 0;
  const pitch = Number.isFinite(pose.pitch) ? pose.pitch : 0;
  const psi = (yaw * YAW_RANGE_DEG * Math.PI) / 180;
  const theta = (pitch * PITCH_RANGE_DEG * Math.PI) / 180;
  const sinPsi = Math.sin(psi);
  const cosPsi = Math.cos(psi);
  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);

  return {
    forward: {
      x: cleanZero(-sinPsi * cosTheta),
      y: cleanZero(-sinTheta),
      z: cleanZero(-cosPsi * cosTheta),
    },
    right: {
      x: cleanZero(-cosPsi),
      y: 0,
      z: cleanZero(sinPsi),
    },
    up: {
      x: cleanZero(-sinPsi * sinTheta),
      y: cleanZero(cosTheta),
      z: cleanZero(-cosPsi * sinTheta),
    },
  };
}

/** 按速度与时长推进位姿；返回新位姿与是否碰到位置边界。不修改入参。 */
export function integrate(
  pose: LivePose,
  move: MoveInput,
  look: LookInput,
  speedMps: number,
  dtSec: number,
): { pose: LivePose; atEdge: boolean } {
  if (
    !isFinitePose(pose) ||
    !Number.isFinite(move.forward) ||
    !Number.isFinite(move.right) ||
    !Number.isFinite(move.lift) ||
    !Number.isFinite(look.yawDeg) ||
    !Number.isFinite(look.pitchDeg) ||
    !Number.isFinite(speedMps) ||
    !Number.isFinite(dtSec)
  ) {
    return { pose: { ...pose }, atEdge: false };
  }

  const nextYawDeg = pose.yaw * YAW_RANGE_DEG + look.yawDeg;
  const nextYaw = wrapYaw(nextYawDeg / YAW_RANGE_DEG);
  const nextPitchDeg = clamp(pose.pitch * PITCH_RANGE_DEG + look.pitchDeg, -PITCH_RANGE_DEG, PITCH_RANGE_DEG);
  const nextPitch = cleanZero(nextPitchDeg / PITCH_RANGE_DEG);

  const oriented: LivePose = { ...pose, yaw: nextYaw, pitch: nextPitch };
  const basis = cameraBasis(oriented);
  const dist = speedMps * dtSec;

  const dxM = (basis.forward.x * move.forward + basis.right.x * move.right) * dist;
  const dyM = (basis.forward.y * move.forward + basis.right.y * move.right + move.lift) * dist;
  const dzM = (basis.forward.z * move.forward + basis.right.z * move.right) * dist;

  const rawX = pose.x + dxM / POS_RANGE_M;
  const rawY = pose.y + dyM / POS_RANGE_M;
  const rawZ = pose.z + dzM / POS_RANGE_M;

  const x = cleanZero(clamp(rawX, -1, 1));
  const y = cleanZero(clamp(rawY, -1, 1));
  const z = cleanZero(clamp(rawZ, -1, 1));
  const atEdge = rawX < -1 || rawX > 1 || rawY < -1 || rawY > 1 || rawZ < -1 || rawZ > 1;

  return {
    pose: { ...pose, x, y, z, yaw: nextYaw, pitch: nextPitch },
    atEdge,
  };
}

/** 滚轮每格沿 forward 移动 speed × 0.25 米；notches > 0 = 前进 */
export function wheelStep(pose: LivePose, notches: number, speedMps: number): { pose: LivePose; atEdge: boolean } {
  if (!Number.isFinite(notches) || !Number.isFinite(speedMps)) {
    return { pose: { ...pose }, atEdge: false };
  }
  return integrate(pose, { forward: notches, right: 0, lift: 0 }, { yawDeg: 0, pitchDeg: 0 }, speedMps * 0.25, 1);
}

/** 屏幕像素偏移 → 单位圆向量（y 向上为正），不做死区 */
export function joystickVector(dx: number, dy: number, radius: number): { x: number; y: number } {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(radius) || radius <= 0) {
    return { x: 0, y: 0 };
  }
  const nx = dx / radius;
  const ny = -dy / radius;
  const mag = Math.hypot(nx, ny);
  if (mag <= 1) return { x: cleanZero(nx), y: cleanZero(ny) };
  return { x: cleanZero(nx / mag), y: cleanZero(ny / mag) };
}

/** 摇杆死区 0.12 + 幅度曲线 m^1.6 */
export function shapeJoystick(v: { x: number; y: number }): { x: number; y: number } {
  if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return { x: 0, y: 0 };
  const mag = Math.hypot(v.x, v.y);
  if (mag <= DEADZONE) return { x: 0, y: 0 };
  const clamped = Math.min(1, mag);
  const norm = (clamped - DEADZONE) / (1 - DEADZONE);
  const shaped = Math.pow(norm, JOYSTICK_EXP);
  return {
    x: cleanZero((v.x / mag) * shaped),
    y: cleanZero((v.y / mag) * shaped),
  };
}

/** 移动速度滑块 0..100 → 0.1..10 米/秒（默认 s=50 → 1 米/秒） */
export function speedFromSlider(s: number): number {
  if (!Number.isFinite(s)) return 1;
  const clamped = clamp(s, 0, 100);
  return SPEED_MIN * Math.pow(SPEED_MAX / SPEED_MIN, clamped / 100);
}

/** 移动速度 0.1..10 米/秒 → 滑块 0..100 */
export function sliderFromSpeed(v: number): number {
  if (!Number.isFinite(v)) return 50;
  const clamped = clamp(v, SPEED_MIN, SPEED_MAX);
  return (Math.log(clamped / SPEED_MIN) / Math.log(SPEED_MAX / SPEED_MIN)) * 100;
}

export function poseEquals(a: LivePose, b: LivePose, eps = 1e-4): boolean {
  return (
    Math.abs(a.x - b.x) < eps &&
    Math.abs(a.y - b.y) < eps &&
    Math.abs(a.z - b.z) < eps &&
    Math.abs(a.yaw - b.yaw) < eps &&
    Math.abs(a.pitch - b.pitch) < eps &&
    Math.abs((a.roll ?? 0) - (b.roll ?? 0)) < eps
  );
}
