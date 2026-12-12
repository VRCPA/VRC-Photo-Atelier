import type { LucideIcon } from 'lucide-react';
import type { DictKey } from '../i18n';
import type { Locale } from '../settings/settings';
import type { GuideAnchorId } from './anchors';

export type GuideCategoryId = 'purpose' | 'start' | 'library' | 'develop' | 'export' | 'more' | 'settings';
export type GuideRequirement = 'photo' | 'desktop' | 'vrcPhoto';
export type GuidePlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right';
export type SettingsTabKey = 'general' | 'saving' | 'storage' | 'export' | 'extra' | 'mcp' | 'shortcuts' | 'about';

/** 引导只允许这几种“界面切换”动作，绝不修改照片数据 */
export type GuideAction =
  | { type: 'module'; mode: 'library' | 'develop' | 'more' }       // develop：没有当前照片时自动选第一张
  | { type: 'tool'; tool: 'develop' | 'crop' | 'mask' | 'layers' }  // 隐含切到 develop
  | { type: 'section'; side: 'left' | 'right'; key: string }        // 展开指定面板（只展开，不折叠）
  | { type: 'showLutPresets' }                                     // 展开左侧预设并选中 LUT 分类
  | { type: 'more'; feature: 'comic' | 'card' | 'border' }          // 隐含切到 more
  | { type: 'enterLiveCam' }
  | { type: 'closeOverlays' };                                       // 关闭右键菜单 / 导出 / 设置等对话框

export type GuideStepAdvanceCondition = 'enterDevelop';
export interface GuideStepSecondaryAction {
  type: 'openSettings';
  tab: SettingsTabKey;
  labelKey: DictKey;
}
export interface GuideStepPrimaryFinishAction {
  type: 'openManual';
  labelKey: DictKey;
}

export interface GuideStep {
  livecamTab?: 'camera' | 'shots' | 'grade';
  links?: { label: string; href: string }[];
  id: string;                     // 条目内唯一，kebab-case
  target: GuideAnchorId | null;   // null = 不高亮，卡片居中显示
  fallback?: { target: GuideAnchorId; hintKey: DictKey }; // 主目标缺失时高亮替代入口并显示提示
  prepare?: GuideAction[];
  placement?: GuidePlacement;     // 默认 'auto'
  padding?: number;               // 聚光灯外扩，默认 6（px）
  advanceWhen?: GuideStepAdvanceCondition;
  secondaryAction?: GuideStepSecondaryAction;
  primaryFinishAction?: GuideStepPrimaryFinishAction;
}

export interface GuideStepText { title: string; body: string }

export interface GuideTopicText {
  title: string;      // 目录与面包屑里的功能名
  summary: string;    // 功能简介：这是什么、能做什么
  howTo: string[];    // 使用方法：2–5 条
  tips?: string[];    // 小提示：0–3 条
  steps: Record<string, GuideStepText>;   // key = GuideStep.id，必须一一对应
}

export interface GuideTopicDef {
  id: string;                         // 全局唯一，kebab-case，以分类名开头，如 'library-browse'
  icon: LucideIcon;
  requires?: GuideRequirement[];
  settingsTab?: SettingsTabKey;
  steps: GuideStep[];                 // 0–8 步
}

export interface GuideCategoryDef {
  id: GuideCategoryId;
  icon: LucideIcon;
  topics: GuideTopicDef[];
}

export interface GuideTopic extends GuideTopicDef {
  text: Record<Locale, GuideTopicText>;
}

export interface GuideCategory {
  id: GuideCategoryId;
  icon: LucideIcon;
  title: Record<Locale, string>;
  topics: GuideTopic[];
}
