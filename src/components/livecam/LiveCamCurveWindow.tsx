import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@heroui/react';
import { LineChart, Play, Plus, RotateCcw, Square, Trash2, X } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import {
  CURVE_CHANNELS, EASE_PRESETS, cubicBezierEase, easePreset, segmentEase, setEaseHandle,
  type EaseCurve, type EaseHandle, type EasePresetId, type PathPreset,
} from '../../livecam/path';
import {
  applyPresetToSegments, clearSegmentsEase, draftDuration, evenDraftKeys, retimeKey, selectionSegments,
  setPathDraft, usePathDraft, type DraftKey,
} from '../../livecam/pathDraft';
import { LiveCamCurveTimeline } from './LiveCamCurveTimeline';

/**
 * 运镜曲线窗口（仿 AE Flow）：
 * 上面一条时间轴排开所有关键帧，框选后把预设套到选中的每一段；
 * 下面是选中那一段的 cubic-bezier 曲线，两个手柄可拖。
 * 通道页签目前只有「机位」，光圈 / 曝光 / 焦距按 CURVE_CHANNELS 预留。
 */

const GW = 460;
const GH = 300;
const GPAD = 24;
const Y_MIN = -0.3;
const Y_MAX = 1.3;
const SMOOTH_CURVE: EaseCurve = { out: [1 / 3, 0], in: [2 / 3, 1] };
const PLACEHOLDER_KEY: DraftKey = { pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 } };

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const sameHandle = (a: EaseHandle, b: EaseHandle) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
const px = (x: number) => GPAD + x * (GW - GPAD * 2);
const py = (y: number) => GH - GPAD - ((y - Y_MIN) / (Y_MAX - Y_MIN)) * (GH - GPAD * 2);

function presetOf(curve: EaseCurve, hold: boolean) {
  return EASE_PRESETS.find((preset) => (preset.hold === true) === hold
    && sameHandle(preset.out, curve.out) && sameHandle(preset.in, curve.in));
}

function MiniCurve({ curve }: { curve: EaseCurve }) {
  const fn = cubicBezierEase(curve.out, curve.in);
  const points = Array.from({ length: 17 }, (_, i) => {
    const x = i / 16;
    return `${(5 + x * 38).toFixed(1)},${(26 - clamp(fn(x), -0.25, 1.25) * 20).toFixed(1)}`;
  }).join(' ');
  return <svg className="livecam-curve-mini" viewBox="0 0 48 32" aria-hidden><polyline points={points} /></svg>;
}

export interface LiveCamCurveWindowProps {
  open: boolean;
  onClose: () => void;
  onAddKey: () => void;
  onPlay: () => void;
  onStop: () => void;
  playing: boolean;
  /** 播放头时间（秒），时间轴上画出进度 */
  playhead: number;
}

