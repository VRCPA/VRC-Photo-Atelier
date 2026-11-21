import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Label } from '@heroui/react';
import { Eye, EyeOff } from 'lucide-react';
import {
  BORDER_META_KEYS,
  displayToTemplate,
  slotMaxLength,
  templateToDisplay,
} from '../../../borders/template';
import type { BorderMetaKey, BorderMetaValues, BorderSlotSchema } from '../../../borders/types';
import { getLocale, useT } from '../../../i18n';
import { IconButton } from '../../ui';

export interface SlotFieldProps {
  schema: BorderSlotSchema;
  template: string;
  hidden?: boolean;
  resolved: string;
  meta: BorderMetaValues;
  onTemplate: (tpl: string) => void;
  onHidden?: (hidden: boolean) => void;
}

const NO_SPACE_BEFORE = /[\s·|/,，、\-—~]/;

export function SlotField({
  schema,
  template,
  hidden = false,
  resolved,
  meta,
  onTemplate,
  onHidden,
}: SlotFieldProps) {
  const t = useT();
  const locale = getLocale();
  const id = useId();
  const maxLen = slotMaxLength(schema);

  const labelOf = useCallback(
    (k: BorderMetaKey) => t(`border.meta.${k}`),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, locale],
  );

  const [text, setText] = useState(() => templateToDisplay(template, labelOf));
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCaretRef = useRef<number | null>(null);
  const latestTextRef = useRef(text);
  latestTextRef.current = text;
  const pendingTemplateRef = useRef(template);
  const onTemplateRef = useRef(onTemplate);
  onTemplateRef.current = onTemplate;
  const prevLocaleRef = useRef(locale);

  const commitNow = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    onTemplateRef.current(pendingTemplateRef.current);
  }, []);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  useEffect(() => {
    const localeChanged = prevLocaleRef.current !== locale;
    prevLocaleRef.current = locale;
    if (localeChanged && dirtyRef.current) {
      const committed = pendingTemplateRef.current;
      commitNow();
      setText(templateToDisplay(committed, labelOf));
      return;
    }
    if (!localeChanged && inputRef.current && document.activeElement === inputRef.current) return;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    dirtyRef.current = false;
    pendingTemplateRef.current = template;
    setText(templateToDisplay(template, labelOf));
  }, [template, labelOf, locale, commitNow]);

  useLayoutEffect(() => {
    const pos = pendingCaretRef.current;
    if (pos === null || !inputRef.current) return;
    pendingCaretRef.current = null;
    inputRef.current.focus();
    inputRef.current.setSelectionRange(pos, pos);
  }, [text]);

  const scheduleChange = (next: string) => {
    const clipped = next.length > maxLen ? next.slice(0, maxLen) : next;
    latestTextRef.current = clipped;
    pendingTemplateRef.current = displayToTemplate(clipped, labelOf);
    setText(clipped);
    dirtyRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(commitNow, 250);
  };

  const insert = (k: BorderMetaKey) => {
    const el = inputRef.current;
    const cur = latestTextRef.current;
    const wasFocused = !!el && document.activeElement === el;
    const start = wasFocused ? (el.selectionStart ?? cur.length) : cur.length;
    const end = wasFocused ? (el.selectionEnd ?? start) : cur.length;
    const prev = start > 0 ? cur[start - 1] : '';
    const needSpace = start > 0 && !NO_SPACE_BEFORE.test(prev);
    const token = `{${labelOf(k)}}`;
    const insertion = (needSpace ? ' ' : '') + token;
    const remaining = Math.max(0, maxLen - (cur.length - (end - start)));
    const clippedInsert = insertion.slice(0, remaining);
    if (!clippedInsert) {
      el?.focus();
      return;
    }
    if (el) {
      if (!wasFocused) el.focus();
      el.setSelectionRange(start, end);
      // Native insertText preserves the browser's Ctrl+Z / Ctrl+Y undo stack together with manual typing.
      if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, clippedInsert)) {
        return;
      }
    }
    const next = (cur.slice(0, start) + clippedInsert + cur.slice(end)).slice(0, maxLen);
    pendingCaretRef.current = Math.min(start + clippedInsert.length, next.length);
    scheduleChange(next);
  };

  const chips = useMemo(
    () => BORDER_META_KEYS.filter(k => Boolean(meta[k]?.trim())),
    [meta],
  );

  const sharedInputProps = {
    id,
    ref: inputRef,
    className: 'border-slot-input',
    value: text,
    maxLength: maxLen,
    onBlur: () => { commitNow(); },
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => scheduleChange(e.target.value),
  };

  return (
    <div className="border-slot" data-hidden={hidden || undefined}>
      <div className="border-slot-head">
        <Label className="border-slot-label" htmlFor={id}>{t(schema.labelKey)}</Label>
        {onHidden && (
          <IconButton
            size="sm"
            icon={hidden ? <EyeOff size={14} /> : <Eye size={14} />}
            label={t(hidden ? 'border.slotShown' : 'border.slotHidden')}
            tip={t(hidden ? 'border.slotShown' : 'border.slotHidden')}
            onPress={() => onHidden(!hidden)}
          />
        )}
      </div>
      {schema.multiline ? (
        <textarea {...sharedInputProps} rows={3} />
      ) : (
        <input {...sharedInputProps} type="text" />
      )}
      <div className="border-slot-preview">
        {resolved ? t('border.preview', { text: resolved }) : t('border.previewEmpty')}
      </div>
      {chips.length > 0 && (
        <div className="border-slot-chips" aria-label={t('border.insertMeta')}>
          <span className="border-slot-chips-label">{t('border.insertMeta')}</span>
          {chips.map(k => (
            <button
              key={k}
              type="button"
              className="border-chip"
              title={meta[k]}
              onMouseDown={e => e.preventDefault()}
              onClick={() => insert(k)}
            >
              {t(`border.meta.${k}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
