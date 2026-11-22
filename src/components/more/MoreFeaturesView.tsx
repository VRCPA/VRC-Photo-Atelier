import { memo, useEffect, useState } from 'react';
import { Tabs } from '@heroui/react';
import { Columns3, Frame, IdCard } from 'lucide-react';
import { useT } from '../../i18n';
import type { PhotoItem } from '../../types/editor';
import { ComicEditor } from '../comic/ComicEditor';
import { PersonalCardPanel } from './PersonalCardPanel';
import { BorderPanel } from './border/BorderPanel';
import { registerBorderOpener } from '../../borders/bridge';
import { registerComicActivator } from '../../mcp/comicBridge';
import { guideAnchor } from '../../guide/anchors';
import { registerMoreFeatureActivator } from '../../guide/bridge';

export interface MoreFeaturesViewProps {
  photos: PhotoItem[];
  active: boolean;
  onEditPhoto?: (id: string) => void;
  /** Latest photos for background (MCP) reads while the hidden view skips re-renders. */
  getPhotos?: () => PhotoItem[];
}

type Feature = 'comic' | 'card' | 'border';
function initialFeature(): Feature {
  try {
    const saved = localStorage.getItem('vrcpa.more.activeTab');
    return saved === 'card' || saved === 'border' ? saved : 'comic';
  } catch { return 'comic'; }
}

const MemoComicEditor = memo(ComicEditor, (prev, next) =>
  prev.active === next.active && prev.onEditPhoto === next.onEditPhoto && prev.getPhotos === next.getPhotos
  && (!next.active || prev.photos === next.photos));

const MemoPersonalCardPanel = memo(PersonalCardPanel, (prev, next) =>
  prev.active === next.active && (!next.active || prev.photos === next.photos));

const MemoBorderPanel = memo(BorderPanel, (prev, next) =>
  prev.active === next.active && (!next.active || prev.photos === next.photos));

/** Persistent feature shell; individual editors keep their own state when inactive. */
function MoreFeaturesViewImpl({ photos, active, onEditPhoto, getPhotos }: MoreFeaturesViewProps) {
  const t = useT();
  const [feature, setFeature] = useState<Feature>(initialFeature);
  useEffect(() => registerComicActivator(() => {
    setFeature('comic');
    try { localStorage.setItem('vrcpa.more.activeTab', 'comic'); } catch { /* Private storage may be unavailable. */ }
  }), []);
  useEffect(() => registerMoreFeatureActivator((next) => {
    setFeature(next);
    try { localStorage.setItem('vrcpa.more.activeTab', next); } catch { /* Private storage may be unavailable. */ }
  }), []);
  useEffect(() => registerBorderOpener(() => {
    setFeature('border');
    try { localStorage.setItem('vrcpa.more.activeTab', 'border'); } catch { /* Private storage may be unavailable. */ }
  }), []);
  return <section className="more-root" hidden={!active} aria-label={t('more.title')}>
    <Tabs orientation="vertical" selectedKey={feature} className="more-features" onSelectionChange={key => {
      if (key !== 'comic' && key !== 'card' && key !== 'border') return;
      setFeature(key); try { localStorage.setItem('vrcpa.more.activeTab', key); } catch { /* Private storage may be unavailable. */ }
    }}>
      <nav className="more-nav" aria-label={t('more.title')} {...guideAnchor('more-nav')}>
        <h2 className="panel-section-title">{t('more.title')}</h2>
        <Tabs.ListContainer><Tabs.List aria-label={t('more.title')}>
          <Tabs.Tab id="comic" {...guideAnchor('more-tab-comic')}><Columns3 size={16} /><span title={t('more.nav.comic')}>{t('more.nav.comic')}</span><Tabs.Indicator /></Tabs.Tab>
          <Tabs.Tab id="card" {...guideAnchor('more-tab-card')}><IdCard size={16} /><span title={t('card.title')}>{t('card.title')}</span><Tabs.Indicator /></Tabs.Tab>
          <Tabs.Tab id="border" {...guideAnchor('more-tab-border')}><Frame size={16} /><span title={t('more.nav.border')}>{t('more.nav.border')}</span><Tabs.Indicator /></Tabs.Tab>
        </Tabs.List></Tabs.ListContainer>
      </nav>
      <div className="more-content">
        <Tabs.Panel id="comic" shouldForceMount className="more-feature-panel">
          <MemoComicEditor photos={photos} active={active && feature === 'comic'} onEditPhoto={onEditPhoto} getPhotos={getPhotos} />
        </Tabs.Panel>
        <Tabs.Panel id="card" shouldForceMount className="more-feature-panel">
          <MemoPersonalCardPanel photos={photos} active={active && feature === 'card'} />
        </Tabs.Panel>
        <Tabs.Panel id="border" shouldForceMount className="more-feature-panel">
          <MemoBorderPanel photos={photos} active={active && feature === 'border'} />
        </Tabs.Panel>
      </div>
    </Tabs>
  </section>;
}

/**
 * The view stays mounted (hidden) in every module. While hidden, ignore photo-list churn
 * (e.g. every develop slider tick) so the force-mounted comic/card editors do not re-render;
 * it catches up with the latest photos as soon as it becomes active.
 */
export const MoreFeaturesView = memo(MoreFeaturesViewImpl, (prev, next) =>
  prev.active === next.active && prev.onEditPhoto === next.onEditPhoto && prev.getPhotos === next.getPhotos
  && (!next.active || prev.photos === next.photos));
