import { Columns3, Palette, Send, Share2, ShieldAlert } from 'lucide-react';
import type { GuideCategoryDef } from '../types';

export const guideExport: GuideCategoryDef = {
  id: 'export',
  icon: Share2,
  topics: [
    {
      // 依据：ExportModal.tsx、ExportSettingsForm.tsx、export.*
      id: 'export-photo',
      icon: Send,
      requires: ['photo'],
      settingsTab: 'export',
      steps: [
        { id: 'export', target: 'top-export', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'save', target: 'top-save', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
    },
    {
      // 依据：RightDevelopDock.tsx、useCanvasInteraction.ts、useExportActions.ts、ExportModal.tsx、crop.x*
      id: 'export-x-split',
      icon: Columns3,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'split', target: 'dock-crop-xsplit', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'frame', target: 'stage', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'export', target: 'top-export', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
    },
    {
      // 依据：LutExportDialog.tsx、lutExport.*
      id: 'export-lut',
      icon: Palette,
      requires: ['photo'],
      steps: [
        { id: 'import', target: 'left-lut-import', prepare: [{ type: 'showLutPresets' }] },
        { id: 'presets', target: 'left-preset-cats', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'export', target: 'top-export', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
    },
    {
      // 依据：McpSettingsPanel.tsx、VrcInfoCard.tsx、sb.*、mcp.terms.9
      id: 'export-shadowban',
      icon: ShieldAlert,
      requires: ['desktop'],
      settingsTab: 'mcp',
      steps: [
        { id: 'result', target: 'vrc-card', prepare: [{ type: 'tool', tool: 'develop' }] },
      ],
    },
  ],
};
