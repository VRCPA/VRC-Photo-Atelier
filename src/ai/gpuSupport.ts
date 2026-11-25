/**
 * GPU 加速可用性检测：浏览器支持 WebGPU，且能拿到显卡适配器。
 * 显卡被列入黑名单或驱动过旧时 requestAdapter() 返回 null。结果在本次运行内缓存。
 */
import { useEffect, useState } from 'react';

type GpuLike = { requestAdapter(): Promise<unknown | null> };

let probe: Promise<boolean> | null = null;

export function webGpuAvailable(): Promise<boolean> {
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
