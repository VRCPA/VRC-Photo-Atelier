import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@heroui/react';
import {
  Camera, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ChevronsDown, ChevronsUp,
  CircleHelp, Eye, EyeOff, Focus, Loader2, LocateFixed, Lock, LockOpen, Video, VideoOff,
} from 'lucide-react';
import { ProSlider } from '../ProSlider';
import { IconButton, Tip, Toggle } from '../ui';
import { guideAnchor } from '../../guide/anchors';
import { useT, type DictKey } from '../../i18n';
import { lensDisplay, lensFromSlider, lensToSlider } from '../../livecam/lens';
import { usePoseRoll } from '../../livecam/pose';
import { ROLL_RANGE_DEG, speedFromSlider } from '../../livecam/poseMath';
import type { LiveCamStatus, LiveLens, LookDir } from '../../livecam/types';
import { LiveCamJoystick } from './LiveCamJoystick';
import '../../styles/livecam-panel.css';

export interface LiveCamControlPanelProps {
  status: LiveCamStatus;
  // 拍摄块
  canCapture: boolean;            // status.camera === 'on'
  shutterBusy?: boolean;
  capturing: boolean;             // 已触发快门，播放拍照动画
  onCapture: () => void;
  autoEdit: boolean;
  onAutoEditChange: (v: boolean) => void;
  takeoverBusy: boolean;
  onTakeoverChange: (v: boolean) => void;   // 开关显示值取 status.takeover
  // 机位块
  moveEnabled: boolean;           // status.rig === 'ok'
  onJoystick: (v: { x: number; y: number }) => void;  // 原始向量（单位圆内，y 向上为正）；松手时回调 {0,0}
  onLift: (dir: -1 | 0 | 1) => void;                  // 按住 ±1，松开 0
  onLook: (dir: LookDir, pressed: boolean) => void;
  speedSlider: number;            // 0..100
  onSpeedSliderChange: (v: number) => void;
  onRollChange: (degrees: number) => void;
  // 镜头块
  lensEnabled: boolean;           // status.vl2 === 'ok'
  lens: LiveLens;                 // 0..1
  onLensChange: (patch: Partial<LiveLens>) => void;
  // 连接块
  cameraBusy: boolean;            // camera 为 opening/closing 或请求进行中
  onCameraChange: (on: boolean) => void;   // 开关显示值取 status.camera === 'on' || 'opening'
  preview: boolean;
  onPreviewChange: (on: boolean) => void;
  onResetPose: () => void;
  worldLockBusy?: boolean;
  onWorldLockChange?: (on: boolean) => void;
  onOpenHelp: () => void;
}

