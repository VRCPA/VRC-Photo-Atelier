import React, { useEffect, useRef, useState } from 'react';
import { Button, Popover } from '@heroui/react';
import {
  Camera, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ChevronsDown, ChevronsUp, ExternalLink,
  Focus, LocateFixed, Lock, LockOpen, MousePointerClick,
} from 'lucide-react';
import { guideAnchor } from '../../guide/anchors';
import { useT, type DictKey } from '../../i18n';
import { canStepLensValue, lensDisplay, lensFromSlider, lensToFineSlider, stepLensValue } from '../../livecam/lens';
import { VL2_BOOTH_URL, VRCPA_VL2_PLUGIN_URL } from '../../livecam/links';
import { usePose, usePoseRoll } from '../../livecam/pose';
import { PITCH_RANGE_DEG, POS_RANGE_M, ROLL_RANGE_DEG, YAW_RANGE_DEG, speedFromSlider } from '../../livecam/poseMath';
import { sessionLine } from '../../livecam/readiness';
import type { LiveCamStatus, LiveLens, LookDir, Vl2SettingName, Vl2Settings } from '../../livecam/types';
import { Segmented, Tip, TipTrigger, Toggle } from '../ui';
import { LiveCamChecklist } from './LiveCamChecklist';
import { LiveCamDebugWindow } from './LiveCamDebugWindow';
import { LiveCamJoystick } from './LiveCamJoystick';
import { LiveSlider } from './LiveSlider';
import '../../styles/livecam-panel.css';

export interface LiveCamControlPanelProps {
  status: LiveCamStatus;
  // A · 会话
  cameraBusy: boolean;
  onCameraChange: (on: boolean) => void;
  preview: boolean;
  onPreviewChange: (on: boolean) => void;
  takeoverBusy: boolean;
  onTakeoverChange: (on: boolean) => void;
  markerBusy: boolean;
  onMarkerChange: (on: boolean) => void;
  onOpenHelp: () => void;
  // B · 机位
  moveEnabled: boolean;
  onJoystick: (v: { x: number; y: number }) => void;
  onLift: (dir: -1 | 0 | 1) => void;
  onLook: (dir: LookDir, pressed: boolean) => void;
  speedSlider: number;
  onSpeedSliderChange: (v: number) => void;
  onRollChange: (degrees: number) => void;
  onResetPose: () => void;
  worldLockBusy: boolean;
  onWorldLockChange: (on: boolean) => void;
  // C · 镜头 · 对焦
  lens: LiveLens;
  onLensChange: (patch: Partial<LiveLens>) => void;
  vl2: Vl2Settings | null;
  onVl2: (name: Vl2SettingName, value: boolean | number) => void;
  // D · 拍摄
  canCapture: boolean;
  shutterBusy: boolean;
  capturing: boolean;
  countdown: number | null;
  onCapture: () => void;
  autoEdit: boolean;
  onAutoEditChange: (v: boolean) => void;
  timer: boolean;
  onTimerChange: (v: boolean) => void;
}

type FocusMode = 'point' | 'face' | 'selfie' | 'manual';
const AF_MODES: FocusMode[] = ['point', 'face', 'selfie'];

export const LiveCamControlPanel: React.FC<LiveCamControlPanelProps> = (p) => {
  const t = useT();
  return (
    <footer className="livecam-deck" aria-label={t('top.livecam')} {...guideAnchor('livecam-panel')}>
      <SessionBlock {...p} />
      <MoveBlock {...p} />
      <LensBlock {...p} />
      <ShootBlock {...p} />
    </footer>
  );
};

/* ------------------------------ A · 会话 ------------------------------ */

