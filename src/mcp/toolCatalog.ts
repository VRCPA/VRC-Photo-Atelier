import catalog from '../../electron/mcp-tool-catalog.json';

/** Shared with Electron; new tools are enabled unless explicitly disabled. */
export const MCP_TOOL_CATEGORIES = catalog;
export const MCP_TOOL_NAMES = catalog.flatMap(category => category.tools);
/** 相机推流里默认关闭的工具（可能把其他玩家发给 AI / 改动渲染负担），与 electron/mcp-livecam-tools.cjs 一致 */
export const LIVECAM_DEFAULT_OFF = ['livecam_get_preview', 'livecam_set_advanced'];
const knownTools = new Set(MCP_TOOL_NAMES);

export function sanitizeDisabledMcpTools(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((name): name is string => typeof name === 'string' && knownTools.has(name)))]
    : [];
}
