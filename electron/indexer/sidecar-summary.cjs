/** Keep these defaults/validation in sync with workspace.ts restoreSidecar. */
function summarizeSidecar(text) {
  let sc;
  try { sc = JSON.parse(text); } catch { return null; }
  if (!sc || typeof sc !== 'object' || Array.isArray(sc)) return null;
  return {
    rating: typeof sc.rating === 'number' ? sc.rating : 0,
    flag: sc.flag ?? 'none', colorLabel: sc.colorLabel ?? 'none',
    tags: Array.isArray(sc.tags) ? sc.tags.filter(x => typeof x === 'string') : [],
    tagDefs: Array.isArray(sc.tagDefs) ? sc.tagDefs.filter(t => t && typeof t.id === 'string' && typeof t.name === 'string') : [],
    hasEdits: (Array.isArray(sc.history) && sc.history.filter(h => h && typeof h === 'object' && h.params).length > 1) ||
      (Array.isArray(sc.snapshots) && sc.snapshots.length > 0),
    ...(typeof sc.width === 'number' ? { width: sc.width } : {}),
    ...(typeof sc.height === 'number' ? { height: sc.height } : {}),
  };
}
module.exports = { summarizeSidecar };
