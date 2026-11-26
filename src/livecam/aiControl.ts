/**
 * AI 操控提示：MCP 的相机推流工具每次执行时登记一次，画面顶部显示横幅（8 秒内没有新操作后消失）。
 */
import { useEffect, useState, useSyncExternalStore } from 'react';

const ACTIVE_MS = 8000;
let last: { label: string; at: number } | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export function markAiActivity(label: string): void {
  last = { label, at: Date.now() };
  emit();
}

export function clearAiActivity(): void {
  last = null;
  emit();
}

/** 最近一次 AI 操作；超过 8 秒返回 null */
export function useAiActivity(): { label: string; at: number } | null {
  const value = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => last, () => last);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!value) return;
    const remaining = value.at + ACTIVE_MS - Date.now();
    if (remaining <= 0) return;
    const id = window.setTimeout(() => tick((n) => n + 1), remaining + 20);
    return () => window.clearTimeout(id);
  }, [value]);
  return value && Date.now() - value.at < ACTIVE_MS ? value : null;
}
