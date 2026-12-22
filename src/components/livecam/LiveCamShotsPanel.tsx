import { guideAnchor } from '../../guide/anchors';
import { useRef, useState } from 'react';
import { Button } from '@heroui/react';
import { Bookmark, LineChart, Play, Plus, Route, Square, Trash2, X } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import { type LiveBookmark, MAX_BOOKMARKS, deleteBookmark, freeSlot, renameBookmark, useBookmarks } from '../../livecam/bookmarks';
import { lensDisplay } from '../../livecam/lens';
import {
  DEFAULT_PATH_OPTIONS, PATH_LIMITS, PATH_PRESETS, type PathOptions, type PathPreset,
} from '../../livecam/path';
import {
  clampLensTracksDuration, clampTimedTrackDuration, commitPathDraft, draftDuration, getPathDraft, hasAnyLensKeys, setPathDraft, usePathDraft,
} from '../../livecam/pathDraft';
import { usePathPlayer } from '../../livecam/pathPlayer';
import { LIVECAM_MOTION_MODES, type LiveCamMotion } from '../../settings/settings';
import type { LiveCamStatus } from '../../livecam/types';
import { ProSlider } from '../ProSlider';
import { ConfirmIconButton, IconButton, Segmented, Tip, Toggle } from '../ui';

export interface LiveCamShotsPanelProps {
  status: LiveCamStatus;
  canSave: boolean;
  curveOpen: boolean;
  onToggleCurve: () => void;
  onSaveBookmark: (slot: number) => void;
  onRecallBookmark: (b: LiveBookmark) => void;
  onAddKey: () => void;
  onPlay: () => void;
  onStop: () => void;
  /** 位姿发送策略 */
  motion: LiveCamMotion;
  onMotion: (m: LiveCamMotion) => void;
  /** 校验失败的说明（由页面在点播放时设置） */
  problem: string | null;
}

const fmtSec = (v: number) => `${v.toFixed(v < 10 ? 1 : 0)} s`;