function SessionBlock(p: LiveCamControlPanelProps) {
  const t = useT();
  const s = p.status;
  const on = s.camera === 'on';
  const spoutOnly = on && s.vrcCamera === 'fail';
  const isPrint = s.vrcCameraMode === 5;
  const camDescKey: DictKey = !on
    ? 'livecam.cam.offDesc'
    : spoutOnly
      ? (s.spout.state === 'receiving' ? 'livecam.cam.onSpoutOnlyDesc' : 'livecam.cam.waitingSpoutOnlyDesc')
      : s.spout.state === 'receiving'
        ? (isPrint ? 'livecam.cam.onPrintDesc' : 'livecam.cam.onDesc')
        : (isPrint ? 'livecam.cam.waitingPrintDesc' : 'livecam.cam.waitingDesc');
  const moving = s.camera === 'opening' || s.camera === 'closing';
  const line = sessionLine(s, p.preview);
  const lineText = line.kind === 'ready'
    ? t('livecam.line.ready', { w: line.width, h: line.height, fps: line.fps })
    : line.kind === 'notReady' ? t('livecam.line.notReady', { n: line.remaining })
      : t(`livecam.line.${line.kind}` as DictKey);
  const takeoverReady = s.vl2 === 'ok' && s.rig === 'ok';
  return (
    <section className="livecam-blk livecam-blk-session" aria-label={t('livecam.block.session')} {...guideAnchor('livecam-link')}>
      <h3 className="livecam-blk-title">{t('livecam.block.session')}</h3>
      <div className="livecam-cam" data-state={s.camera}>
        <span className="livecam-cam-dot" aria-hidden />
        <div className="livecam-cam-text">
          <strong>{t(`livecam.cam.${s.camera}` as DictKey)}</strong>
          <small>{t(camDescKey)}</small>
        </div>
        <Tip tip={t('livecam.cameraTip')} placement="top">
          <Button
            size="sm"
            variant={on ? 'secondary' : 'primary'}
            className="livecam-cam-btn"
            aria-pressed={on || s.camera === 'opening'}
            isDisabled={p.cameraBusy || moving || (!on && s.osc !== 'ok')}
            onPress={() => p.onCameraChange(!on)}
          >
            {t(on ? 'livecam.cam.close' : 'livecam.cam.open')}
          </Button>
        </Tip>
      </div>
      <div className="livecam-line" data-tone={line.tone}>
        <span className="livecam-line-dot" aria-hidden />
        <span className="livecam-line-text">{lineText}</span>
        <Popover>
          <Button size="sm" variant="ghost" className="livecam-line-more">{t('livecam.line.details')}</Button>
          <Popover.Content placement="top" className="livecam-ck-popover">
            <Popover.Dialog aria-label={t('livecam.ready.title')}>
              <LiveCamChecklist status={s} variant="compact" onEnableCamera={() => p.onCameraChange(true)} onOpenHelp={p.onOpenHelp} />
            </Popover.Dialog>
          </Popover.Content>
        </Popover>
      </div>
      <Row label={t('livecam.preview')} tip={t('livecam.previewTip')}>
        <Toggle ariaLabel={t('livecam.preview')} isSelected={p.preview} onChange={p.onPreviewChange} />
      </Row>
      <Row label={t('livecam.takeover')} tip={t(takeoverReady ? 'livecam.takeoverTip' : s.vl2 !== 'ok' ? 'livecam.err.noVl2' : 'livecam.err.noRig')}>
        <Toggle ariaLabel={t('livecam.takeover')} isSelected={s.takeover} isDisabled={p.takeoverBusy || !takeoverReady} onChange={p.onTakeoverChange} />
      </Row>
      {s.markerVisible !== null && (
        <Row label={t('livecam.marker')} tip={t(s.osc !== 'ok' ? 'livecam.err.oscUnavailable' : 'livecam.markerTip')}>
          <Toggle
            ariaLabel={t('livecam.marker')}
            isSelected={s.markerVisible === true}
            isDisabled={s.osc !== 'ok' || p.markerBusy}
            onChange={p.onMarkerChange}
          />
        </Row>
      )}
    </section>
  );
}

