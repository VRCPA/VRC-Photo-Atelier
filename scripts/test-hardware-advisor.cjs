const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./test-ts-loader.cjs');

const {
  adviseSceneModel,
  isDiscreteGpu,
  pickPrimaryGpuLabel,
} = require('../src/ai/hardwareAdvisor.ts');

const baseHw = (overrides = {}) => ({
  gpus: [],
  cpuModel: 'AMD Ryzen 7 7800X3D',
  cpuCores: 16,
  totalMemoryMB: 32768,
  platform: 'win32',
  arch: 'x64',
  ...overrides,
});

test('recommends hq for NVIDIA RTX, AMD RX, and Intel Arc discrete GPUs with WebGPU enabled', () => {
  for (const name of [
    'NVIDIA GeForce RTX 4080 SUPER',
    'AMD Radeon RX 7900 XTX',
    'Intel(R) Arc(TM) A770 Graphics',
  ]) {
    const res = adviseSceneModel({
      hardware: baseHw({ gpus: [{ name, active: true }] }),
      webGpuAvailable: true,
      aiGpuEnabled: true,
    });
    assert.equal(res.recommendedSceneTier, 'hq', name);
    assert.equal(res.reason, 'discrete_webgpu', name);
    assert.equal(res.isDiscreteGpu, true, name);
    assert.equal(res.gpuLabel, name);
  }
  for (const igpu of ['Intel(R) Arc(TM) Graphics', 'Intel(R) Arc(TM) 140V GPU']) {
    assert.equal(isDiscreteGpu({ name: igpu, vendorId: 0x8086, active: true }), false, igpu);
  }
});

test('recommends hq for Apple Silicon with WebGPU enabled', () => {
  const res = adviseSceneModel({
    hardware: baseHw({
      gpus: [{ name: 'Apple M3 Pro', active: true }],
      platform: 'darwin',
      arch: 'arm64',
      totalMemoryMB: 18432,
    }),
    webGpuAvailable: true,
    aiGpuEnabled: true,
  });
  assert.equal(res.recommendedSceneTier, 'hq');
  assert.equal(res.reason, 'apple_silicon_webgpu');
  assert.equal(res.gpuLabel, 'Apple M3 Pro');
});

test('dual-GPU laptop prefers discrete GPU over integrated graphics', () => {
  const hw = baseHw({
    gpus: [
      { name: 'Intel(R) UHD Graphics', vendorId: 0x8086, active: true },
      { name: 'NVIDIA GeForce RTX 4060 Laptop GPU', vendorId: 0x10de, active: false },
    ],
  });
  const primary = pickPrimaryGpuLabel(hw);
  assert.equal(primary.isDiscrete, true);
  assert.equal(primary.label, 'NVIDIA GeForce RTX 4060 Laptop GPU');

  const advice = adviseSceneModel({ hardware: hw, webGpuAvailable: true, aiGpuEnabled: true });
  assert.equal(advice.recommendedSceneTier, 'hq');
  assert.equal(advice.reason, 'discrete_webgpu');
});

test('recommends lite for integrated-only GPUs and excludes software renderers', () => {
  for (const gpus of [
    [{ name: 'Intel(R) UHD Graphics 770', vendorId: 0x8086, active: true }],
    [{ name: 'Intel(R) Iris(R) Xe Graphics', vendorId: 0x8086, active: true }],
    [{ name: 'AMD Radeon(TM) Graphics', vendorId: 0x1002, active: true }],
    [{ name: 'Microsoft Basic Render Driver', active: true }],
    [{ name: 'Google SwiftShader', active: true }],
  ]) {
    const advice = adviseSceneModel({
      hardware: baseHw({ gpus }),
      webGpuAvailable: true,
      aiGpuEnabled: true,
    });
    assert.equal(advice.recommendedSceneTier, 'lite');
    assert.equal(advice.reason, 'integrated_only');
    assert.equal(advice.isDiscreteGpu, false);
  }
  assert.equal(isDiscreteGpu({ name: 'Microsoft Basic Render Driver' }), false);
  assert.equal(isDiscreteGpu({ name: '', vendorId: 0x10de }), true);
});

test('respects priority order: no_webgpu > gpu_disabled > unknown > low_memory', () => {
  const rtx = baseHw({ gpus: [{ name: 'NVIDIA GeForce RTX 4070', active: true }] });

  const noWebGpu = adviseSceneModel({ hardware: rtx, webGpuAvailable: false, aiGpuEnabled: false });
  assert.equal(noWebGpu.recommendedSceneTier, 'lite');
  assert.equal(noWebGpu.reason, 'no_webgpu');

  const gpuDisabled = adviseSceneModel({ hardware: rtx, webGpuAvailable: true, aiGpuEnabled: false });
  assert.equal(gpuDisabled.recommendedSceneTier, 'lite');
  assert.equal(gpuDisabled.reason, 'gpu_disabled');

  const unknown = adviseSceneModel({ hardware: null, webGpuAvailable: true, aiGpuEnabled: true });
  assert.equal(unknown.recommendedSceneTier, 'lite');
  assert.equal(unknown.reason, 'unknown');
  assert.equal(unknown.gpuLabel, null);

  const lowMem = adviseSceneModel({
    hardware: baseHw({ gpus: [{ name: 'NVIDIA GeForce RTX 3060' }], totalMemoryMB: 4096 }),
    webGpuAvailable: true,
    aiGpuEnabled: true,
  });
  assert.equal(lowMem.recommendedSceneTier, 'lite');
  assert.equal(lowMem.reason, 'low_memory');
});
