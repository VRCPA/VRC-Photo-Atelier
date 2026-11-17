import catalog from '../../electron/mcp-tool-catalog.json';

/** Shared with Electron; new tools are enabled unless explicitly disabled. */
export const MCP_TOOL_CATEGORIES = catalog;
export const MCP_TOOL_NAMES = catalog.flatMap(category => category.tools);
const knownTools = new Set(MCP_TOOL_NAMES);

export function sanitizeDisabledMcpTools(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((name): name is string => typeof name === 'string' && knownTools.has(name)))]
    : [];
}
