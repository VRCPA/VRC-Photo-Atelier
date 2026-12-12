import { Bookmark, Filter, FolderSync, Grid2x2, Images, Info } from 'lucide-react';
import type { GuideCategoryDef } from '../types';

export const guideLibrary: GuideCategoryDef = {
  id: 'library',
  icon: Images,
  topics: [
    {
      // 依据：LibraryView.tsx、settings.libraryMode*、lib.*
      id: 'library-browse',
      icon: Grid2x2,
      requires: ['photo'],
      settingsTab: 'general',
      steps: [
        { id: 'tab', target: 'top-modules', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'group', target: 'lib-group-by', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'breadcrumbs', target: 'lib-breadcrumbs', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'sort', target: 'lib-sort', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'open', target: 'lib-first-card', prepare: [{ type: 'module', mode: 'library' }] },
      ],
    },
    {
      // 依据：LibraryView.tsx、Filmstrip.tsx、lib.filter*、strip.*
      id: 'library-filter',
      icon: Filter,
      requires: ['photo'],
      steps: [
        { id: 'filter', target: 'lib-filter', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'strip', target: 'strip-filters', prepare: [{ type: 'module', mode: 'library' }] },
      ],
    },
    {
      // 依据：ctx.*、keys.*、App.tsx 键盘处理、SettingsModal.tsx general 标签页
      id: 'library-marks',
      icon: Bookmark,
      requires: ['photo'],
      settingsTab: 'general',
      steps: [
        { id: 'menu', target: 'lib-first-card', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'keys', target: 'strip-photos', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'filter', target: 'strip-filters', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
    },
    {
      // 依据：VrcInfoCard.tsx、vrc.*
      id: 'library-vrc-info',
      icon: Info,
      requires: ['vrcPhoto'],
      steps: [
        { id: 'card', target: 'vrc-card', prepare: [{ type: 'tool', tool: 'develop' }] },
        { id: 'copy', target: 'vrc-card', prepare: [{ type: 'tool', tool: 'develop' }] },
      ],
    },
    {
      // 依据：VrcImportSettings.tsx、electron/vrc-import.cjs、vrcImport.*
      id: 'library-vrc-import',
      icon: FolderSync,
      requires: ['desktop'],
      settingsTab: 'general',
      steps: [],
    },
  ],
};