function Row({ label, tip, children }: { label: string; tip: string; children: React.ReactNode }) {
  return (
    <Tip tip={tip} placement="top">
      <TipTrigger as="div" className="livecam-row" tabIndex={-1}>
        <span className="livecam-row-label">{label}</span>
        {children}
      </TipTrigger>
    </Tip>
  );
}

/* ------------------------------ B · 机位 ------------------------------ */

function MoveBlock(p: LiveCamControlPanelProps) {
  const t = useT();
  const s = p.status;
  const roll = usePoseRoll();
  const rigOk = s.rig === 'ok';
  const rollSupported = rigOk && s.pose?.roll !== undefined;
  const lockSupported = s.worldLocked !== null;
  const lockTip = s.osc !== 'ok' ? 'livecam.err.oscUnavailable' : lockSupported ? 'livecam.worldLockTip' : 'livecam.err.noWorldLock';
  const reason: { text: DictKey; link: { label: DictKey; href?: string } } | null = s.osc !== 'ok' ? null
    : !rigOk ? { text: 'livecam.reason.noRig', link: { label: 'livecam.help' } }
      : !rollSupported || !lockSupported ? { text: 'livecam.reason.oldRig', link: { label: 'livecam.reason.updatePlugin', href: VRCPA_VL2_PLUGIN_URL } }
        : null;
  return (
    <section className="livecam-blk livecam-blk-move" aria-label={t('livecam.block.move')} {...guideAnchor('livecam-move')}>
      <div className="livecam-blk-head">
        <h3 className="livecam-blk-title">{t('livecam.block.move')}</h3>
        <LiveCamDebugWindow />
        <Tip tip={t(lockTip)} placement="top">
          <Button
            size="sm"
            variant="ghost"
            className={`livecam-mini-btn livecam-worldlock-btn vrcpa-toggle-btn ${s.worldLocked ? 'is-active' : ''}`}
            aria-pressed={s.worldLocked === true}
            isDisabled={!lockSupported || s.osc !== 'ok' || p.worldLockBusy}
            onPress={() => p.onWorldLockChange(!s.worldLocked)}
          >
            {s.worldLocked ? <Lock size={12} /> : <LockOpen size={12} />}
            {t('livecam.worldLock')}
          </Button>
        </Tip>
        <Tip tip={t(s.worldLocked ? 'livecam.resetPoseLockedTip' : 'livecam.resetPoseTip')} placement="top">
          <Button size="sm" variant="ghost" className="livecam-mini-btn" isDisabled={!rigOk} onPress={p.onResetPose}>
            <LocateFixed size={12} />
            {t('livecam.resetPose')}
          </Button>
        </Tip>
      </div>
      <div className="livecam-move-body">
        <div className="livecam-move-pad" data-disabled={!p.moveEnabled || undefined}>
          <LiveCamJoystick disabled={!p.moveEnabled} label={t('livecam.joystick')} onChange={p.onJoystick} />
          <div className="livecam-lift">
            <HoldButton className="livecam-hold-btn" label={t('livecam.liftUp')} disabled={!p.moveEnabled}
              onHold={(on) => p.onLift(on ? 1 : 0)}><ChevronsUp size={16} /></HoldButton>
            <HoldButton className="livecam-hold-btn" label={t('livecam.liftDown')} disabled={!p.moveEnabled}
              onHold={(on) => p.onLift(on ? -1 : 0)}><ChevronsDown size={16} /></HoldButton>
          </div>
          <div className="livecam-dpad">
            <LookButton dir="up" area="livecam-dpad-up" label={t('livecam.lookUp')} icon={<ChevronUp size={15} />} {...p} />
            <LookButton dir="left" area="livecam-dpad-left" label={t('livecam.lookLeft')} icon={<ChevronLeft size={15} />} {...p} />
            <span className="livecam-dpad-center" aria-hidden><Focus size={13} /></span>
            <LookButton dir="right" area="livecam-dpad-right" label={t('livecam.lookRight')} icon={<ChevronRight size={15} />} {...p} />
            <LookButton dir="down" area="livecam-dpad-down" label={t('livecam.lookDown')} icon={<ChevronDown size={15} />} {...p} />
          </div>
        </div>
        <div className="livecam-move-side">
          <LiveSlider
            label={t('livecam.speed')}
            value={p.speedSlider}
            min={0}
            max={100}
            step={1}
            defaultValue={50}
            formatValue={(v) => t('livecam.speedValue', { v: formatSpeed(speedFromSlider(v)) })}
            onChange={p.onSpeedSliderChange}
          />
          <LiveSlider
            label={t('livecam.roll')}
            value={rigOk && s.osc === 'ok' ? Math.round((rollSupported ? roll : 0) * ROLL_RANGE_DEG) : null}
            disabled={!rollSupported}
            min={-ROLL_RANGE_DEG}
            max={ROLL_RANGE_DEG}
            unit="°"
            onChange={p.onRollChange}
          />
          <PoseReadout enabled={rigOk && s.osc === 'ok'} />
          {reason && (
            <p className="livecam-reason">
              <span>{t(reason.text)}</span>
              {reason.link.href
                ? <a href={reason.link.href} target="_blank" rel="noreferrer">{t(reason.link.label)} <ExternalLink size={10} /></a>
                : <button type="button" onClick={p.onOpenHelp}>{t(reason.link.label)}</button>}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/** 机位读数单独订阅位姿，拖动时不重绘整个操作台 */
function PoseReadout({ enabled }: { enabled: boolean }) {
  const t = useT();
  const pose = usePose();
  if (!enabled) return <div className="livecam-readout">X — · Y — · Z —</div>;
  const m = (v: number) => (v * POS_RANGE_M).toFixed(2).replace('-', '−');
  const d = (v: number, range: number) => `${Math.round(v * range)}°`.replace('-', '−');
  return (
    <div className="livecam-readout">
      <span>X {m(pose.x)} · Y {m(pose.y)} · Z {m(pose.z)} m</span>
      <span>{t('livecam.readout.yaw')} {d(pose.yaw, YAW_RANGE_DEG)} · {t('livecam.readout.pitch')} {d(pose.pitch, PITCH_RANGE_DEG)}</span>
    </div>
  );
}

const formatSpeed = (v: number) => (v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : v.toFixed(0));

/* ---------------------------- C · 镜头 · 对焦 ---------------------------- */

function LensBlock(p: LiveCamControlPanelProps) {
  const t = useT();
  const s = p.status;
  const vl2Ok = s.osc === 'ok' && s.vl2 === 'ok';
  const hasReading = vl2Ok && s.lens !== null;
  const f = p.vl2;
  const focusSupported = vl2Ok && f !== null && f.afMode !== null && f.distance !== null;
  const distance = f?.distance ?? 0;
  const distPct = Math.round(distance * 100);
  const mode: FocusMode | null = !focusSupported ? null : distance > 0 ? 'manual' : AF_MODES[f!.afMode ?? 0] ?? 'point';
  const lastManual = useRef(0.35);
  if (distance > 0) lastManual.current = distance;
  const touch = s.vl2Info?.touch === true;

  const setMode = (next: FocusMode) => {
    if (!focusSupported) return;
    if (next === 'manual') {
      p.onVl2('distance', lastManual.current);
      return;
    }
    if (distance > 0) p.onVl2('distance', 0);
    p.onVl2('afMode', AF_MODES.indexOf(next));
  };

  return (
    <section className="livecam-blk livecam-blk-lens" aria-label={t('livecam.block.lens')} {...guideAnchor('livecam-lens')}>
      <h3 className="livecam-blk-title">{t('livecam.block.lensFocus')}</h3>
      <div className="livecam-lens-cols">
        <div className="livecam-lens-list" data-disabled={!vl2Ok || undefined}>
          {(['zoom', 'aperture', 'exposure'] as const).map((k) => (
            <LiveSlider
              key={k}
              label={t(`livecam.${k}`)}
              value={hasReading ? lensToFineSlider(p.lens[k]) : null}
              min={0}
              max={100}
              step={0.01}
              defaultValue={k === 'exposure' ? 50 : 0}
              formatValue={(v) => lensDisplay(k, lensFromSlider(v), s.lensRanges)}
              stepControl={{
                onStep: (dir) => p.onLensChange({ [k]: stepLensValue(k, p.lens[k], dir, s.lensRanges) } as Partial<LiveLens>),
                canDecrement: vl2Ok && canStepLensValue(k, p.lens[k], -1, s.lensRanges),
                canIncrement: vl2Ok && canStepLensValue(k, p.lens[k], 1, s.lensRanges),
              }}
              onChange={(v) => p.onLensChange({ [k]: lensFromSlider(v) } as Partial<LiveLens>)}
            />
          ))}
          {s.osc === 'ok' && s.vl2 === 'fail' && (
            <p className="livecam-reason">
              <span>{t('livecam.reason.noVl2')}</span>
              <button type="button" onClick={p.onOpenHelp}>{t('livecam.help')}</button>
            </p>
          )}
        </div>
        <div className="livecam-focus">
          <div className="livecam-focus-head">
            <span>{t('livecam.focus.title')}</span>
            <Tip tip={t(f?.focusLock ? 'livecam.focus.unlock' : 'livecam.focus.lock')} placement="top">
              <Button
                size="sm"
                variant="ghost"
                isIconOnly
                aria-label={t('livecam.focus.lockLabel')}
                aria-pressed={f?.focusLock === true}
                className={`livecam-icon-btn vrcpa-toggle-btn ${f?.focusLock ? 'is-active' : ''}`}
                isDisabled={!focusSupported || f?.focusLock === null}
                onPress={() => p.onVl2('focusLock', !f?.focusLock)}
              >
                {f?.focusLock ? <Lock size={12} /> : <LockOpen size={12} />}
              </Button>
            </Tip>
          </div>
          <Segmented<FocusMode>
            ariaLabel={t('livecam.focus.mode')}
            value={mode}
            isDisabled={!focusSupported}
            onChange={setMode}
            className="livecam-focus-seg"
            options={(['point', 'face', 'selfie', 'manual'] as const).map((id) => ({ id, label: t(`livecam.focus.${id}` as DictKey), tip: t(`livecam.focus.${id}Tip` as DictKey) }))}
          />
          <LiveSlider
            label={t('livecam.focus.distance')}
            value={focusSupported ? distPct : null}
            disabled={mode !== 'manual'}
            min={0}
            max={100}
            step={1}
            defaultValue={0}
            formatValue={(v) => (v <= 0 ? t('livecam.focus.auto') : `${v}%`)}
            stepControl={{
              onStep: (dir) => p.onVl2('distance', Math.max(1, Math.min(100, distPct + dir)) / 100),
              canDecrement: mode === 'manual' && distPct > 1,
              canIncrement: mode === 'manual' && distPct < 100,
            }}
            onChange={(v) => p.onVl2('distance', Math.max(0.01, v / 100))}
          />
          {vl2Ok && !focusSupported ? (
            <p className="livecam-reason">
              <span>{t('livecam.reason.oldVl2')}</span>
              <a href={VL2_BOOTH_URL} target="_blank" rel="noreferrer">{t('livecam.reason.updateVl2')} <ExternalLink size={10} /></a>
            </p>
          ) : (
            <p className="livecam-note">
              <MousePointerClick size={12} />
              {t(!vl2Ok || touch ? 'livecam.focus.clickHint' : 'livecam.focus.noTouch')}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------ D · 拍摄 ------------------------------ */

function ShootBlock(p: LiveCamControlPanelProps) {
  const t = useT();
  const shutterDisabled = !p.canCapture || (p.shutterBusy && p.countdown === null);
  const shutterTip = !p.canCapture
    ? (p.status.camera === 'on' && p.status.vrcCamera === 'fail' ? 'livecam.shutterNeedVrcCamera' : 'livecam.shutterNeedCamera')
    : p.shutterBusy ? 'livecam.err.captureCooldown' : 'livecam.shutterTip';
  return (
    <section className="livecam-blk livecam-blk-shoot" aria-label={t('livecam.block.shoot')}>
      <h3 className="livecam-blk-title">{t('livecam.block.shoot')}</h3>
      <div className="livecam-shoot-main">
        <Tip tip={t(shutterTip)} placement="top">
          <TipTrigger
            as="button"
            type="button"
            className="livecam-shutter"
            data-capturing={p.capturing || undefined}
            data-countdown={p.countdown !== null || undefined}
            aria-disabled={shutterDisabled || undefined}
            aria-label={p.countdown !== null ? t('livecam.timer.cancel') : t('livecam.shutter')}
            onClick={() => { if (!shutterDisabled) p.onCapture(); }}
            {...guideAnchor('livecam-shutter')}
          >
            <span className="livecam-shutter-disc">
              {p.countdown !== null ? <span className="livecam-shutter-count">{p.countdown}</span> : <Camera size={20} />}
            </span>
          </TipTrigger>
        </Tip>
        <kbd className="vrcpa-kbd">Space</kbd>
      </div>
      <Row label={t('livecam.autoEditShort')} tip={t('livecam.autoEditTip')}>
        <Toggle ariaLabel={t('livecam.autoEdit')} isSelected={p.autoEdit} onChange={p.onAutoEditChange} />
      </Row>
      <Row label={t('livecam.timer.label')} tip={t('livecam.timer.tip')}>
        <Toggle ariaLabel={t('livecam.timer.label')} isSelected={p.timer} onChange={p.onTimerChange} />
      </Row>
    </section>
  );
}

/* ------------------------------ 按住按钮 ------------------------------ */

function HoldButton({ className, label, disabled, onHold, children }: {
  className: string; label: string; disabled: boolean; onHold: (pressed: boolean) => void; children: React.ReactNode;
}) {
  const [pressed, setPressed] = useState(false);
  const pressedRef = useRef(false);
  const onHoldRef = useRef(onHold);
  onHoldRef.current = onHold;
  const set = (v: boolean) => {
    if (pressedRef.current === v) return;
    pressedRef.current = v;
    setPressed(v);
    onHoldRef.current(v);
  };
  useEffect(() => { if (disabled) set(false); }, [disabled]);
  useEffect(() => {
    const release = () => set(false);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('blur', release);
      if (pressedRef.current) onHoldRef.current(false);
    };
  }, []);
  return (
    <Tip tip={label} placement="top">
      <TipTrigger
        as="button"
        type="button"
        className={className}
        data-pressed={pressed || undefined}
        disabled={disabled}
        aria-label={label}
        onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); set(true); }}
        onPointerUp={() => set(false)}
        onPointerCancel={() => set(false)}
        onLostPointerCapture={() => set(false)}
        onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); e.stopPropagation(); set(true); } }}
        onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); set(false); } }}
        onBlur={() => set(false)}
      >
        {children}
      </TipTrigger>
    </Tip>
  );
}

function LookButton({ dir, area, label, icon, moveEnabled, onLook }: {
  dir: LookDir; area: string; label: string; icon: React.ReactNode;
} & Pick<LiveCamControlPanelProps, 'moveEnabled' | 'onLook'>) {
  return (
    <HoldButton className={`livecam-hold-btn ${area}`} label={label} disabled={!moveEnabled} onHold={(on) => onLook(dir, on)}>
      {icon}
    </HoldButton>
  );
}