export const LiveCamControlPanel: React.FC<LiveCamControlPanelProps> = (p) => {
  const t = useT();
  const s = p.status;
  const roll = usePoseRoll();
  const cameraOn = s.camera === 'on' || s.camera === 'opening';
  const shutterTip = !p.canCapture ? 'livecam.shutterNeedCamera' : p.shutterBusy ? 'livecam.err.captureCooldown' : 'livecam.shutterTip';
  const rows = statusRows(s, t);
  return (
    <footer className="livecam-panel" aria-label={t('top.livecam')} {...guideAnchor('livecam-panel')}>
      {/* ① 拍摄 */}
      <section className="livecam-block livecam-block-shoot" aria-label={t('livecam.block.shoot')}>
        <h3 className="livecam-block-title">{t('livecam.block.shoot')}</h3>
        <div className="livecam-shoot-main">
          <button
            type="button"
            className="livecam-shutter"
            data-capturing={p.capturing || undefined}
            disabled={!p.canCapture || p.shutterBusy}
            aria-label={t('livecam.shutter')}
            title={t(shutterTip)}
            onClick={p.onCapture}
            {...guideAnchor('livecam-shutter')}
          >
            <span className="livecam-shutter-disc"><Camera size={20} /></span>
          </button>
          <div className="livecam-shoot-text">
            <strong>{t('livecam.shutter')}</strong>
            <kbd className="vrcpa-kbd">Space</kbd>
          </div>
        </div>
        <div className="livecam-toggle-list">
          <div className="livecam-toggle-row" title={t('livecam.autoEditTip')}>
            <span className="livecam-toggle-label">{t('livecam.autoEdit')}</span>
            <Toggle ariaLabel={t('livecam.autoEdit')} isSelected={p.autoEdit} onChange={p.onAutoEditChange} />
          </div>
          <div className="livecam-toggle-row" title={t('livecam.takeoverTip')}>
            <span className="livecam-toggle-label">{t('livecam.takeover')}</span>
            <Toggle
              ariaLabel={t('livecam.takeover')}
              isSelected={s.takeover}
              isDisabled={p.takeoverBusy || s.vl2 !== 'ok' || s.rig !== 'ok'}
              onChange={p.onTakeoverChange}
            />
          </div>
        </div>
      </section>

      <div className="livecam-sep" aria-hidden />

      {/* ② 机位 */}
      <section className="livecam-block livecam-block-move" aria-label={t('livecam.block.move')} {...guideAnchor('livecam-move')}>
        <h3 className="livecam-block-title">{t('livecam.block.move')}</h3>
        <div className="livecam-move-pad" data-disabled={!p.moveEnabled || undefined}>
          <LiveCamJoystick disabled={!p.moveEnabled} label={t('livecam.joystick')} onChange={p.onJoystick} />
          <div className="livecam-lift">
            <HoldButton className="livecam-hold-btn" label={t('livecam.liftUp')} disabled={!p.moveEnabled}
              onHold={(on) => p.onLift(on ? 1 : 0)}><ChevronsUp size={16} /></HoldButton>
            <HoldButton className="livecam-hold-btn" label={t('livecam.liftDown')} disabled={!p.moveEnabled}
              onHold={(on) => p.onLift(on ? -1 : 0)}><ChevronsDown size={16} /></HoldButton>
          </div>
          <div className="livecam-dpad">
            <LookButton dir="up" area="livecam-dpad-up" label={t('livecam.lookUp')} icon={<ChevronUp size={16} />} moveEnabled={p.moveEnabled} onLook={p.onLook} />
            <LookButton dir="left" area="livecam-dpad-left" label={t('livecam.lookLeft')} icon={<ChevronLeft size={16} />} moveEnabled={p.moveEnabled} onLook={p.onLook} />
            <span className="livecam-dpad-center" aria-hidden><Focus size={14} /></span>
            <LookButton dir="right" area="livecam-dpad-right" label={t('livecam.lookRight')} icon={<ChevronRight size={16} />} moveEnabled={p.moveEnabled} onLook={p.onLook} />
            <LookButton dir="down" area="livecam-dpad-down" label={t('livecam.lookDown')} icon={<ChevronDown size={16} />} moveEnabled={p.moveEnabled} onLook={p.onLook} />
          </div>
        </div>
        <div className="livecam-move-sliders">
          <ProSlider
            label={t('livecam.speed')}
            value={p.speedSlider}
            min={0}
            max={100}
            step={1}
            defaultValue={50}
            formatValue={(v) => t('livecam.speedValue', { v: formatSpeed(speedFromSlider(v)) })}
            onChange={p.onSpeedSliderChange}
          />
          {s.pose?.roll !== undefined && (
            <ProSlider
              label={t('livecam.roll')}
              value={Math.round(roll * ROLL_RANGE_DEG)}
              min={-ROLL_RANGE_DEG}
              max={ROLL_RANGE_DEG}
              unit="°"
              onChange={p.onRollChange}
            />
          )}
        </div>
      </section>

      {/* ③ 镜头 */}
      <section className="livecam-block livecam-block-lens" aria-label={t('livecam.block.lens')} {...guideAnchor('livecam-lens')}>
        <h3 className="livecam-block-title">{t('livecam.block.lens')}</h3>
        <div className="livecam-lens-list" data-disabled={!p.lensEnabled || undefined} aria-disabled={!p.lensEnabled} inert={!p.lensEnabled}>
          {(['zoom', 'aperture', 'exposure'] as const).map((k) => (
            <ProSlider
              key={k}
              label={t(`livecam.${k}`)}
              value={lensToSlider(p.lens[k])}
              min={0}
              max={100}
              step={1}
              defaultValue={k === 'exposure' ? 50 : 0}
              formatValue={(v) => lensDisplay(k, lensFromSlider(v), s.lensRanges)}
              onChange={(v) => p.onLensChange({ [k]: lensFromSlider(v) } as Partial<LiveLens>)}
            />
          ))}
        </div>
      </section>

      <div className="livecam-sep" aria-hidden />

      {/* ④ 连接 */}
      <section className="livecam-block livecam-block-link" aria-label={t('livecam.block.link')} {...guideAnchor('livecam-link')}>
        <div className="livecam-link-head">
          <h3 className="livecam-block-title">{t('livecam.block.link')}</h3>
          <div className="livecam-link-actions">
            {s.worldLocked !== null && p.onWorldLockChange && (
              <Tip tip={t('livecam.worldLockTip')}>
                <Button
                  size="sm" variant="ghost"
                  className={`livecam-mini-btn vrcpa-toggle-btn ${s.worldLocked ? 'is-active' : ''}`}
                  aria-pressed={s.worldLocked}
                  isDisabled={p.worldLockBusy || s.osc !== 'ok'}
                  onPress={() => p.onWorldLockChange?.(!s.worldLocked)}
                >
                  {p.worldLockBusy ? <Loader2 size={13} className="spin" /> : s.worldLocked ? <Lock size={13} /> : <LockOpen size={13} />}
                  {t('livecam.worldLock')}
                </Button>
              </Tip>
            )}
            <Tip tip={t(s.worldLocked ? 'livecam.resetPoseLockedTip' : 'livecam.resetPoseTip')}>
              <Button size="sm" variant="ghost" className="livecam-mini-btn" isDisabled={s.rig !== 'ok'} onPress={p.onResetPose}>
                <LocateFixed size={13} />
                {t('livecam.resetPose')}
              </Button>
            </Tip>
            <IconButton icon={<CircleHelp size={14} />} label={t('livecam.help')} className="livecam-mini-btn" onPress={p.onOpenHelp} />
          </div>
        </div>
        <div className="livecam-switches">
          <Tip tip={t('livecam.cameraTip')}>
            <Button
              size="sm"
              variant="secondary"
              aria-pressed={cameraOn}
              isDisabled={p.cameraBusy || (!cameraOn && s.osc !== 'ok')}
              className={`livecam-switch vrcpa-toggle-btn ${cameraOn ? 'is-active' : ''}`}
              onPress={() => p.onCameraChange(!cameraOn)}
            >
              {p.cameraBusy ? <Loader2 size={14} className="spin" /> : cameraOn ? <Video size={14} /> : <VideoOff size={14} />}
              <span className="livecam-switch-label">{t('livecam.camera')}</span>
              <span className="livecam-switch-state">{cameraOn ? t('livecam.on') : t('livecam.off')}</span>
            </Button>
          </Tip>
          <Tip tip={t('livecam.previewTip')}>
            <Button
              size="sm"
              variant="secondary"
              aria-pressed={p.preview}
              className={`livecam-switch vrcpa-toggle-btn ${p.preview ? 'is-active' : ''}`}
              onPress={() => p.onPreviewChange(!p.preview)}
            >
              {p.preview ? <Eye size={14} /> : <EyeOff size={14} />}
              <span className="livecam-switch-label">{t('livecam.preview')}</span>
              <span className="livecam-switch-state">{p.preview ? t('livecam.on') : t('livecam.off')}</span>
            </Button>
          </Tip>
        </div>
        <ul className="livecam-status-list">
          {rows.map((r) => {
            const content = (
              <>
                <span className="livecam-status-dot" aria-hidden />
                <span className="livecam-status-label">{r.label}</span>
                <span className="livecam-status-value">{r.value}</span>
              </>
            );
            return (
              <li key={r.key} className="livecam-status-row" data-state={r.state} title={r.hint}>
                {r.state === 'fail' ? (
                  <button
                    type="button"
                    className="livecam-status-action"
                    aria-label={`${r.label} · ${r.value} · ${t('livecam.help')}`}
                    aria-haspopup="dialog"
                    onClick={p.onOpenHelp}
                  >
                    {content}
                  </button>
                ) : content}
              </li>
            );
          })}
        </ul>
      </section>
    </footer>
  );
};

