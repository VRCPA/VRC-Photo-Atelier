import { useEffect, useRef, useState } from 'react';
import { Button, Chip } from '@heroui/react';
import { ArrowRight, PanelsTopLeft } from 'lucide-react';
import { COMIC_STARTER_TEMPLATE, COMIC_TEMPLATES, renderTemplateThumb } from '../../comic/templates';
import type { ComicTemplate } from '../../comic/types';
import { leafIds } from './editorModel';
import { useT } from '../../i18n';
import { Segmented } from '../ui';
import type { GuideAnchorId } from '../../guide/anchors';

function TemplateCard({ item, selected, onSelect }: { item: ComicTemplate; selected: boolean; onSelect: (item: ComicTemplate) => void }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const name = t(item.nameKey as Parameters<typeof t>[0]);
  useEffect(() => {
    const src = renderTemplateThumb(item, 320);
    const target = canvas.current;
    if (!target) return;
    target.width = src.width; target.height = src.height;
    target.getContext('2d')?.drawImage(src, 0, 0);
  }, [item]);
  return <button type="button" className={`comic-template-card ${selected ? 'is-selected' : ''}`} aria-pressed={selected} aria-label={name} onClick={() => onSelect(item)}>
    <span className="comic-template-preview"><canvas ref={canvas} aria-hidden /></span>
    <span className="comic-template-meta"><span title={name}>{name}</span><Chip size="sm" variant="soft">{t('comic.panelCount', { n: leafIds(item.layout).length })}</Chip></span>
  </button>;
}

/** Template grid used both as the empty-project page and inside the template dialog. */
export function TemplateGallery({ selectedId, onSelect, guideId }: { selectedId?: string; onSelect: (item: ComicTemplate) => void; guideId?: GuideAnchorId }) {
  const t = useT();
  const [category, setCategory] = useState<'all' | 'collage' | 'yonkoma'>('all');
  const items = COMIC_TEMPLATES.filter(item => item.id !== COMIC_STARTER_TEMPLATE.id && (category === 'all' || item.category === category));
  return <div className="comic-gallery">
    <Button data-guide={guideId} variant="secondary" className="comic-start-card" onPress={() => onSelect(COMIC_STARTER_TEMPLATE)} aria-label={t('comic.startSingle')}>
      <span className="comic-start-icon" aria-hidden><PanelsTopLeft size={24} /></span>
      <span className="comic-start-copy"><strong>{t('comic.startSingle')}</strong><span>{t('comic.startSingleHint')}</span></span>
      <ArrowRight size={18} aria-hidden />
    </Button>
    <Segmented value={category} onChange={setCategory} ariaLabel={t('comic.template')} fullWidth={false} options={[
      { id: 'all', label: t('comic.all') },
      { id: 'collage', label: t('comic.cat.collage') },
      { id: 'yonkoma', label: t('comic.cat.yonkoma') },
    ]} />
    <div className="comic-gallery-grid">
      {items.map(item => <TemplateCard key={item.id} item={item} selected={item.id === selectedId} onSelect={onSelect} />)}
    </div>
  </div>;
}
