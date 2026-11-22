import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, ComboBox, Input, ListBox } from '@heroui/react';
import { Check, Loader2, Type } from 'lucide-react';
import type { TextStyle } from '../../comic/types';
import { useT, type DictKey } from '../../i18n';
import { Tip } from '../ui';
import { detectSystemFonts, querySystemFonts } from './systemFonts';

const FONT_KEY: Record<TextStyle['font'], DictKey> = {
  gothic: 'comic.font.gothic', mincho: 'comic.font.mincho', rounded: 'comic.font.rounded', heavy: 'comic.font.heavy',
};

/** Search and local font discovery share one compact field. Loading never changes the artwork. */
export function ComicFontField({ style, onChange }: { style: TextStyle; onChange: (patch: Partial<TextStyle>) => void }) {
  const t = useT(), labelId = useId();
  const fontLabel = t('comic.font');
  const [families, setFamilies] = useState<string[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const mounted = useRef(false), pending = useRef(false);
  useEffect(() => {
    mounted.current = true;
    setFamilies(detectSystemFonts());
    return () => { mounted.current = false; };
  }, []);
  const options = useMemo(() => [
    ...(Object.keys(FONT_KEY) as TextStyle['font'][]).map(id => ({ id, label: t(FONT_KEY[id]) })),
    ...[...new Set(style.family ? [style.family, ...families] : families)]
      .sort((a, b) => a.localeCompare(b)).map(name => ({ id: `sys:${name}`, label: name })),
  ], [families, style.family, fontLabel]);
  const load = async () => {
    if (pending.current) return;
    pending.current = true; setState('loading');
    try {
      const names = await querySystemFonts();
      if (mounted.current) { setFamilies(previous => [...new Set([...previous, ...names])]); setState('loaded'); }
    } catch {
      if (mounted.current) setState('error');
    } finally { pending.current = false; }
  };
  return <div className="comic-font-field">
    <span id={labelId} className="comic-field-label">{fontLabel}</span>
    <div className="comic-font-row">
      <ComboBox key={fontLabel} className="comic-font-combo" allowsEmptyCollection aria-labelledby={labelId} selectedKey={style.family ? `sys:${style.family}` : style.font}
        defaultItems={options} onSelectionChange={key => {
          const option = options.find(entry => entry.id === key);
          if (!option) return;
          if (option.id.startsWith('sys:')) onChange({ family: option.id.slice(4) });
          else onChange({ font: option.id as TextStyle['font'], family: '' });
        }}>
        <ComboBox.InputGroup>
          <Input className="vrcpa-input" placeholder={t('comic.searchFonts')} />
          <ComboBox.Trigger aria-label={t('comic.font')} />
        </ComboBox.InputGroup>
        <ComboBox.Popover className="comic-font-popover">
          <ListBox<{ id: string; label: string }> renderEmptyState={() => <p className="comic-font-empty">{t('comic.noFonts')}</p>}>
            {option => <ListBox.Item id={option.id} textValue={option.label}>
              <span className="comic-font-name" title={option.label}>{option.label}</span><ListBox.ItemIndicator />
            </ListBox.Item>}
          </ListBox>
        </ComboBox.Popover>
      </ComboBox>
      <Tip tip={t('comic.loadFontsTip')} placement="left">
        <Button isIconOnly size="sm" variant="ghost" className="comic-font-load" isDisabled={state === 'loading'}
          aria-label={t('comic.loadFonts')} aria-busy={state === 'loading'} onPress={() => { void load(); }}>
          {state === 'loading' ? <Loader2 size={16} className="spin" /> : state === 'loaded' ? <Check size={16} /> : <Type size={16} />}
        </Button>
      </Tip>
    </div>
    <span className="comic-sr-only" role="status">{state === 'loaded' ? t('comic.fontsLoaded', { count: families.length }) : ''}</span>
    {state === 'error' && <p className="comic-font-error" role="alert">{t('comic.fontsError')}</p>}
  </div>;
}
