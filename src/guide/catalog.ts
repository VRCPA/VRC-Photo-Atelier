import { guidePurpose } from './content/purpose';
import { guideStart } from './content/start';
import { guideLibrary } from './content/library';
import { guideDevelop } from './content/develop';
import { guideExport } from './content/export';
import { guideMore } from './content/more';
import { guideSettings } from './content/settings';
import type { GuideCategory } from './types';

export const GUIDE_CATALOG: GuideCategory[] = [
  guidePurpose,
  guideStart,
  guideLibrary,
  guideDevelop,
  guideExport,
  guideMore,
  guideSettings,
];
