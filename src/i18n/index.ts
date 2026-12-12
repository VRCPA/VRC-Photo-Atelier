/**
 * 轻量 i18n：t(key, vars) 读取当前语言；React 组件用 useT() 订阅语言变化。
 * 语言保存在软件设置中（首次启动选择，默认英语）。
 */
import { useSyncExternalStore } from 'react';
import {
  UI_DICTS as DICTS,
  GUIDE_LOCALES,
  LOCALES,
  LOCALE_TAG,
  type DictKey,
  type Dict,
  type GuideLocaleBundle,
} from './bundles';
import { getSettings, subscribeSettings, Locale } from '../settings/settings';

export type { DictKey, Dict, GuideLocaleBundle };
export { GUIDE_LOCALES, LOCALES, LOCALE_TAG };

const en: Dict = DICTS.en;

let previewLocale: Locale = 'en';
const previewListeners = new Set<() => void>();

/** 首次启动向导在未正式保存语言前实时预览所选语言 */
export function setPreviewLocale(locale: Locale) {
  if (previewLocale === locale) return;
  previewLocale = locale;
  previewListeners.forEach((l) => l());
}

function subscribeLocale(fn: () => void) {
  const unsubSettings = subscribeSettings(fn);
  previewListeners.add(fn);
  return () => {
    unsubSettings();
    previewListeners.delete(fn);
  };
}

export const getLocale = (): Locale => getSettings().language ?? previewLocale;

export type TVars = Record<string, string | number>;

export function tIn(locale: Locale, key: DictKey, vars?: TVars): string {
  const dict = DICTS[locale];
  let s = dict[key] || en[key] || key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

export function t(key: DictKey, vars?: TVars): string {
  return tIn(getLocale(), key, vars);
}

/** 判断某个字符串 key 是否存在（用于预设等动态 key） */
export function hasKey(key: string): key is DictKey {
  return key in en;
}

/** 本地化的时间字符串（历史记录、快照） */
export const timeString = (d = new Date()) => d.toLocaleTimeString(LOCALE_TAG[getLocale()], { hour12: false });

const monthNameFormatters: Partial<Record<Locale, Intl.DateTimeFormat>> = {};

/** 本地化的月份名称（英文返回 January–December，中/日文返回 1月–12月） */
export function monthLabel(month: number | string, locale: Locale = getLocale()): string {
  const num = typeof month === 'number' ? month : Number(month);
  if (!Number.isInteger(num) || num < 1 || num > 12) return String(month);
  let fmt = monthNameFormatters[locale];
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(LOCALE_TAG[locale], { month: 'long', timeZone: 'UTC' });
    monthNameFormatters[locale] = fmt;
  }
  const monthName = fmt.format(new Date(Date.UTC(2000, num - 1, 1)));
  return tIn(locale, 'lib.monthLabel', { month: num, monthName });
}

/** 订阅语言变化并返回 t（组件内使用，语言切换时重新渲染） */
export function useT() {
  useSyncExternalStore(subscribeLocale, getLocale);
  return t;
}
