import { Bot, Cpu, HardDrive, Keyboard, Settings, Video, Wrench } from 'lucide-react';
import type { GuideCategoryDef } from '../types';

export const guideSettings: GuideCategoryDef = {
  id: 'settings',
  icon: Settings,
  topics: [
    {
      // 依据：SettingsModal.tsx general 页
      id: 'settings-general',
      icon: Wrench,
      settingsTab: 'general',
      steps: [],
    },
    {
      // 依据：ExtraFeaturesPanel.tsx、extra.*、electron/optional-models.json
      id: 'settings-extra',
      icon: Cpu,
      requires: ['desktop'],
      settingsTab: 'extra',
      steps: [],
    },
    {
      id: 'settings-livecam',
      icon: Video,
      requires: ['desktop'],
      settingsTab: 'extra',
      steps: [],
    },
    {
      // 依据：McpSettingsPanel.tsx、McpToolSettings.tsx、mcp.*
      id: 'settings-mcp',
      icon: Bot,
      requires: ['desktop'],
      settingsTab: 'mcp',
      steps: [],
    },
    {
      // 依据：StorageSettingsPanel.tsx、storage.*
      id: 'settings-storage',
      icon: HardDrive,
      requires: ['desktop'],
      settingsTab: 'storage',
      steps: [],
    },
    {
      // 依据：SettingsModal.tsx shortcuts 页、keys.*
      id: 'settings-shortcuts',
      icon: Keyboard,
      settingsTab: 'shortcuts',
      steps: [],
    },
  ],
};
