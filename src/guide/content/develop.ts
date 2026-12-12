import {
  Blend,
  Copy,
  Crop,
  Eye,
  History,
  Layers,
  SlidersHorizontal,
  SlidersVertical,
  Sparkles,
  WandSparkles,
} from 'lucide-react';
import type { GuideCategoryDef } from '../types';

export const guideDevelop: GuideCategoryDef = {
  id: 'develop',
  icon: SlidersHorizontal,
  topics: [
    {
      // 依据：App.tsx 快捷键、Histogram.tsx、top.*
      id: 'develop-view',
      icon: Eye,
      requires: ['photo'],
      steps: [
        { id: 'tab', target: 'top-modules', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'stage', target: 'stage', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'compare', target: 'top-compare', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'original', target: 'top-original', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'history', target: 'top-history', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'histogram', target: 'dock-histogram', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
    },
    {
      // 依据：LeftSidebar.tsx、App.tsx handleApplyPreset / handleSaveCustomPreset
      id: 'develop-presets',
      icon: Sparkles,
      requires: ['photo'],
      steps: [
        { id: 'list', target: 'left-presets', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'cats', target: 'left-preset-cats', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'intensity', target: 'left-preset-intensity', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'new', target: 'left-preset-new', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'presets' }] },
        { id: 'import', target: 'top-import-preset', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
    },
    {
      // 依据：RightDevelopDock.tsx、src/ai/optionalModels.ts、tool.*
      id: 'develop-auto',
      icon: WandSparkles,
      requires: ['photo'],
      steps: [
        { id: 'auto', target: 'dock-auto', prepare: [{ type: 'tool', tool: 'develop' }] },
        { id: 'portrait', target: 'dock-ai-portrait', prepare: [{ type: 'tool', tool: 'develop' }] },
        { id: 'portrait-panel', target: 'dock-sec-portrait', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'portrait' }] },
        { id: 'wb', target: 'dock-wb-picker', prepare: [{ type: 'tool', tool: 'develop' }] },
      ],
    },
    {
      // 依据：RightDevelopDock.tsx、ProSlider.tsx、basic.*、panel.*
      id: 'develop-global',
      icon: SlidersVertical,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'develop' }] },
        { id: 'wb', target: 'dock-sec-basic', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'basic' }] },
        { id: 'exposure', target: 'dock-sec-basic', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'basic' }] },
        { id: 'tone', target: 'dock-sec-basic', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'basic' }] },
        { id: 'color', target: 'dock-sec-basic', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'basic' }] },
        { id: 'more', target: 'dock-sec-curve', prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'curve' }] },
      ],
    },
    {
      // 依据：RightDevelopDock.tsx、crop.*
      id: 'develop-crop',
      icon: Crop,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'frame', target: 'stage', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'aspect', target: 'dock-crop-aspect', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'rotate', target: 'dock-crop-rotate', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'straighten', target: 'dock-crop-straighten', prepare: [{ type: 'tool', tool: 'crop' }] },
        { id: 'xsplit', target: 'dock-crop-xsplit', prepare: [{ type: 'tool', tool: 'crop' }] },
      ],
    },
    {
      // 依据：MaskingPanel.tsx、src/ai/optionalModels.ts、mask.*
      id: 'develop-mask',
      icon: Blend,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'create', target: 'mask-create', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'draw', target: 'stage', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'list', target: 'mask-list', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'combine', target: 'mask-combine', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'adjust', target: 'mask-adjust', prepare: [{ type: 'tool', tool: 'mask' }] },
        { id: 'overlay', target: 'mask-overlay', prepare: [{ type: 'tool', tool: 'mask' }] },
      ],
    },
    {
      // 依据：LayersPanel.tsx、layers.*
      id: 'develop-layers',
      icon: Layers,
      requires: ['photo'],
      steps: [
        { id: 'tool', target: 'dock-tools', prepare: [{ type: 'tool', tool: 'layers' }] },
        { id: 'add', target: 'layers-add', prepare: [{ type: 'tool', tool: 'layers' }] },
        { id: 'move', target: 'stage', prepare: [{ type: 'tool', tool: 'layers' }] },
        { id: 'frames', target: 'layers-frames', prepare: [{ type: 'tool', tool: 'layers' }] },
        { id: 'list', target: 'layers-list', prepare: [{ type: 'tool', tool: 'layers' }] },
      ],
    },
    {
      // 依据：LeftSidebar.tsx、src/workspace/workspace.ts、settings.historyLimit*
      id: 'develop-snapshots',
      icon: History,
      requires: ['photo'],
      steps: [
        { id: 'snapshots', target: 'left-snapshots', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'snapshots' }] },
        { id: 'history', target: 'left-history', prepare: [{ type: 'module', mode: 'develop' }, { type: 'section', side: 'left', key: 'history' }] },
      ],
    },
    {
      // 依据：RightDevelopDock.tsx、LightSourceHandle.tsx、panel.light / light.* / fx.bokeh* / detail.quality*
      id: 'develop-light',
      icon: Sparkles,
      requires: ['photo'],
      steps: [
        {
          id: 'section',
          target: 'dock-sec-light',
          prepare: [{ type: 'tool', tool: 'develop' }, { type: 'section', side: 'right', key: 'light' }],
        },
      ],
    },
    {
      // 依据：App.tsx handleCopySettings / handlePasteSettings、Filmstrip.tsx
      id: 'develop-copy-paste',
      icon: Copy,
      requires: ['photo'],
      steps: [
        { id: 'copy', target: 'strip-copy-paste', prepare: [{ type: 'module', mode: 'develop' }] },
        { id: 'photos', target: 'strip-photos', prepare: [{ type: 'module', mode: 'develop' }] },
      ],
    },
  ],
};