export function LiveCamCurveWindow(p: LiveCamCurveWindowProps) {
  const t = useT();
  const d = usePathDraft();
  const [selected, setSelected] = useState<number[]>([0]);
  const [focus, setFocus] = useState(0);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<'out' | 'in' | null>(null);
  const custom = d.preset === 'custom';
  const keys = d.keys;
  const segments = Math.max(1, keys.length - 1);
  const seg = Math.max(0, Math.min(segments - 1, focus));
  const range = selectionSegments(selected, keys.length) ?? { from: seg, to: seg };
  const presetId = custom ? null : (d.preset as Exclude<PathPreset, 'custom'>);
  const keyAt = (i: number) => keys[Math.max(0, Math.min(keys.length - 1, i))];

  useEffect(() => { if (p.open) { setSelected([0]); setFocus(0); } }, [p.open]);

  useEffect(() => {
    if (!p.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      p.onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [p.open, p.onClose]);

  if (!p.open) return null;

  const hold = custom && Boolean(keyAt(seg).ease?.hold);
  const curve: EaseCurve = custom
    ? segmentEase(keyAt(seg), keyAt(seg + 1))
    : (presetId && d.options[presetId].curve) || SMOOTH_CURVE;
  const activePreset = presetOf(curve, hold)?.id ?? null;
  const easeFn = cubicBezierEase(curve.out, curve.in);
  const points = Array.from({ length: 41 }, (_, i) => {
    const x = i / 40;
    const y = hold ? 0 : clamp(easeFn(x), Y_MIN, Y_MAX);
    return `${i === 0 ? 'M' : 'L'}${px(x).toFixed(1)} ${py(y).toFixed(1)}`;
  }).join('');

  const setHandle = (side: 'out' | 'in', handle: EaseHandle) => {
    const clean: EaseHandle = [clamp(handle[0], 0, 1), clamp(handle[1], Y_MIN, Y_MAX)];
    if (custom) {
      setPathDraft({ keys: setEaseHandle(keys, seg, side, clean) });
      return;
    }
    if (!presetId) return;
    const options = d.options[presetId];
    const base = options.curve ?? SMOOTH_CURVE;
    setPathDraft({ options: { ...d.options, [presetId]: { ...options, curve: { ...base, [side]: clean } } } });
  };

  /** 选中几段就套几段；只选一帧时套它右边一段 */
  const applyPreset = (id: EasePresetId) => {
    if (custom) {
      setPathDraft({ keys: applyPresetToSegments(keys, range.from, range.to, id) });
      return;
    }
    if (!presetId || id === 'hold') return;
    const preset = easePreset(id);
    const options = d.options[presetId];
    setPathDraft({ options: { ...d.options, [presetId]: { ...options, curve: { out: preset.out, in: preset.in } } } });
  };

  const resetCurve = () => {
    if (custom) {
      setPathDraft({ keys: clearSegmentsEase(keys, range.from, range.to) });
      return;
    }
    if (!presetId) return;
    const options = d.options[presetId];
    setPathDraft({ options: { ...d.options, [presetId]: { ...options, curve: undefined } } });
  };

  const handleFromEvent = (e: React.PointerEvent): EaseHandle => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * GW;
    const y = ((e.clientY - rect.top) / rect.height) * GH;
    return [
      clamp((x - GPAD) / (GW - GPAD * 2), 0, 1),
      clamp(Y_MIN + ((GH - GPAD - y) / (GH - GPAD * 2)) * (Y_MAX - Y_MIN), Y_MIN, Y_MAX),
    ];
  };

  const pointerHandlers = (side: 'out' | 'in') => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      drag.current = side;
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => { if (drag.current === side) setHandle(side, handleFromEvent(e)); },
    onPointerUp: () => { drag.current = null; },
    onPointerCancel: () => { drag.current = null; },
    onKeyDown: (e: React.KeyboardEvent) => {
      const step = e.shiftKey ? 0.05 : 0.01;
      const handle = side === 'out' ? curve.out : curve.in;
      const moves: Record<string, EaseHandle> = {
        ArrowLeft: [handle[0] - step, handle[1]],
        ArrowRight: [handle[0] + step, handle[1]],
        ArrowUp: [handle[0], handle[1] + step],
        ArrowDown: [handle[0], handle[1] - step],
      };
      const next = moves[e.key];
      if (!next) return;
      e.preventDefault();
      setHandle(side, next);
    },
  });

  const keySeconds = (key: DraftKey, i: number) => (key.at ?? (keys.length <= 1 ? 0 : i / (keys.length - 1))) * d.customDuration;
  const segmentCount = range.to - range.from + 1;
  const selLabel = !custom
    ? t('livecam.curve.whole')
    : segmentCount > 1
      ? t('livecam.curve.selected', { n: segmentCount })
      : t('livecam.curve.segment', { a: seg + 1, b: seg + 2 });
  const timelineKeys = custom ? keys : [{ ...PLACEHOLDER_KEY, at: 0 }, { ...PLACEHOLDER_KEY, at: 1 }];

  const pickKey = (i: number) => {
    setSelected([i]);
    setFocus(Math.max(0, Math.min(segments - 1, i)));
  };

  return createPortal(
    <div className="livecam-curve-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('livecam.curve.title')} className="livecam-curve-win">
        <header className="livecam-curve-head">
          <span className="livecam-curve-dots" aria-hidden><i /><i /><i /></span>
          <LineChart size={14} />
          <h3>{t('livecam.curve.title')}</h3>
          <span className="livecam-curve-sub">{selLabel}</span>
          <button type="button" className="livecam-curve-close" aria-label={t('livecam.curve.close')} onClick={p.onClose} autoFocus>
            <X size={15} />
          </button>
        </header>

        <div className="livecam-curve-channels" role="tablist" aria-label={t('livecam.curve.channel')}>
          {CURVE_CHANNELS.map((channel) => (
            <button key={channel.id} type="button" role="tab" aria-selected={channel.id === 'pose'}
              className="livecam-curve-channel" disabled={!channel.enabled}
              title={channel.enabled ? undefined : t('livecam.curve.soon')}>
              {t(`livecam.curve.ch.${channel.id}` as DictKey)}
              {!channel.enabled && <small>{t('livecam.curve.soon')}</small>}
            </button>
          ))}
        </div>

        <div className="livecam-curve-timeline-row">
          <div className="livecam-curve-timeline-head">
            <h4>{t('livecam.curve.timeline')}</h4>
            <span className="livecam-curve-selinfo">{selLabel}</span>
            <div className="livecam-curve-timeline-actions">
              <button type="button" className="livecam-curve-mini-btn-text" disabled={!custom}
                onClick={() => setSelected(keys.map((_, i) => i))}>{t('livecam.curve.selectAll')}</button>
              <button type="button" className="livecam-curve-mini-btn-text" disabled={!custom || selected.length === 0}
                onClick={() => setSelected([])}>{t('livecam.curve.clearSel')}</button>
            </div>
          </div>
          <LiveCamCurveTimeline
            keys={timelineKeys}
            duration={draftDuration(d)}
            selected={custom ? selected : [0, 1]}
            editable={custom && keys.length >= 2}
            playing={p.playing}
            t={p.playhead}
            onSelect={(next) => setSelected(next)}
            onKeys={(next) => { if (custom) setPathDraft({ keys: next }); }}
            onFocus={(i) => setFocus(i)}
          />
          <p className="livecam-curve-hint">{t('livecam.curve.timelineHint')}</p>
        </div>

        <div className="livecam-curve-body">
          <div className="livecam-curve-presets">
            <h4>{t('livecam.curve.presets')}</h4>
            <div className="livecam-curve-preset-list">
              {EASE_PRESETS.map((preset) => {
                const disabled = preset.hold === true && !custom;
                return (
                  <button key={preset.id} type="button"
                    className="livecam-curve-preset" aria-pressed={activePreset === preset.id}
                    disabled={disabled} title={disabled ? t('livecam.curve.soon') : undefined}
                    onClick={() => applyPreset(preset.id)}>
                    <MiniCurve curve={{ out: preset.out, in: preset.in }} />
                    <span>{t(`livecam.curve.preset.${preset.id}` as DictKey)}</span>
                  </button>
                );
              })}
            </div>
            <p className="livecam-curve-apply">{custom ? t('livecam.curve.applyTo', { n: segmentCount }) : t('livecam.curve.speedNote')}</p>
            <Button size="sm" variant="ghost" className="livecam-mini-btn" onPress={resetCurve}>
              <RotateCcw size={11} />{t('livecam.curve.reset')}
            </Button>
          </div>

          <div className="livecam-curve-graph">
            <svg ref={svgRef} viewBox={`0 0 ${GW} ${GH}`} role="img" aria-label={t('livecam.curve.graph')}>
              <rect x={px(0)} y={py(1)} width={px(1) - px(0)} height={py(0) - py(1)} className="livecam-curve-plot" />
              {[0.25, 0.5, 0.75].map((v) => (
                <g key={v}>
                  <line x1={px(0)} x2={px(1)} y1={py(v)} y2={py(v)} className="livecam-curve-grid" />
                  <line x1={px(v)} x2={px(v)} y1={py(0)} y2={py(1)} className="livecam-curve-grid" />
                </g>
              ))}
              <line x1={px(0)} x2={px(1)} y1={py(0)} y2={py(0)} className="livecam-curve-axis" />
              <line x1={px(0)} x2={px(1)} y1={py(1)} y2={py(1)} className="livecam-curve-axis" />
              <line x1={px(0)} y1={py(0)} x2={px(curve.out[0])} y2={py(curve.out[1])} className="livecam-curve-tangent" />
              <line x1={px(1)} y1={py(1)} x2={px(curve.in[0])} y2={py(curve.in[1])} className="livecam-curve-tangent" />
              <path d={points} className="livecam-curve-line" />
              <g className="livecam-curve-handle" {...pointerHandlers('out')} tabIndex={0} role="slider"
                aria-label={t('livecam.curve.handleOut')} aria-valuetext={`${curve.out[0].toFixed(2)}, ${curve.out[1].toFixed(2)}`}>
                <circle cx={px(curve.out[0])} cy={py(curve.out[1])} r={9} className="livecam-curve-hit" />
                <rect x={px(curve.out[0]) - 4} y={py(curve.out[1]) - 4} width={8} height={8} />
              </g>
              <g className="livecam-curve-handle" {...pointerHandlers('in')} tabIndex={0} role="slider"
                aria-label={t('livecam.curve.handleIn')} aria-valuetext={`${curve.in[0].toFixed(2)}, ${curve.in[1].toFixed(2)}`}>
                <circle cx={px(curve.in[0])} cy={py(curve.in[1])} r={9} className="livecam-curve-hit" />
                <rect x={px(curve.in[0]) - 4} y={py(curve.in[1]) - 4} width={8} height={8} />
              </g>
              {[0, 0.5, 1].map((v) => (
                <text key={v} x={px(v)} y={GH - 6} className="livecam-curve-tick" textAnchor="middle">{v * 100}%</text>
              ))}
            </svg>
            <p className="livecam-curve-hint">{t('livecam.curve.hint')}</p>
          </div>

          <div className="livecam-curve-keys">
            <h4>{custom ? t('livecam.curve.keys') : t('livecam.curve.speedNote')}</h4>
            {custom ? (
              <>
                <ol className="livecam-curve-keylist">
                  {keys.map((key, i) => {
                    const isHold = Boolean(key.ease?.hold) && i < keys.length - 1;
                    const inRange = selected.includes(i);
                    return (
                      <li key={i} className={inRange ? 'is-segment' : undefined}>
                        <button type="button" className="livecam-curve-keydot" aria-label={t('livecam.curve.select', { n: i + 1 })}
                          aria-pressed={inRange} onClick={() => pickKey(i)}>
                          <span>{i + 1}</span>
                        </button>
                        <label className="livecam-curve-keytime">
                          <input className="vrcpa-input" type="number" step={0.1} min={0} max={d.customDuration}
                            value={Number(keySeconds(key, i).toFixed(2))}
                            aria-label={t('livecam.curve.keyTime', { n: i + 1 })}
                            onChange={(e) => {
                              const seconds = Number(e.currentTarget.value);
                              if (!Number.isFinite(seconds)) return;
                              setPathDraft({ keys: retimeKey(keys, i, seconds / Math.max(0.1, d.customDuration)) });
                            }} />
                        </label>
                        {i < keys.length - 1 && (
                          <button type="button" className="livecam-curve-holdbtn" aria-pressed={isHold}
                            aria-label={t('livecam.curve.holdKey', { n: i + 1 })}
                            onClick={() => setPathDraft({
                              keys: keys.map((k, j) => (j === i ? { ...k, ease: { ...k.ease, hold: !isHold || undefined } } : k)),
                            })}>
                            {t('livecam.curve.hold')}
                          </button>
                        )}
                        <button type="button" className="livecam-curve-del" aria-label={t('livecam.curve.delete', { n: i + 1 })}
                          disabled={keys.length <= 2}
                          onClick={() => {
                            setPathDraft({ keys: keys.filter((_, j) => j !== i) });
                            const next = Math.max(0, Math.min(i, keys.length - 2));
                            setSelected([next]);
                            setFocus(Math.max(0, Math.min(segments - 1, next)));
                          }}>
                          <Trash2 size={12} />
                        </button>
                      </li>
                    );
                  })}
                </ol>
                <div className="livecam-curve-keyactions">
                  <Button size="sm" variant="ghost" className="livecam-mini-btn" onPress={p.onAddKey}>
                    <Plus size={11} />{t('livecam.curve.add')}
                  </Button>
                  <Button size="sm" variant="ghost" className="livecam-mini-btn" isDisabled={keys.length < 2}
                    onPress={() => setPathDraft({ keys: evenDraftKeys(keys) })}>
                    {t('livecam.curve.spread')}
                  </Button>
                </div>
                <label className="livecam-curve-duration">
                  <span>{t('livecam.curve.duration')}</span>
                  <input className="vrcpa-input" type="number" step={0.5} min={1} max={120}
                    value={Number(d.customDuration.toFixed(1))}
                    onChange={(e) => {
                      const value = Number(e.currentTarget.value);
                      if (Number.isFinite(value)) setPathDraft({ customDuration: clamp(value, 1, 120) });
                    }} />
                </label>
              </>
            ) : (
              <p className="livecam-curve-hint">{t('livecam.curve.speedNote')}</p>
            )}
          </div>
        </div>

        <footer className="livecam-curve-foot">
          {p.playing ? (
            <Button size="sm" variant="secondary" className="livecam-curve-preview" onPress={p.onStop}>
              <Square size={12} />{t('livecam.curve.stop')}
            </Button>
          ) : (
            <Button size="sm" variant="primary" className="livecam-curve-preview" onPress={p.onPlay}>
              <Play size={12} />{t('livecam.curve.preview')}
            </Button>
          )}
          <span className="livecam-curve-total">
            {custom ? `${keys.length} ${t('livecam.curve.keys')} · ${d.customDuration.toFixed(1)} s` : `${d.options[d.preset as Exclude<PathPreset, 'custom'>].duration} s`}
          </span>
          <span className="livecam-curve-ease">{custom ? selLabel : (activePreset ? t(`livecam.curve.preset.${activePreset}` as DictKey) : t('livecam.curve.custom'))}</span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
