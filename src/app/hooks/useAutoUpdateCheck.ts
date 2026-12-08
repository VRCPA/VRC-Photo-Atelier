import { useEffect } from 'react';
import type { toast } from '@heroui/react';
import { runUpdateCheck, shouldAutoCheckUpdate, useUpdateCheckState } from '../../about/aboutMeta';
import { t } from '../../i18n';
import { vrcpa } from '../../platform/bridge';
import { getSettings } from '../../settings/settings';

const STARTUP_CHECK_DELAY_MS = 3000;
let startupCheckDone = false;

interface AutoUpdateCheckOptions {
  enabled: boolean;
  showToast: (message: string, options?: Parameters<typeof toast>[1]) => void;
}

export interface AutoUpdateStatus {
  hasUpdate: boolean;
  latestVersion: string | null;
}

/**
 * 启动后延迟静默检查一次 GitHub Releases；仅在发现新版本时弹 Toast，
 * 并将结果同步到共享更新状态（供顶栏红点与「设置 → 关于」复用）。
 */
export function useAutoUpdateCheck({ enabled, showToast }: AutoUpdateCheckOptions): AutoUpdateStatus {
  const { result } = useUpdateCheckState();

  useEffect(() => {
    if (startupCheckDone) return;
    if (!shouldAutoCheckUpdate({ isDesktop: !!vrcpa, enabled })) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || startupCheckDone) return;
      if (!shouldAutoCheckUpdate({ isDesktop: !!vrcpa, enabled: getSettings().autoCheckUpdate })) return;
      startupCheckDone = true;

      void runUpdateCheck({ silent: true }).then((res) => {
        if (cancelled || res.status !== 'update-available') return;
        showToast(t('about.updateAvailable', { version: res.latestVersion }), {
          timeout: 10000,
          actionProps: {
            children: t('about.viewRelease'),
            onPress: () => {
              window.open(res.releaseUrl, '_blank', 'noopener');
            },
          },
        });
      });
    }, STARTUP_CHECK_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, showToast]);

  const hasUpdate = result?.status === 'update-available';
  return {
    hasUpdate,
    latestVersion: hasUpdate ? result.latestVersion : null,
  };
}
