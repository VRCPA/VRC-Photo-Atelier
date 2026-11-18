import { useEffect, useState } from 'react';
import { Tabs } from '@heroui/react';
import { Columns3, IdCard } from 'lucide-react';
import { useT } from '../../i18n';
import type { PhotoItem } from '../../types/editor';
import { ComicEditor } from '../comic/ComicEditor';
import { PersonalCardPanel } from './PersonalCardPanel';
import { registerComicActivator } from '../../mcp/comicBridge';
import { guideAnchor } from '../../guide/anchors';
import { registerMoreFeatureActivator } from '../../guide/bridge';

export interface MoreFeaturesViewProps { photos: PhotoItem[]; active: boolean; onEditPhoto?: (id: string) => void }

type Feature = 'comic' | 'card';
function initialFeature(): Feature {
  try { return localStorage.getItem('rps.more.activeTab') === 'card' ? 'card' : 'comic'; } catch { return 'comic'; }
}

/** Persistent feature shell; individual editors keep their own state when inactive. */
export function MoreFeaturesView({ photos, active, onEditPhoto }: MoreFeaturesViewProps) {
  const t = useT();
  const [feature, setFeature] = useState<Feature>(initialFeature);
  useEffect(() => registerComicActivator(() => {
    setFeature('comic');
    try { localStorage.setItem('rps.more.activeTab', 'comic'); } catch { /* Private storage may be unavailable. */ }
  }), []);
  useEffect(() => registerMoreFeatureActivator((next) => {
    setFeature(next);
    try { localStorage.setItem('rps.more.activeTab', next); } catch { /* Private storage may be unavailable. */ }
  }), []);
  return <section className="more-root" hidden={!active} aria-label={t('more.title')}>
    <Tabs orientation="vertical" selectedKey={feature} className="more-features" onSelectionChange={key => {
      if (key !== 'comic' && key !== 'card') return;
      setFeature(key); try { localStorage.setItem('rps.more.activeTab', key); } catch { /* Private storage may be unavailable. */ }
    }}>
      <nav className="more-nav" aria-label={t('more.title')} {...guideAnchor('more-nav')}>
        <h2 className="panel-section-title">{t('more.title')}</h2>
        <Tabs.ListContainer><Tabs.List aria-label={t('more.title')}>
          <Tabs.Tab id="comic" {...guideAnchor('more-tab-comic')}><Columns3 size={16} /><span title={t('more.nav.comic')}>{t('more.nav.comic')}</span><Tabs.Indicator /></Tabs.Tab>
          <Tabs.Tab id="card" {...guideAnchor('more-tab-card')}><IdCard size={16} /><span title={t('card.title')}>{t('card.title')}</span><Tabs.Indicator /></Tabs.Tab>
        </Tabs.List></Tabs.ListContainer>
      </nav>
      <div className="more-content">
        <Tabs.Panel id="comic" shouldForceMount className="more-feature-panel">
          <ComicEditor photos={photos} active={active && feature === 'comic'} onEditPhoto={onEditPhoto} />
        </Tabs.Panel>
        <Tabs.Panel id="card" shouldForceMount className="more-feature-panel">
          <PersonalCardPanel photos={photos} active={active && feature === 'card'} />
        </Tabs.Panel>
      </div>
    </Tabs>
  </section>;
}
