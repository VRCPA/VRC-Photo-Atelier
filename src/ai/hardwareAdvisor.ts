/**
 * 本地硬件环境与场景分割模型档位推荐判定模块。
 * 纯 TypeScript、零 React / DOM / Electron 依赖，便于直接单元测试。
 */
import type { HardwareGpuInfo, HardwareInfo } from '../platform/bridge';

export type SceneRecommendationReason =
  | 'discrete_webgpu'
  | 'apple_silicon_webgpu'
  | 'gpu_disabled'
  | 'no_webgpu'
  | 'integrated_only'
  | 'low_memory'
  | 'unknown';

export interface HardwareAdvice {
  webGpuAvailable: boolean;
  recommendedSceneTier: 'lite' | 'hq';
  reason: SceneRecommendationReason;
  gpuLabel: string | null;
  isDiscreteGpu: boolean;
  totalMemoryMB: number;
  cpuCores: number;
}

/** 高清场景模型建议的最低系统内存门槛（MB） */
const MIN_HQ_MEMORY_MB = 8192;

const PCI_VENDOR_NVIDIA = 0x10de;
const PCI_VENDOR_AMD = 0x1002;
const PCI_VENDOR_INTEL = 0x8086;

/** 软件渲染器与虚拟显示适配器关键词（不可视为独显） */
const SOFTWARE_RENDERERS = [
  'microsoft basic render',
  'swiftshader',
  'llvmpipe',
  'software rasterizer',
  'vmware',
  'virtualbox',
  'parsec virtual',
  'meta virtual',
];

/** 常见核显关键词 */
const INTEGRATED_GPU_HINTS = [
  'intel(r) uhd',
  'intel uhd',
  'intel(r) iris',
  'intel iris',
  'intel(r) hd graphics',
  'intel hd graphics',
  'intel(r) graphics',
  'intel(r) arc(tm) graphics',
  'intel arc graphics',
  'intel(r) arc(tm) 130v',
  'intel(r) arc(tm) 140v',
  'intel arc 130v',
  'intel arc 140v',
  'intel(r) arc(tm) 130t',
  'intel(r) arc(tm) 140t',
  'radeon(tm) graphics',
  'amd radeon graphics',
  'radeon vega 3',
  'radeon vega 6',
  'radeon vega 7',
  'radeon vega 8',
  'radeon vega 10',
  'radeon vega 11',
  'radeon 610m',
  'radeon 660m',
  'radeon 680m',
  'radeon 740m',
  'radeon 760m',
  'radeon 780m',
  'radeon 880m',
  'radeon 890m',
];

/** 常见独显关键词 */
const DISCRETE_GPU_HINTS = [
  'nvidia',
  'geforce',
  'rtx',
  'gtx',
  'quadro',
  'tesla',
  'titan',
  'radeon rx',
  'radeon pro',
  'radeon vii',
  'radeon r9',
  'radeon r7',
  'firepro',
  'intel(r) arc',
  'intel arc',
];

function isSoftwareRenderer(nameLower: string): boolean {
  return SOFTWARE_RENDERERS.some((k) => nameLower.includes(k));
}

function isIntegratedHint(nameLower: string): boolean {
  return INTEGRATED_GPU_HINTS.some((k) => nameLower.includes(k));
}

function isDiscreteHint(nameLower: string): boolean {
  return DISCRETE_GPU_HINTS.some((k) => nameLower.includes(k));
}

/** 判定单个 GPU 条目是否为有效独立显卡 */
export function isDiscreteGpu(gpu: HardwareGpuInfo, _platform?: string): boolean {
  const nameLower = (gpu.name || '').trim().toLowerCase();
  if (nameLower && isSoftwareRenderer(nameLower)) return false;
  if (nameLower && isIntegratedHint(nameLower)) return false;
  if (nameLower && isDiscreteHint(nameLower)) return true;

  // 名称缺失或不明确时，利用 PCI vendorId 辅助判断
  if (gpu.vendorId === PCI_VENDOR_NVIDIA) return true;
  if (gpu.vendorId === PCI_VENDOR_INTEL) return false;
  if (gpu.vendorId === PCI_VENDOR_AMD) {
    // 仅有 AMD vendorId 而无名称时，无法区分 APU 核显与独显，保守视为非独显
    return false;
  }
  return false;
}

