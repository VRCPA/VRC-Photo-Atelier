import { GUIDE_LOCALES, LOCALES, type Locale } from '../i18n/bundles';
import { guidePurpose } from './content/purpose';
import { guideStart } from './content/start';
import { guideLibrary } from './content/library';
import { guideDevelop } from './content/develop';
import { guideExport } from './content/export';
import { guideMore } from './content/more';
import { guideSettings } from './content/settings';
import type { GuideCategory, GuideCategoryDef, GuideTopic, GuideTopicText } from './types';

function hydrateCategory(def: GuideCategoryDef): GuideCategory {
  const title = {} as Record<Locale, string>;
  for (const { code } of LOCALES) {
    title[code] = GUIDE_LOCALES[code].categories[def.id];
  }
  const topics: GuideTopic[] = def.topics.map((topicDef) => {
    const text = {} as Record<Locale, GuideTopicText>;
    for (const { code } of LOCALES) {
      text[code] = GUIDE_LOCALES[code].topics[topicDef.id];
    }
    return { ...topicDef, text };
  });
  return {
    id: def.id,
    icon: def.icon,
    title,
    topics,
  };
}

export const GUIDE_CATALOG: GuideCategory[] = [
  guidePurpose,
  guideStart,
  guideLibrary,
  guideDevelop,
  guideExport,
  guideMore,
  guideSettings,
].map(hydrateCategory);
