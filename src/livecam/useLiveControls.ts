import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { getPose, setPose } from './pose';
import { integrate, shapeJoystick, wheelStep } from './poseMath';
import { getSettings } from '../settings/settings';
import type { LookDir } from './types';

export interface UseLiveControlsOptions {
  targetRef: RefObject<HTMLElement | null>;  // 画布容器：滚轮、右键、指针锁定
  enabled: boolean;                          // status.rig === 'ok'
  active: boolean;                           // 推流页可见
  speedMps: number;
  sensitivityDegPerPx?: number;              // 默认 0.15
  onFirstInput: () => void;                  // 每次「从静止到开始操作」时调用一次，用于触发自动接管或提示
  onCapture: () => void;                     // Space or left-click during pointer-locked control
}

export interface LiveControls {
  pointerLocked: boolean;
  atEdge: boolean;
  setJoystick(v: { x: number; y: number }): void;   // 面板摇杆（原始向量，内部 shapeJoystick）
  setLift(dir: -1 | 0 | 1): void;
  setLook(dir: LookDir, pressed: boolean): void;
}

const EDGE_HOLD_MS = 1200;
const BUTTON_LOOK_DEG_PER_SEC = 60;
const MAX_DT_SEC = 0.1;
const MOVE_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE'];

/** 运动优先：手动操控也每帧直发；自动 / 操控优先保持 33 ms 节流 */
const motionOpts = () => (getSettings().livecam.motion === 'motion' ? { immediate: true } : {});

function isTextEditable(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return false;
}

function isInteractiveForSpace(el: Element | null): boolean {
  if (!el) return false;
  if (isTextEditable(el)) return true;
  const tag = el.tagName;
  if (tag === 'BUTTON' || tag === 'SELECT' || tag === 'A') return true;
  const role = el.getAttribute('role');
  if (role === 'switch' || role === 'slider' || role === 'checkbox' || role === 'button' || role === 'radio') return true;
  return false;
}

function wheelDeltaToNotches(e: WheelEvent): number {
  if (e.deltaMode === 1) return -e.deltaY / 3;       // 行模式
  if (e.deltaMode === 2) return -e.deltaY * 3;       // 页模式
  return -e.deltaY / 100;                            // 像素模式 100px = 1 格
}

