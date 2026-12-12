/**
 * Pure locale bundle loader (no React / DOM / window dependencies).
 * Both the renderer i18n runtime and pure-Node tests import locale data from here.
 */
import meta from '../../locales/meta.json';
import enBundle from '../../locales/en.json';
import zhBundle from '../../locales/zh.json';
import zhHantBundle from '../../locales/zh-Hant.json';
import jaBundle from '../../locales/ja.json';
import type { GuideTopicText } from '../guide/types';

export type Locale = 'en' | 'zh' | 'zh-Hant' | 'ja';
export type DictKey = keyof typeof enBundle.ui;
export type Dict = Record<DictKey, string>;

export interface GuideLocaleBundle {
  categories: Record<string, string>;
  topics: Record<string, GuideTopicText>;
}

export const LOCALE_BUNDLES = {
  en: enBundle,
  zh: zhBundle,
  'zh-Hant': zhHantBundle,
  ja: jaBundle,
} as const;

export const UI_DICTS: Record<Locale, Dict> = {
  en: enBundle.ui,
  zh: zhBundle.ui,
  'zh-Hant': zhHantBundle.ui,
  ja: jaBundle.ui,
};

export const GUIDE_LOCALES: Record<Locale, GuideLocaleBundle> = {
  en: enBundle.guide,
  zh: zhBundle.guide,
  'zh-Hant': zhHantBundle.guide,
  ja: jaBundle.guide,
};

export const LOCALES: Array<{ code: Locale; native: string; english: string }> = meta.locales.map(
  ({ code, native, english }) => ({ code: code as Locale, native, english }),
);

export const LOCALE_CODES: readonly Locale[] = LOCALES.map((l) => l.code);

/** BCP-47 标签（日期/数字格式、<html lang>） */
export const LOCALE_TAG: Record<Locale, string> = Object.fromEntries(
  meta.locales.map(({ code, tag }) => [code, tag]),
) as Record<Locale, string>;