export function LiveCamShotsPanel(p: LiveCamShotsPanelProps) {
  const t = useT();
  const bookmarks = useBookmarks();
  const d = usePathDraft();
  const player = usePathPlayer();
  const [editing, setEditing] = useState<number | null>(null);
  const renameCanceledRef = useRef(false);
  const duration = draftDuration(d);
  const opts = d.preset === 'custom' ? null : d.options[d.preset];
  const setOpt = (patch: Partial<PathOptions>, commit = false) => {
    if (d.preset === 'custom') return;
    const current = getPathDraft();
    const nextOptions = { ...current.options, [d.preset]: { ...current.options[d.preset], ...patch } };
    const nextDuration = nextOptions[d.preset].duration;
    const nextPatch = {
      options: nextOptions,
      ...(commit && patch.duration !== undefined
        ? {
            lensTracks: clampLensTracksDuration(current.lensTracks, nextDuration),
            shots: current.shots.filter((s) => s <= nextDuration),
          }
        : {}),
    };
    if (commit) commitPathDraft(nextPatch);
    else setPathDraft(nextPatch);
  };
  const slot = freeSlot();
  const lockSupported = p.status.worldLocked !== null;
  const playingUi = player.playing && player.source === 'ui' && player.label.startsWith('path:');
  const canPlay = p.status.rig === 'ok' && p.status.osc === 'ok' && (d.preset !== 'custom' || d.keys.length >= 2);
  const eased = (d.preset === 'custom' ? d.spans.length > 0 : Boolean(opts?.curve)) || hasAnyLensKeys(d);
  const canCurve = d.preset !== 'custom' || d.keys.length >= 2;
  const addShot = () => {
    const last = d.shots.length ? Math.max(...d.shots) : 0;
    const next = Math.round(Math.min(duration, last + 2) * 10) / 10;
    if (d.shots.length >= PATH_LIMITS.maxShots || d.shots.some((s) => Math.abs(s - next) < PATH_LIMITS.minShotGap)) return;
    setPathDraft({ shots: [...d.shots, next].sort((a, b) => a - b) });
  };

  return (
    <aside className="side-panel left-panel livecam-sp" aria-label={t('livecam.tab.shots')}>
      <div className="livecam-sp-scroll">
        <section className="livecam-cp-group" {...guideAnchor('livecam-bookmarks')}>
          <div className="livecam-sp-head">
            <Bookmark size={13} />
            <h4>{t('livecam.bm.title')}</h4>
            <Tip tip={t(slot === null ? 'livecam.bm.full' : 'livecam.bm.saveTip')} placement="bottom">
              <Button size="sm" variant="ghost" className="livecam-mini-btn" isDisabled={!p.canSave || slot === null}
                onPress={() => slot !== null && p.onSaveBookmark(slot)}>
                <Plus size={12} />{t('livecam.bm.save')}
              </Button>
            </Tip>
          </div>
          {bookmarks.length === 0 && <p className="livecam-cp-hint">{t('livecam.bm.empty')}</p>}
          <ul className="livecam-bm-list">
            {bookmarks.map((b) => (
              <li key={b.slot} className="livecam-bm">
                <button type="button" className="livecam-bm-main" disabled={!p.canSave} onClick={() => p.onRecallBookmark(b)}
                  aria-label={t('livecam.bm.recall', { name: b.name || t('livecam.bm.default', { n: b.slot }) })}>
                  <span className="livecam-bm-thumb">{b.thumb && <img src={b.thumb} alt="" draggable={false} />}</span>
                  <span className="livecam-bm-text">
                    {editing === b.slot ? null : <b>{b.name || t('livecam.bm.default', { n: b.slot })}</b>}
                    <small>{bookmarkMeta(b, p.status, t)}</small>
                  </span>
                  <kbd className="vrcpa-kbd">{b.slot}</kbd>
                </button>
                {editing === b.slot && (
                  <input
                    className="vrcpa-input livecam-bm-input"
                    autoFocus
                    defaultValue={b.name}
                    maxLength={40}
                    aria-label={t('livecam.bm.rename')}
                    onBlur={(e) => {
                      if (!renameCanceledRef.current) renameBookmark(b.slot, e.currentTarget.value.trim());
                      renameCanceledRef.current = false;
                      setEditing(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') {
                        renameCanceledRef.current = true;
                        setEditing(null);
                      }
                      e.stopPropagation();
                    }}
                  />
                )}
                <div className="livecam-bm-actions">
                  <IconButton icon={<span className="livecam-bm-rename" aria-hidden>Aa</span>} label={t('livecam.bm.rename')} onPress={() => { renameCanceledRef.current = false; setEditing(b.slot); }} />
                  <ConfirmIconButton icon={<Trash2 size={12} />} label={t('livecam.bm.delete')} confirmLabel={t('common.confirmAgain')} className="danger-hover" onPress={() => deleteBookmark(b.slot)} />
                </div>
              </li>
            ))}
          </ul>
          <p className="livecam-note">{t('livecam.bm.keys', { max: MAX_BOOKMARKS })}</p>
        </section>

        <section className="livecam-cp-group" {...guideAnchor('livecam-path')}>
          <div className="livecam-sp-head">
            <Route size={13} />
            <h4>{t('livecam.path.title')}</h4>
          </div>
          <Segmented<PathPreset>
            ariaLabel={t('livecam.path.title')}
            value={d.preset}
            onChange={(preset) => {
              const current = getPathDraft();
              const nextDur = draftDuration({ ...current, preset });
              commitPathDraft({
                preset,
                lensTracks: clampLensTracksDuration(current.lensTracks, nextDur),
                shots: current.shots.filter((s) => s <= nextDur),
              });
            }}
            options={PATH_PRESETS.map((id) => ({ id, label: t(`livecam.path.${id}` as DictKey), tip: t(`livecam.path.${id}Tip` as DictKey) }))}
            className="livecam-path-seg"
          />
          {opts && (
            <>
              <ProSlider label={t('livecam.path.duration')} value={opts.duration} min={1} max={60} step={0.5}
                defaultValue={DEFAULT_PATH_OPTIONS[d.preset as Exclude<PathPreset, 'custom'>].duration}
                formatValue={fmtSec} onChange={(duration) => setOpt({ duration }, false)} onCommit={() => setOpt({ duration: getPathDraft().options[d.preset as Exclude<PathPreset, 'custom'>].duration }, true)} />
              {d.preset === 'orbit' && (
                <ProSlider label={t('livecam.path.radius')} value={opts.radius} min={0.5} max={10} step={0.1} defaultValue={2.5}
                  formatValue={(v) => `${v.toFixed(1)} m`} onChange={(radius) => setOpt({ radius })} onCommit={() => commitPathDraft({})} />
              )}
              {(d.preset === 'orbit' || d.preset === 'pan') && (
                <ProSlider label={t('livecam.path.sweep')} value={opts.sweep} min={-360} max={360} step={5}
                  defaultValue={DEFAULT_PATH_OPTIONS[d.preset].sweep} unit="°" onChange={(sweep) => setOpt({ sweep })} onCommit={() => commitPathDraft({})} />
              )}
              {d.preset === 'dolly' && (
                <ProSlider label={t('livecam.path.distance')} value={opts.distance} min={-10} max={10} step={0.1} defaultValue={2}
                  formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} m`} onChange={(distance) => setOpt({ distance })} onCommit={() => commitPathDraft({})} />
              )}
              {d.preset === 'crane' && (
                <ProSlider label={t('livecam.path.height')} value={opts.height} min={-5} max={5} step={0.1} defaultValue={1.5}
                  formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} m`} onChange={(height) => setOpt({ height })} onCommit={() => commitPathDraft({})} />
              )}
            </>
          )}
          {d.preset === 'custom' && (
            <>
              <ProSlider label={t('livecam.path.duration')} value={d.customDuration} min={1} max={120} step={0.5} defaultValue={6}
                formatValue={fmtSec}
                onChange={(customDuration) => setPathDraft({ customDuration })}
                onCommit={() => {
                  const current = getPathDraft();
                  const customDuration = current.customDuration;
                  const clampedPose = clampTimedTrackDuration(current.keys, current.spans, customDuration);
                  commitPathDraft({
                    customDuration,
                    keys: clampedPose.keys,
                    spans: clampedPose.spans,
                    lensTracks: clampLensTracksDuration(current.lensTracks, customDuration),
                    shots: current.shots.filter((s) => s <= customDuration),
                  });
                }} />
              <div className="livecam-cp-col livecam-path-keys">
                <div className="livecam-cp-row">
                  <span>{t('livecam.path.keys', { n: d.keys.length })}</span>
                </div>
                <div className="livecam-path-keybtns">
                  <Button size="sm" variant="secondary" className="livecam-mini-btn livecam-path-addkey"
                    isDisabled={!p.canSave || d.keys.length >= PATH_LIMITS.maxKeys} onPress={p.onAddKey}>
                    <Plus size={12} />{t('livecam.path.addKey')}
                  </Button>
                  <ConfirmIconButton icon={<Trash2 size={12} />} label={t('livecam.path.clearKeys')} confirmLabel={t('common.confirmAgain')} isDisabled={d.keys.length === 0}
                    className="danger-hover" onPress={() => commitPathDraft({ keys: [], spans: [] })} />
                </div>
              </div>
              <p className="livecam-cp-hint">{t('livecam.path.customHint')}</p>
            </>
          )}
          <div className="livecam-cp-row livecam-curve-row" {...guideAnchor('livecam-curve')}>
            <Tip tip={t(canCurve ? 'livecam.curve.tip' : 'livecam.curve.needKeys')} placement="right">
              <Button size="sm" variant="secondary" className="livecam-curve-open"
                data-active={p.curveOpen || undefined}
                aria-expanded={p.curveOpen}
                isDisabled={!canCurve && !p.curveOpen} onPress={p.onToggleCurve}>
                <LineChart size={12} />
                <span>{t('livecam.curve.open')}</span>
                {eased && <span className="livecam-curve-badge">{t('livecam.curve.eased')}</span>}
              </Button>
            </Tip>
          </div>
          <div className="livecam-cp-col" {...guideAnchor('livecam-motion')}>
            <div className="livecam-cp-row">
              <Tip tip={t('livecam.motion.tip')} placement="right"><span>{t('livecam.motion.title')}</span></Tip>
            </div>
            <Segmented<LiveCamMotion>
              ariaLabel={t('livecam.motion.title')}
              value={p.motion}
              onChange={p.onMotion}
              options={LIVECAM_MOTION_MODES.map((id) => ({
                id,
                label: t(`livecam.motion.${id}` as DictKey),
                tip: t(`livecam.motion.${id}Tip` as DictKey),
              }))}
              className="livecam-motion-seg"
            />
          </div>
          <div className="livecam-cp-switch" {...guideAnchor('livecam-lock')} data-disabled={!lockSupported || undefined}>
            <Tip tip={t(lockSupported ? 'livecam.path.lockTip' : 'livecam.err.noWorldLock')} placement="right"><span>{t('livecam.path.lockWorld')}</span></Tip>
            <Toggle ariaLabel={t('livecam.path.lockWorld')} isSelected={d.lockWorld && lockSupported} isDisabled={!lockSupported}
              onChange={(lockWorld) => setPathDraft({ lockWorld })} />
          </div>
          <div className="livecam-cp-row livecam-path-shots" {...guideAnchor('livecam-shots')}>
            <Tip tip={t('livecam.path.shotsTip')} placement="right"><span>{t('livecam.path.shots')}</span></Tip>
            <div className="livecam-chips">
              {d.shots.map((s) => (
                <button key={s} type="button" className="livecam-chip" aria-label={t('livecam.path.removeShot', { t: s })}
                  onClick={() => setPathDraft({ shots: d.shots.filter((x) => x !== s) })}>
                  {`${s}s`}<X size={10} />
                </button>
              ))}
              <button type="button" className="livecam-chip livecam-chip-add" aria-label={t('livecam.path.addShot')} onClick={addShot}
                disabled={d.shots.length >= PATH_LIMITS.maxShots}>
                <Plus size={11} />
              </button>
            </div>
          </div>
          {p.problem && <p className="livecam-cp-warn">{p.problem}</p>}
          <div className="livecam-path-play" {...guideAnchor('livecam-play')}>
            {playingUi ? (
              <>
                <div className="livecam-path-progress" role="progressbar" aria-valuemin={0} aria-valuemax={player.duration} aria-valuenow={player.t}>
                  <span style={{ width: `${player.duration > 0 ? (player.t / player.duration) * 100 : 0}%` }} />
                </div>
                <Button size="sm" variant="secondary" className="livecam-path-stop" onPress={p.onStop}>
                  <Square size={12} />{t('livecam.path.stop')}
                </Button>
              </>
            ) : (
              <Tip tip={t(canPlay ? 'livecam.path.playTip' : d.preset === 'custom' && d.keys.length < 2 ? 'livecam.path.needKeys' : 'livecam.stage.noRig')} placement="top">
                <Button size="sm" variant="primary" className="livecam-path-start" isDisabled={!canPlay} onPress={p.onPlay}>
                  <Play size={12} />{t('livecam.path.play')}
                </Button>
              </Tip>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}

function bookmarkMeta(b: LiveBookmark, s: LiveCamStatus, t: (k: DictKey, v?: Record<string, string | number>) => string): string {
  const parts: string[] = [];
  if (b.lens) {
    parts.push(lensDisplay('zoom', b.lens.zoom, s.lensRanges));
    parts.push(lensDisplay('aperture', b.lens.aperture, s.lensRanges));
  }
  if (b.focus?.distance && b.focus.distance > 0) parts.push(t('livecam.focus.manual'));
  else if (b.focus?.afMode !== null && b.focus?.afMode !== undefined) parts.push(t(`livecam.focus.${['point', 'face', 'selfie'][b.focus.afMode] ?? 'point'}` as DictKey));
  return parts.join(' · ') || t('livecam.bm.poseOnly');
}