function fallbackVendorLabel(gpu: HardwareGpuInfo): string | null {
  if (gpu.vendorId === PCI_VENDOR_NVIDIA) return 'NVIDIA GPU';
  if (gpu.vendorId === PCI_VENDOR_AMD) return 'AMD GPU';
  if (gpu.vendorId === PCI_VENDOR_INTEL) return 'Intel GPU';
  return null;
}

function gpuDisplayLabel(gpu: HardwareGpuInfo): string | null {
  const trimmed = (gpu.name || '').trim();
  return trimmed || fallbackVendorLabel(gpu);
}

/** 从硬件信息中挑选最具代表性的主显卡标签与独显/Apple Silicon 标记 */
export function pickPrimaryGpuLabel(hw: HardwareInfo | null): {
  label: string | null;
  isDiscrete: boolean;
  isAppleSilicon: boolean;
} {
  if (!hw) return { label: null, isDiscrete: false, isAppleSilicon: false };
  const isAppleSilicon = hw.platform === 'darwin' && hw.arch === 'arm64';
  const validGpus = (hw.gpus ?? []).filter((g) => {
    const nameLower = (g.name || '').trim().toLowerCase();
    return !nameLower || !isSoftwareRenderer(nameLower);
  });

  // 双显卡笔记本优先挑出独立显卡
  const discrete = validGpus.find((g) => isDiscreteGpu(g, hw.platform));
  if (discrete) {
    return { label: gpuDisplayLabel(discrete), isDiscrete: true, isAppleSilicon };
  }

  // 其次挑 active 的非软件渲染器
  const active = validGpus.find((g) => g.active) ?? validGpus[0];
  if (active) {
    return { label: gpuDisplayLabel(active), isDiscrete: false, isAppleSilicon };
  }

  if (isAppleSilicon) {
    return { label: 'Apple Silicon', isDiscrete: false, isAppleSilicon: true };
  }
  return { label: null, isDiscrete: false, isAppleSilicon: false };
}

/**
 * 综合硬件信息、WebGPU 可用性与用户 GPU 加速开关，给出场景分割档位推荐。
 * 优先级（从高到低）：
 *  1. !webGpuAvailable -> lite (no_webgpu)
 *  2. !aiGpuEnabled -> lite (gpu_disabled)
 *  3. !hardware -> lite (unknown)
 *  4. totalMemoryMB < 8192 -> lite (low_memory)
 *  5. Apple Silicon -> hq (apple_silicon_webgpu)
 *  6. 独立显卡 -> hq (discrete_webgpu)
 *  7. 其余仅核显 -> lite (integrated_only)
 */
export function adviseSceneModel(input: {
  hardware: HardwareInfo | null;
  webGpuAvailable: boolean;
  aiGpuEnabled: boolean;
}): HardwareAdvice {
  const { hardware, webGpuAvailable, aiGpuEnabled } = input;
  const primary = pickPrimaryGpuLabel(hardware);
  const totalMemoryMB = hardware?.totalMemoryMB ?? 0;
  const cpuCores = hardware?.cpuCores ?? 0;

  const base = {
    webGpuAvailable,
    gpuLabel: primary.label,
    isDiscreteGpu: primary.isDiscrete,
    totalMemoryMB,
    cpuCores,
  };

  if (!webGpuAvailable) {
    return { ...base, recommendedSceneTier: 'lite', reason: 'no_webgpu' };
  }
  if (!aiGpuEnabled) {
    return { ...base, recommendedSceneTier: 'lite', reason: 'gpu_disabled' };
  }
  if (!hardware) {
    return { ...base, recommendedSceneTier: 'lite', reason: 'unknown' };
  }
  if (totalMemoryMB > 0 && totalMemoryMB < MIN_HQ_MEMORY_MB) {
    return { ...base, recommendedSceneTier: 'lite', reason: 'low_memory' };
  }
  if (primary.isAppleSilicon) {
    return { ...base, recommendedSceneTier: 'hq', reason: 'apple_silicon_webgpu' };
  }
  if (primary.isDiscrete) {
    return { ...base, recommendedSceneTier: 'hq', reason: 'discrete_webgpu' };
  }
  return { ...base, recommendedSceneTier: 'lite', reason: 'integrated_only' };
}
