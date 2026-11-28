import { guideAnchor } from '../../guide/anchors';
import { useState } from 'react';
import { ChevronRight, CircleCheck, TriangleAlert } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import { compareShotToVl2, useLastShotSize, VL2_RESOLUTION_LABEL, VL2_RESOLUTION_LONG } from '../../livecam/lastShot';
import type { LiveCamStatus, Vl2SettingName, Vl2Settings } from '../../livecam/types';
import { Segmented, Toggle } from '../ui';
import { LiveCamOutputGroup, type LiveCamOutputGroupProps } from './LiveCamOutputGroup';

const SPEEDS = ['0', '1', '2', '3'] as const;

function versionText(v: number | null): string | null {
  if (!v) return null;
  return `${Math.floor(v / 10000)}.${Math.floor(v / 100) % 100}.${v % 100}`;
}

/** 右栏「相机」页：偶尔才调的 VL2 设置。没有画面时也能改。 */
export function LiveCamCameraPanel({ status, vl2, onVl2, output }: {
  status: LiveCamStatus;
  vl2: Vl2Settings | null;
  onVl2: (name: Vl2SettingName, value: boolean | number) => void;
  output?: LiveCamOutputGroupProps;
}) {
  const t = useT();
  const [fixOpen, setFixOpen] = useState(false);
  const shot = useLastShotSize();
  const ok = status.osc === 'ok' && status.vl2 === 'ok' && vl2 !== null;
  const num = (name: Vl2SettingName) => (ok && typeof vl2![name] === 'number' ? String(vl2![name]) : null);
  const flag = (name: Vl2SettingName) => (ok && typeof vl2![name] === 'boolean' ? (vl2![name] as boolean) : null);
  const res = ok ? (vl2!.resolution as number | null) : null;
  const match = shot && res !== null ? compareShotToVl2(shot, res) : null;
  const ranges = status.lensRanges;
  const version = versionText(status.vl2Info?.version ?? null);

  const speedRow = (name: 'afSpeed' | 'trackingSpeed', label: DictKey) => (
    <div className="livecam-cp-row">
      <span>{t(label)}</span>
      <Segmented
        ariaLabel={t(label)}
        value={num(name)}
        isDisabled={num(name) === null}
        onChange={(v) => onVl2(name, Number(v))}
        options={SPEEDS.map((id) => ({ id, label: t(`livecam.speedLevel.${id}` as DictKey) }))}
      />
    </div>
  );

  const maskRow = (name: 'localPlayer' | 'remotePlayer' | 'ui' | 'items') => {
    const v = flag(name);
    return (
      <div className="livecam-cp-switch" data-disabled={v === null || undefined}>
        <span>{t(`livecam.mask.${name}` as DictKey)}</span>
        {ok && v === null && <small>{t('livecam.cp.unsupported')}</small>}
        <Toggle ariaLabel={t(`livecam.mask.${name}` as DictKey)} isSelected={v === true} isDisabled={v === null} onChange={(on) => onVl2(name, on)} />
      </div>
    );
  };

  return (
    <aside className="side-panel right-panel livecam-cp" aria-label={t('livecam.tab.camera')}>
      <div className="livecam-cp-scroll">
        {output && <LiveCamOutputGroup {...output} />}
        {!ok && (
          <p className="livecam-cp-notice">
            <TriangleAlert size={13} />
            {t(status.osc !== 'ok' ? 'livecam.cp.notConnected' : 'livecam.reason.noVl2')}
          </p>
        )}

        <section className="livecam-cp-group" {...guideAnchor('livecam-camera-focus')}>
          <h4>{t('livecam.cp.focus')}</h4>
          {speedRow('afSpeed', 'livecam.cp.afSpeed')}
          {speedRow('trackingSpeed', 'livecam.cp.trackingSpeed')}
          <p className="livecam-cp-hint">{t('livecam.cp.trackingHint')}</p>
        </section>

        <section className="livecam-cp-group" {...guideAnchor('livecam-visible')}>
          <h4>{t('livecam.cp.visible')}</h4>
          {maskRow('localPlayer')}
          {maskRow('remotePlayer')}
          {maskRow('ui')}
          {maskRow('items')}
          <p className="livecam-cp-hint">{t('livecam.cp.restoreHint')}</p>
        </section>

        <section className="livecam-cp-group" {...guideAnchor('livecam-resolution')}>
          <h4>{t('livecam.cp.output')}</h4>
          <div className="livecam-cp-row">
            <span>{t('livecam.out.vl2')}</span>
            <Segmented
              ariaLabel={t('livecam.out.vl2')}
              value={num('resolution')}
              isDisabled={num('resolution') === null}
              onChange={(v) => onVl2('resolution', Number(v))}
              options={VL2_RESOLUTION_LABEL.map((label, i) => ({ id: String(i), label }))}
            />
          </div>
          {res === 3 && <p className="livecam-cp-warn"><TriangleAlert size={13} />{t('livecam.out.8k')}</p>}
          <p className="livecam-cp-hint">{t('livecam.out.explain')}</p>
          {shot && (
            <p className={match === 'match' ? 'livecam-cp-ok' : 'livecam-cp-warn'}>
              {match === 'match' ? <CircleCheck size={13} /> : <TriangleAlert size={13} />}
              {t(match === 'match' ? 'livecam.out.match'
                : match === 'photoLarger' ? 'livecam.out.photoLarger'
                  : match === 'photoSmaller' ? 'livecam.out.photoSmaller' : 'livecam.out.lastShot', {
                w: shot.width, h: shot.height, vl2: res !== null ? VL2_RESOLUTION_LABEL[res] : '—',
                long: res !== null ? VL2_RESOLUTION_LONG[res] : '—',
              })}
            </p>
          )}
          {!shot && <p className="livecam-cp-hint">{t('livecam.out.noShot')}</p>}
          <p className="livecam-cp-hint">{t('livecam.out.stream')}</p>
        </section>

        <section className="livecam-cp-group" {...guideAnchor('livecam-fixes')}>
          <button type="button" className="livecam-cp-fold" aria-expanded={fixOpen} onClick={() => setFixOpen((v) => !v)}>
            <ChevronRight size={13} className="livecam-cp-fold-icon" />
            <span>{t('livecam.fix.title')}</span>
            <small>{t('livecam.fix.summary')}</small>
          </button>
          {fixOpen && (
            <div className="livecam-cp-fold-body">
              <div className="livecam-cp-row">
                <span>{t('livecam.fix.farPlane')}</span>
                <Segmented
                  ariaLabel={t('livecam.fix.farPlane')}
                  value={num('farPlane')}
                  isDisabled={num('farPlane') === null}
                  onChange={(v) => onVl2('farPlane', Number(v))}
                  options={['0', '1', '2'].map((id) => ({ id, label: t(`livecam.fix.farPlane.${id}` as DictKey) }))}
                />
              </div>
              <p className="livecam-cp-hint">{t('livecam.fix.farPlaneDesc')}</p>
              <div className="livecam-cp-switch" data-disabled={flag('depthEnabler') === null || undefined}>
                <span>{t('livecam.fix.depthEnabler')}</span>
                <Toggle
                  ariaLabel={t('livecam.fix.depthEnabler')}
                  isSelected={flag('depthEnabler') === true}
                  isDisabled={flag('depthEnabler') === null}
                  onChange={(on) => onVl2('depthEnabler', on)}
                />
              </div>
              <p className="livecam-cp-hint">{t('livecam.fix.depthEnablerDesc')}</p>
              <div className="livecam-cp-row">
                <span>{t('livecam.fix.depthCleaner')}</span>
                <Segmented
                  ariaLabel={t('livecam.fix.depthCleaner')}
                  value={num('depthCleaner')}
                  isDisabled={num('depthCleaner') === null}
                  onChange={(v) => onVl2('depthCleaner', Number(v))}
                  options={['0', '1', '2'].map((id) => ({ id, label: t(`livecam.fix.depthCleaner.${id}` as DictKey) }))}
                />
              </div>
              <p className="livecam-cp-hint">{t('livecam.fix.depthCleanerDesc')}</p>
            </div>
          )}
        </section>
      </div>
      <p className="livecam-cp-foot">
        {ok ? [
          version ? `VirtualLens2 ${version}` : 'VirtualLens2',
          ranges ? `${Math.round(ranges.zoomMin)}–${Math.round(ranges.zoomMax)} mm` : null,
          ranges ? `f/${ranges.apertureMin}–${ranges.apertureMax}` : null,
          ranges ? `±${ranges.exposureRange} EV` : null,
        ].filter(Boolean).join(' · ') : 'VirtualLens2 —'}
      </p>
    </aside>
  );
}
