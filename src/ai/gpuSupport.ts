/**
 * GPU 加速可用性检测与硬件推荐摘要：
 *  - WebGPU：浏览器支持 WebGPU，且能拿到显卡适配器（结果在本次运行内缓存）。
 *  - 硬件信息：桌面端经主进程只读 IPC 获取一次并缓存；网页版返回 null。
 */
import { useEffect, useMemo, useState } from 'react';
import { vrcpa, type HardwareInfo } from '../platform/bridge';
import { adviseSceneModel, type HardwareAdvice } from './hardwareAdvisor';

type GpuLike = { requestAdapter(): Promise<unknown | null> };

let probe: Promise<boolean> | null = null;
let hwProbe: Promise<HardwareInfo | null> | null = null;

export function webGpuAvailable(): Promise<boolean> {
  if (vrcpa?.aiOrt) return Promise.resolve(true);
  probe ??= (async () => {
    try {
      const gpu = (navigator as Navigator & { gpu?: GpuLike }).gpu;
      return !!gpu && !!(await gpu.requestAdapter());
    } catch {
      return false;
    }
  })();
  return probe;
}

export function getHardwareInfo(): Promise<HardwareInfo | null> {
  if (!vrcpa?.hardwareInfo) return Promise.resolve(null);
  hwProbe ??= vrcpa.hardwareInfo().catch(() => null);
  return hwProbe;
}

/** null = 检测中 */
export function useWebGpuAvailable(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void webGpuAvailable().then((v) => {
      if (alive) setOk(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  return ok;
}

/** null = 检测中；就绪后随 aiGpuEnabled 即时重新计算推荐，不重复发起 IPC */
export function useHardwareAdvice(aiGpuEnabled: boolean): HardwareAdvice | null {
  const webGpuOk = useWebGpuAvailable();
  const [hwState, setHwState] = useState<{ ready: boolean; info: HardwareInfo | null }>({
    ready: false,
    info: null,
  });

  useEffect(() => {
    let alive = true;
    void getHardwareInfo().then((info) => {
      if (alive) setHwState({ ready: true, info });
    });
    return () => {
      alive = false;
    };
  }, []);

  return useMemo(() => {
    if (webGpuOk === null || !hwState.ready) return null;
    return adviseSceneModel({
      hardware: hwState.info,
      webGpuAvailable: webGpuOk,
      aiGpuEnabled,
    });
  }, [webGpuOk, hwState, aiGpuEnabled]);
}
