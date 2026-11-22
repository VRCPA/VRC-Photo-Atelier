import { createElement, type ReactNode } from 'react';
import { getLocale } from '../i18n';
import type { GuideCategory, GuideTopic, GuideTopicText } from './types';

export function guideText(topic: GuideTopic): GuideTopicText {
  return topic.text[getLocale()] ?? topic.text.en ?? topic.text.zh;
}

export function categoryTitle(category: GuideCategory): string {
  return category.title[getLocale()] ?? category.title.en ?? category.title.zh;
}

export function renderGuideText(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(/`([^`]*)`/g)) {
    const [raw, shortcut] = match;
    if (!shortcut) continue;
    const start = match.index;
    if (start > end) parts.push(text.slice(end, start));
    parts.push(createElement('kbd', { className: 'vrcpa-kbd', key: start }, shortcut));
    end = start + raw.length;
  }
  if (end === 0) return text;
  if (end < text.length) parts.push(text.slice(end));
  return parts;
}
