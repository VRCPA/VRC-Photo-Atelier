import { Compass, FolderOpen, LayoutDashboard, Save } from 'lucide-react';
import type { GuideCategoryDef } from '../types';

export const guideStart: GuideCategoryDef = {
  id: 'start',
  icon: Compass,
  topics: [
    {
      id: 'start-quickstart',
      icon: Compass,
      steps: [
        { id: 'open-photo', target: 'lib-first-card', fallback: { target: 'top-import', hintKey: 'guide.quickstart.openPhotoFallback' }, prepare: [{ type: 'module', mode: 'library' }], advanceWhen: 'enterDevelop' },
        { id: 'presets', target: 'left-presets', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'mcp', target: 'top-mcp', fallback: { target: 'top-settings', hintKey: 'guide.quickstart.mcpFallback' }, secondaryAction: { type: 'openSettings', tab: 'mcp', labelKey: 'guide.openMcpSettings' } },
        { id: 'manual', target: 'top-manual', primaryFinishAction: { type: 'openManual', labelKey: 'guide.openManual' } },
      ],
    },
    {
      // 依据：App.tsx、LeftSidebar.tsx、RightDevelopDock.tsx、Filmstrip.tsx
      id: 'start-overview',
      icon: LayoutDashboard,
      steps: [
        { id: 'modules', target: 'top-modules', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'left', target: 'left-panel', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'stage', target: 'stage', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'dock', target: 'dock', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'strip', target: 'strip', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'manual', target: 'top-manual' },
      ],
    },
    {
      // 依据：welcome.*、vrcWs.*、top.import*、lib.refresh*、App.tsx 拖放处理
      id: 'start-workspace',
      icon: FolderOpen,
      requires: ['desktop'],
      steps: [
        { id: 'workspace', target: 'top-workspace', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'import', target: 'top-import', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'drop', target: 'stage', prepare: [{ type: 'module', mode: 'library' }] },
        { id: 'refresh', target: 'lib-refresh', prepare: [{ type: 'module', mode: 'library' }] },
      ],
    },
    {
      // 依据：welcome.desc2、top.save*、strip.unsavedTip、settings.autoSave* / saveOnSwitch* / historyLimit*
      id: 'start-save',
      icon: Save,
      requires: ['desktop'],
      settingsTab: 'saving',
      steps: [
        { id: 'save', target: 'top-save', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'unsaved', target: 'strip-photos', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'settings', target: 'top-settings' },
      ],
    },
  ],
};
