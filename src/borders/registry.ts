/**
 * 纪念边框样式注册表。未实现的样式不进入列表（界面里不显示）。
 */
import type { DictKey } from '../i18n/en';
import type { BorderCategory, BorderStyleDef, BorderStyleId } from './types';

/** 全部样式 id，顺序 = 界面顺序（todo-70 §2） */
const BORDER_STYLE_IDS: readonly BorderStyleId[] = [
  'minimal', 'cameraBar', 'vrcPrint', 'classic', 'glass', 'vrcCard',
  'cute', 'passport', 'post', 'square', 'moments',
];

export const BORDER_CATEGORIES: readonly { id: BorderCategory; labelKey: DictKey }[] = [
  { id: 'print', labelKey: 'border.category.print' },
  { id: 'modern', labelKey: 'border.category.modern' },
  { id: 'memory', labelKey: 'border.category.memory' },
  { id: 'social', labelKey: 'border.category.social' },
];

// ==== 样式注册 begin（77~80 在此追加，保持 §2 顺序）====
import { minimalStyle } from './styles/minimal';
import { cameraBarStyle } from './styles/cameraBar';
import { vrcPrintStyle } from './styles/vrcPrint';
import { classicStyle } from './styles/classic';
import { glassStyle } from './styles/glass';
import { vrcCardStyle } from './styles/vrcCard';
import { cuteStyle } from './styles/cute';
import { passportStyle } from './styles/passport';
import { postStyle } from './styles/post';
import { squareStyle } from './styles/square';
import { momentsStyle } from './styles/moments';
const STYLES: BorderStyleDef[] = [
  minimalStyle,
  cameraBarStyle,
  vrcPrintStyle,
  classicStyle,
  glassStyle,
  vrcCardStyle,
  cuteStyle,
  passportStyle,
  postStyle,
  squareStyle,
  momentsStyle,
];
// ==== 样式注册 end ====

const CATEGORY_ORDER = BORDER_CATEGORIES.map(c => c.id);
const SORTED: readonly BorderStyleDef[] = [...STYLES].sort((a, b) =>
  CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category)
  || BORDER_STYLE_IDS.indexOf(a.id) - BORDER_STYLE_IDS.indexOf(b.id));
const BY_ID = new Map(SORTED.map(s => [s.id, s]));

export function listBorderStyles(): readonly BorderStyleDef[] {
  return SORTED;
}

export function isBorderStyleId(v: unknown): v is BorderStyleId {
  return typeof v === 'string' && (BORDER_STYLE_IDS as readonly string[]).includes(v);
}

export function isRegisteredBorderStyle(v: unknown): v is BorderStyleId {
  return typeof v === 'string' && BY_ID.has(v as BorderStyleId);
}

/** 未知或未注册 id → minimal */
export function getBorderStyle(id: string | undefined): BorderStyleDef {
  return (id && BY_ID.get(id as BorderStyleId)) || BY_ID.get('minimal')!;
}

/** 新草稿的默认样式：相机底栏已注册则用它，否则 minimal */
export function defaultBorderStyleId(): BorderStyleId {
  return BY_ID.has('cameraBar') ? 'cameraBar' : 'minimal';
}