const formatSpeed = (v: number) => (v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : v.toFixed(0));

type RowState = 'ok' | 'fail' | 'checking' | 'off';
interface StatusRow { key: string; label: string; value: string; state: RowState; hint?: string }

export function statusRows(s: LiveCamStatus, t: (key: DictKey, values?: Record<string, string | number>) => string): StatusRow[] {
  const off = { state: 'off', value: '—' } as const;
  const checking = { state: 'checking', value: t('livecam.state.checking') } as const;
  const check = (state: LiveCamStatus['osc'], success: DictKey, failure: DictKey, hint: DictKey) => {
    if (state === 'ok') return { state: 'ok', value: t(success) } as const;
    if (state === 'fail') return { state: 'fail', value: t(failure), hint: t(hint) } as const;
    return checking;
  };
  const osc = s.vrchat === 'fail' ? off : check(s.osc, 'livecam.state.connected', 'livecam.state.notConnected', 'livecam.hint.osc');
  const modelCheck = (key: 'vl2' | 'rig') => osc.state === 'ok'
    ? check(s[key], 'livecam.state.found', 'livecam.state.notFound', `livecam.hint.${key}`)
    : off;
  const { width: w, height: h, fps, state } = s.spout;
  const spout: Record<LiveCamStatus['spout']['state'], Omit<StatusRow, 'key' | 'label'>> = {
    off: { state: 'off', value: t('livecam.state.off') },
    starting: { state: 'checking', value: t('livecam.state.waiting'), hint: t('livecam.hint.spout') },
    waiting: { state: 'checking', value: t('livecam.state.waiting'), hint: t('livecam.hint.spout') },
    receiving: { state: 'ok', value: t('livecam.state.receiving', { w: Math.round(w), h: Math.round(h), fps: Math.round(fps) }) },
    error: { state: 'fail', value: t('livecam.state.error'), hint: t('livecam.hint.spout') },
  };
  return [
    { key: 'vrchat', label: t('livecam.status.vrchat'), ...check(s.vrchat, 'livecam.state.running', 'livecam.state.notRunning', 'livecam.hint.vrchat') },
    { key: 'osc', label: t('livecam.status.osc'), ...osc },
    { key: 'vl2', label: t('livecam.status.vl2'), ...modelCheck('vl2') },
    { key: 'rig', label: t('livecam.status.rig'), ...modelCheck('rig') },
    { key: 'spout', label: t('livecam.status.spout'), ...spout[state] },
  ];
}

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
    <button
      type="button"
      className={className}
      data-pressed={pressed || undefined}
      disabled={disabled}
      aria-label={label}
      title={label}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); set(true); }}
      onPointerUp={() => set(false)}
      onPointerCancel={() => set(false)}
      onLostPointerCapture={() => set(false)}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); e.stopPropagation(); set(true); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); set(false); } }}
      onBlur={() => set(false)}
    >
      {children}
    </button>
  );
}

function LookButton({ dir, area, label, icon, moveEnabled, onLook }: {
  dir: LookDir; area: string; label: string; icon: React.ReactNode;
  moveEnabled: boolean; onLook: LiveCamControlPanelProps['onLook'];
}) {
  return (
    <HoldButton className={`livecam-hold-btn ${area}`} label={label} disabled={!moveEnabled}
      onHold={(on) => onLook(dir, on)}>
      {icon}
    </HoldButton>
  );
}