export function useLiveControls({
  targetRef,
  enabled,
  active,
  speedMps,
  sensitivityDegPerPx = 0.15,
  onFirstInput,
  onCapture,
}: UseLiveControlsOptions): LiveControls {
  const [pointerLocked, setPointerLocked] = useState(false);
  const [atEdge, setAtEdge] = useState(false);

  const enabledRef = useRef(enabled);
  const activeRef = useRef(active);
  const speedRef = useRef(speedMps);
  const sensRef = useRef(sensitivityDegPerPx);
  const onFirstInputRef = useRef(onFirstInput);
  const onCaptureRef = useRef(onCapture);
  const pointerLockedRef = useRef(false);
  const rightButtonHeldRef = useRef(false);

  enabledRef.current = enabled;
  activeRef.current = active;
  speedRef.current = speedMps;
  sensRef.current = sensitivityDegPerPx;
  onFirstInputRef.current = onFirstInput;
  onCaptureRef.current = onCapture;

  const keysRef = useRef(new Set<string>());
  const joystickRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const liftRef = useRef<-1 | 0 | 1>(0);
  const lookButtonsRef = useRef<Record<LookDir, boolean>>({ up: false, down: false, left: false, right: false });
  const pendingMouseRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const rafRef = useRef<number>(0);
  const lastFrameTimeRef = useRef<number>(0);
  const edgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleRef = useRef<boolean>(true);

  const markEdge = useCallback(() => {
    setAtEdge(true);
    if (edgeTimerRef.current !== null) clearTimeout(edgeTimerRef.current);
    edgeTimerRef.current = setTimeout(() => {
      edgeTimerRef.current = null;
      setAtEdge(false);
    }, EDGE_HOLD_MS);
  }, []);

  const hasContinuousInput = useCallback(() => {
    const k = keysRef.current;
    if (pointerLockedRef.current && MOVE_KEYS.some(code => k.has(code))) return true;
    const j = joystickRef.current;
    if (j.x !== 0 || j.y !== 0) return true;
    if (liftRef.current !== 0) return true;
    const lb = lookButtonsRef.current;
    if (lb.up || lb.down || lb.left || lb.right) return true;
    if (pendingMouseRef.current.dx !== 0 || pendingMouseRef.current.dy !== 0) return true;
    return false;
  }, []);

  const notifyIfTransitioningFromIdle = useCallback(() => {
    if (!enabledRef.current) return;
    if (idleRef.current) {
      idleRef.current = false;
      onFirstInputRef.current();
    }
  }, []);

  const tickRef = useRef<(now: number) => void>(() => {});
  tickRef.current = (now: number) => {
    rafRef.current = 0;
    if (!enabledRef.current || !activeRef.current) {
      idleRef.current = true;
      return;
    }

    const dt = lastFrameTimeRef.current > 0 ? Math.min(MAX_DT_SEC, Math.max(0, (now - lastFrameTimeRef.current) / 1000)) : 1 / 60;
    lastFrameTimeRef.current = now;

    const k = keysRef.current;
    const locked = pointerLockedRef.current;
    const kbForward = locked ? (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0) : 0;
    const kbRight = locked ? (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) : 0;
    const kbLift = locked ? (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0) : 0;
    const boost = locked && (k.has('ShiftLeft') || k.has('ShiftRight')) ? 3 : 1;

    const j = joystickRef.current;
    const forward = kbForward * boost + j.y;
    const right = kbRight * boost + j.x;
    const lift = kbLift * boost + liftRef.current;

    const lb = lookButtonsRef.current;
    const btnYawDeg = ((lb.right ? 1 : 0) - (lb.left ? 1 : 0)) * BUTTON_LOOK_DEG_PER_SEC * dt;
    const btnPitchDeg = ((lb.down ? 1 : 0) - (lb.up ? 1 : 0)) * BUTTON_LOOK_DEG_PER_SEC * dt;

    const mouseDx = pendingMouseRef.current.dx;
    const mouseDy = pendingMouseRef.current.dy;
    pendingMouseRef.current.dx = 0;
    pendingMouseRef.current.dy = 0;

    const yawDeg = btnYawDeg + mouseDx * sensRef.current;
    const pitchDeg = btnPitchDeg + mouseDy * sensRef.current;

    const anyMove = forward !== 0 || right !== 0 || lift !== 0 || yawDeg !== 0 || pitchDeg !== 0;
    if (anyMove) {
      const res = integrate(getPose(), { forward, right, lift }, { yawDeg, pitchDeg }, speedRef.current, dt);
      setPose(res.pose, 'user', motionOpts());
      if (res.atEdge) markEdge();
    }

    if (hasContinuousInput()) {
      rafRef.current = requestAnimationFrame((t) => tickRef.current(t));
    } else {
      lastFrameTimeRef.current = 0;
      idleRef.current = true;
    }
  };

  const ensureLoop = useCallback(() => {
    if (!enabledRef.current || !activeRef.current) return;
    if (!rafRef.current) {
      lastFrameTimeRef.current = performance.now();
      rafRef.current = requestAnimationFrame((t) => tickRef.current(t));
    }
  }, []);

  const releaseSceneInput = useCallback(() => {
    rightButtonHeldRef.current = false;
    keysRef.current.clear();
    pendingMouseRef.current = { dx: 0, dy: 0 };
    pointerLockedRef.current = false;
    setPointerLocked(false);
    const el = targetRef.current;
    if (el && document.pointerLockElement === el) document.exitPointerLock();
    if (!hasContinuousInput()) idleRef.current = true;
  }, [targetRef, hasContinuousInput]);

  const clearAllInputs = useCallback(() => {
    joystickRef.current = { x: 0, y: 0 };
    liftRef.current = 0;
    lookButtonsRef.current = { up: false, down: false, left: false, right: false };
    lastFrameTimeRef.current = 0;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    releaseSceneInput();
  }, [releaseSceneInput]);

  // active=false 或 enabled=false 时清空状态并退出指针锁定
  useEffect(() => {
    if (!active || !enabled) {
      clearAllInputs();
    }
  }, [active, enabled, clearAllInputs]);

  // 卸载时清理
  useEffect(() => {
    return () => {
      clearAllInputs();
      if (edgeTimerRef.current !== null) {
        clearTimeout(edgeTimerRef.current);
        edgeTimerRef.current = null;
      }
    };
  }, [clearAllInputs]);

  // 目标元素：右键指针锁定、右键菜单禁止、滚轮前后移动
  useEffect(() => {
    const el = targetRef.current;
    if (!el) return;

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 2) return;
      if (!enabledRef.current || !activeRef.current) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      rightButtonHeldRef.current = true;
      try {
        void Promise.resolve(el.requestPointerLock?.()).catch(() => {});
      } catch {
        /* 浏览器拒绝锁定 */
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 2 && rightButtonHeldRef.current) releaseSceneInput();
    };

    const onWheel = (e: WheelEvent) => {
      if (!enabledRef.current || !activeRef.current) return;
      e.preventDefault();
      const notches = wheelDeltaToNotches(e);
      if (!Number.isFinite(notches) || notches === 0) return;
      notifyIfTransitioningFromIdle();
      const res = wheelStep(getPose(), notches, speedRef.current);
      setPose(res.pose, 'user', motionOpts());
      if (res.atEdge) markEdge();
      if (!hasContinuousInput()) idleRef.current = true;
    };

    el.addEventListener('contextmenu', onContextMenu);
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointercancel', releaseSceneInput);
    window.addEventListener('mouseup', onMouseUp);
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el.removeEventListener('contextmenu', onContextMenu);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointercancel', releaseSceneInput);
      window.removeEventListener('mouseup', onMouseUp);
      el.removeEventListener('wheel', onWheel);
    };
  }, [targetRef, notifyIfTransitioningFromIdle, markEdge, hasContinuousInput, releaseSceneInput]);

  // 全局 pointerlockchange / mousemove / 键盘 / 失焦防卡键
  useEffect(() => {
    const onPointerLockChange = () => {
      const el = targetRef.current;
      const locked = Boolean(el && document.pointerLockElement === el);
      if (!locked) {
        if (pointerLockedRef.current) releaseSceneInput();
        return;
      }
      if (!rightButtonHeldRef.current) {
        document.exitPointerLock();
        return;
      }
      pointerLockedRef.current = true;
      setPointerLocked(true);
      if (hasContinuousInput()) {
        notifyIfTransitioningFromIdle();
        ensureLoop();
      }
    };

    const onPointerLockError = () => {
      if (rightButtonHeldRef.current) releaseSceneInput();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!pointerLockedRef.current || !enabledRef.current || !activeRef.current) return;
      if (e.movementX === 0 && e.movementY === 0) return;
      notifyIfTransitioningFromIdle();
      pendingMouseRef.current.dx += e.movementX;
      pendingMouseRef.current.dy += e.movementY;
      ensureLoop();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
      if (document.querySelector('[role="dialog"]')) return;
      const activeEl = document.activeElement;
      if (isTextEditable(activeEl)) return;

      if (e.code === 'Space') {
        if (pointerLockedRef.current || !isInteractiveForSpace(activeEl)) {
          e.preventDefault();
          if (!e.repeat) onCaptureRef.current();
        }
        return;
      }

      if (!rightButtonHeldRef.current || !enabledRef.current) return;
      const movesCamera = MOVE_KEYS.includes(e.code);
      if (!movesCamera && e.code !== 'ShiftLeft' && e.code !== 'ShiftRight') return;
      e.preventDefault();
      // A key can arrive before Chromium acknowledges pointer lock.
      keysRef.current.add(e.code);
      if (movesCamera && pointerLockedRef.current) {
        notifyIfTransitioningFromIdle();
        ensureLoop();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onVisibility = () => {
      if (document.hidden) clearAllInputs();
    };

    document.addEventListener('pointerlockchange', onPointerLockChange);
    document.addEventListener('pointerlockerror', onPointerLockError);
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || !activeRef.current || !pointerLockedRef.current || !rightButtonHeldRef.current) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      onCaptureRef.current();
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearAllInputs);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      document.removeEventListener('pointerlockerror', onPointerLockError);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearAllInputs);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [targetRef, clearAllInputs, ensureLoop, hasContinuousInput, notifyIfTransitioningFromIdle, releaseSceneInput]);

  const setJoystick = useCallback(
    (v: { x: number; y: number }) => {
      if (!enabledRef.current) return;
      const shaped = shapeJoystick(v);
      joystickRef.current = shaped;
      if (shaped.x !== 0 || shaped.y !== 0) {
        notifyIfTransitioningFromIdle();
        ensureLoop();
      } else if (!hasContinuousInput()) {
        idleRef.current = true;
      }
    },
    [ensureLoop, hasContinuousInput, notifyIfTransitioningFromIdle],
  );

  const setLift = useCallback(
    (dir: -1 | 0 | 1) => {
      if (!enabledRef.current) return;
      liftRef.current = dir;
      if (dir !== 0) {
        notifyIfTransitioningFromIdle();
        ensureLoop();
      } else if (!hasContinuousInput()) {
        idleRef.current = true;
      }
    },
    [ensureLoop, hasContinuousInput, notifyIfTransitioningFromIdle],
  );

  const setLook = useCallback(
    (dir: LookDir, pressed: boolean) => {
      if (!enabledRef.current) return;
      lookButtonsRef.current[dir] = pressed;
      if (pressed) {
        notifyIfTransitioningFromIdle();
        ensureLoop();
      } else if (!hasContinuousInput()) {
        idleRef.current = true;
      }
    },
    [ensureLoop, hasContinuousInput, notifyIfTransitioningFromIdle],
  );

  return {
    pointerLocked,
    atEdge,
    setJoystick,
    setLift,
    setLook,
  };
}
