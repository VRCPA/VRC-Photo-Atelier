/**
 * 轻量 i18n：t(key, vars) 读取当前语言；React 组件用 useT() 订阅语言变化。
 * 语言保存在软件设置中（首次启动选择，默认英语）。
 */
import { useSyncExternalStore } from 'react';
import { en, DictKey, Dict } from './en';
import { zh } from './zh';
import { zh_Hant } from './zh-Hant';
import { ja } from './ja';
import { getSettings, subscribeSettings, Locale } from '../settings/settings';

export type { DictKey } from './en';

const DICTS: Record<Locale, Dict> = { en, zh, 'zh-Hant': zh_Hant, ja };

export const LOCALES: Array<{ code: Locale; native: string; english: string }> = [
  { code: 'ja', native: '日本語', english: 'Japanese' },
  { code: 'en', native: 'English', english: 'English' },
  { code: 'zh', native: '简体中文', english: 'Simplified Chinese' },
  { code: 'zh-Hant', native: '繁體中文', english: 'Traditional Chinese' },
];

/** BCP-47 标签（日期/数字格式、<html lang>） */
export const LOCALE_TAG: Record<Locale, string> = { en: 'en-US', zh: 'zh-CN', 'zh-Hant': 'zh-TW', ja: 'ja-JP' };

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
