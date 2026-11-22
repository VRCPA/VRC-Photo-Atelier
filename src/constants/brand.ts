/** 软件品牌与对外标识的唯一入口；数据来自 electron/brand.json（主进程共用）。 */
import brand from '../../electron/brand.json';

export const APP_NAME = brand.name;               // 'VRC Photo Atelier'
export const APP_SHORT_NAME = brand.shortName;    // 'VRCPA'
export const APP_SLUG = brand.slug;               // 'vrc-photo-atelier'
export const SIDECAR_EXT = brand.sidecarExt;      // '.vrcpa'
export const COMIC_EXT = brand.comicExt;          // '.vrcpacomic'
export const COMIC_FORMAT = brand.comicFormat;    // 'vrc-photo-atelier/comic'
export const MEDIA_SCHEME = brand.scheme;         // 'vrcpa'
export const MCP_SERVER_ID = brand.mcpServerId;   // 'vrc-photo-atelier'
