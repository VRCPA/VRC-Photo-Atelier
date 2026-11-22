#!/usr/bin/env node
/**
 * todo-23 测试：.cube 解析 / 写出、LUT 编解码、Unity 条带编码
 *
 * 运行：node scripts/test-lut-codec.cjs
 */
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
require('./test-ts-loader.cjs');

const { parseCube, serializeCube } = require('../src/lut/cube.ts');
const {
  toLutData,
  resampleLut,
  sampleLut,
  identityLut,
  encodeLutPayload,
  decodeLutPayload,
  lutId,
} = require('../src/lut/codec.ts');
const { toUnityStrip } = require('../src/lut/unityStrip.ts');

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`FAIL  ${name}`);
    console.log(
      String(error && error.stack ? error.stack : error)
        .split('\n')
        .map((l) => `      ${l}`)
        .join('\n'),
    );
  }
}

function makeIdentityCubeText(size, opts = {}) {
  const lines = [];
  if (opts.title !== undefined) {
    lines.push(opts.quotedTitle === false ? `TITLE ${opts.title}` : `TITLE "${opts.title}"`);
  }
  lines.push(`${opts.lowerCase ? 'lut_3d_size' : 'LUT_3D_SIZE'} ${size}`);
  if (opts.domainMin) lines.push(`DOMAIN_MIN ${opts.domainMin.join(' ')}`);
  if (opts.domainMax) lines.push(`DOMAIN_MAX ${opts.domainMax.join(' ')}`);
  const max = opts.domainMax || [1, 1, 1];
  const min = opts.domainMin || [0, 0, 0];
  const inv = 1 / (size - 1);
  for (let b = 0; b < size; b++) {
    const bv = min[2] + (max[2] - min[2]) * (b * inv);
    for (let g = 0; g < size; g++) {
      const gv = min[1] + (max[1] - min[1]) * (g * inv);
      for (let r = 0; r < size; r++) {
        const rv = min[0] + (max[0] - min[0]) * (r * inv);
        lines.push(`${rv.toFixed(6)} ${gv.toFixed(6)} ${bv.toFixed(6)}`);
      }
    }
  }
  return lines.join(opts.eol || '\n') + (opts.eol || '\n');
}

(async () => {
  await test('1. 标准 33³ identity：解析成功，sampleLut 随机 20 点与输入误差 < 1e-6', () => {
    const txt = makeIdentityCubeText(33, { title: 'Identity 33' });
    const parsed = parseCube(txt);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.lut.kind, '3d');
    assert.equal(parsed.lut.size, 33);
    assert.equal(parsed.lut.title, 'Identity 33');

    const lut = toLutData(parsed.lut);
    assert.equal(lut.size, 33);
    assert.equal(lut.data.length, 33 * 33 * 33 * 3);

    // 固定伪随机序列测试 20 个点
    let seed = 1234567;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 20; i++) {
      const r = rand();
      const g = rand();
      const b = rand();
      const [sr, sg, sb] = sampleLut(lut, r, g, b);
      assert.ok(Math.abs(sr - r) < 1e-6, `R 误差过大: ${sr} vs ${r}`);
      assert.ok(Math.abs(sg - g) < 1e-6, `G 误差过大: ${sg} vs ${g}`);
      assert.ok(Math.abs(sb - b) < 1e-6, `B 误差过大: ${sb} vs ${b}`);
    }
  });

  await test('2. TITLE 有引号 / 无引号 / 无 TITLE', () => {
    const tQuoted = parseCube(makeIdentityCubeText(2, { title: 'Warm Film', quotedTitle: true }));
    assert.equal(tQuoted.ok, true);
    assert.equal(tQuoted.lut.title, 'Warm Film');

    const tUnquoted = parseCube(
      makeIdentityCubeText(2, { title: 'Unquoted Look Name', quotedTitle: false }),
    );
    assert.equal(tUnquoted.ok, true);
    assert.equal(tUnquoted.lut.title, 'Unquoted Look Name');

    const tNone = parseCube(makeIdentityCubeText(2));
    assert.equal(tNone.ok, true);
    assert.equal(tNone.lut.title, '');
  });

  await test('3. BOM、\\r\\n、行尾注释、Tab 分隔、科学计数法、小写关键字', () => {
    const raw =
      '\uFEFF# Header comment\r\n' +
      'title\tUnquoted With Comment # trailing comment\r\n' +
      'lut_3d_size\t2\t# size comment\r\n' +
      'domain_min\t0.0\t0.0\t0.0\r\n' +
      'domain_max\t+1.0\t1.0\t1e0\r\n' +
      '0.0\t0.0\t0.0 # first row\r\n' +
      '1.0e0\t0.0\t0.0\r\n' +
      '.5\t+0.5\t0.0\r\n' +
      '1.0\t1.0\t0.0\r\n' +
      '0.0\t0.0\t1.0\r\n' +
      '1.0\t0.0\t1.0\r\n' +
      '0.0\t1.0\t1.0\r\n' +
      '1.2e-3\t.75\t1.0 # last row\r\n';
    const res = parseCube(raw);
    assert.equal(res.ok, true);
    assert.equal(res.lut.title, 'Unquoted With Comment');
    assert.equal(res.lut.size, 2);
    assert.ok(Math.abs(res.lut.data[2 * 3] - 0.5) < 1e-7);
    assert.ok(Math.abs(res.lut.data[7 * 3] - 0.0012) < 1e-7);
    assert.ok(Math.abs(res.lut.data[7 * 3 + 1] - 0.75) < 1e-7);
  });

  await test('4. 每一种 CubeErrorCode 覆盖，badNumber 校验行号，countMismatch 校验 expected/got', () => {
    // empty
    const rEmpty = parseCube('   \n# comment only\r\n  # another\n');
    assert.deepEqual(rEmpty, { ok: false, error: { code: 'empty' } });

    // noSize
    const rNoSize = parseCube('TITLE "No Size"\n0.0 0.0 0.0\n');
    assert.deepEqual(rNoSize, { ok: false, error: { code: 'noSize' } });

    // badSize
    const rBadSize1 = parseCube('LUT_3D_SIZE 1\n0 0 0\n');
    assert.deepEqual(rBadSize1, { ok: false, error: { code: 'badSize' } });
    const rBadSize2 = parseCube('LUT_3D_SIZE 130\n0 0 0\n');
    assert.deepEqual(rBadSize2, { ok: false, error: { code: 'badSize' } });
    const rBadSize3 = parseCube('LUT_3D_SIZE 33.5\n0 0 0\n');
    assert.deepEqual(rBadSize3, { ok: false, error: { code: 'badSize' } });
    const rBadSize4 = parseCube('LUT_1D_SIZE 70000\n0 0 0\n');
    assert.deepEqual(rBadSize4, { ok: false, error: { code: 'badSize' } });

    // badNumber (check exact line number)
    const rBadNum = parseCube(
      '# line 1\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0.5 abc 0.1\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n',
    );
    assert.deepEqual(rBadNum, { ok: false, error: { code: 'badNumber', line: 5 } });

    const rBadNumCount = parseCube('LUT_3D_SIZE 2\n0 0 0\n0.5 0.5\n');
    assert.deepEqual(rBadNumCount, { ok: false, error: { code: 'badNumber', line: 3 } });

    const rBadNumNaN = parseCube('LUT_3D_SIZE 2\nNaN 0 0\n');
    assert.deepEqual(rBadNumNaN, { ok: false, error: { code: 'badNumber', line: 2 } });

    // countMismatch
    const rCount = parseCube('LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n');
    assert.deepEqual(rCount, {
      ok: false,
      error: { code: 'countMismatch', expected: 8, got: 3 },
    });

    // combinedUnsupported
    const rCombined = parseCube('LUT_1D_SIZE 16\nLUT_3D_SIZE 17\n0 0 0\n');
    assert.deepEqual(rCombined, { ok: false, error: { code: 'combinedUnsupported' } });

    // badDomain
    const rDomain = parseCube(
      'LUT_1D_SIZE 2\nDOMAIN_MIN 0 1 0\nDOMAIN_MAX 1 1 1\n0 0 0\n1 1 1\n',
    );
    assert.deepEqual(rDomain, { ok: false, error: { code: 'badDomain' } });

    // tooLarge (> 64MB string, constructed via repeat without heavy work)
    const hugeStr = 'a'.repeat(64 * 1024 * 1024 + 1);
    const rTooLarge = parseCube(hugeStr);
    assert.deepEqual(rTooLarge, { ok: false, error: { code: 'tooLarge' } });
  });

  await test('5. 未知关键字产生 warning 且不失败', () => {
    const txt =
      'TITLE "Test"\n' +
      'LUT_IN_VIDEO_RANGE\n' +
      'LUT_1D_SIZE 2\n' +
      'CUSTOM_KEYWORD 1 2 3\n' +
      '0.0 0.0 0.0\n' +
      '1.0 1.0 1.0\n';
    const res = parseCube(txt);
    assert.equal(res.ok, true);
    assert.deepEqual(res.warnings, [
      'unknown keyword: LUT_IN_VIDEO_RANGE (line 2)',
      'unknown keyword: CUSTOM_KEYWORD (line 4)',
    ]);
  });

  await test('6. 1D LUT（反相 1-x）→ toLutData → 中心点 (0.25, 0.5, 0.75) 得到约 (0.75, 0.5, 0.25)', () => {
    const n = 256;
    const lines = ['TITLE "Invert 1D"', `LUT_1D_SIZE ${n}`];
    for (let i = 0; i < n; i++) {
      const v = (1 - i / (n - 1)).toFixed(6);
      lines.push(`${v} ${v} ${v}`);
    }
    const parsed = parseCube(lines.join('\n'));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.lut.kind, '1d');

    const lut = toLutData(parsed.lut);
    assert.equal(lut.size, 33);
    const [r, g, b] = sampleLut(lut, 0.25, 0.5, 0.75);
    assert.ok(Math.abs(r - 0.75) < 1e-4, `r=${r}`);
    assert.ok(Math.abs(g - 0.5) < 1e-4, `g=${g}`);
    assert.ok(Math.abs(b - 0.25) < 1e-4, `b=${b}`);
  });

  await test('7. DOMAIN_MAX 2 2 2 的 identity：toLutData 后 0.5 处输出约 0.5', () => {
    const txt = makeIdentityCubeText(17, {
      domainMin: [0, 0, 0],
      domainMax: [2, 2, 2],
    });
    const parsed = parseCube(txt);
    assert.equal(parsed.ok, true);
    const lut = toLutData(parsed.lut);
    const [r, g, b] = sampleLut(lut, 0.5, 0.5, 0.5);
    assert.ok(Math.abs(r - 0.5) < 1e-5, `r=${r}`);
    assert.ok(Math.abs(g - 0.5) < 1e-5, `g=${g}`);
    assert.ok(Math.abs(b - 0.5) < 1e-5, `b=${b}`);
  });

  await test('8. 129³ 输入被 toLutData 降到 65³', () => {
    const size = 129;
    const data = new Float32Array(size * size * size * 3);
    const inv = 1 / (size - 1);
    let ptr = 0;
    for (let b = 0; b < size; b++) {
      for (let g = 0; g < size; g++) {
        for (let r = 0; r < size; r++) {
          data[ptr] = r * inv;
          data[ptr + 1] = g * inv;
          data[ptr + 2] = b * inv;
          ptr += 3;
        }
      }
    }
    const lut = toLutData({
      kind: '3d',
      title: 'Huge 129',
      size: 129,
      domainMin: [0, 0, 0],
      domainMax: [1, 1, 1],
      data,
    });
    assert.equal(lut.size, 65);
    assert.equal(lut.data.length, 65 * 65 * 65 * 3);
    const [sr, sg, sb] = sampleLut(lut, 0.3, 0.6, 0.9);
    assert.ok(Math.abs(sr - 0.3) < 1e-6);
    assert.ok(Math.abs(sg - 0.6) < 1e-6);
    assert.ok(Math.abs(sb - 0.9) < 1e-6);
  });

  await test('9. serializeCube 固定格式逐行比对（2³ 小表）；往返误差 ≤ 1e-6', () => {
    const small = identityLut(2);
    const out = serializeCube(small, {
      title: 'My "Quote"\nLook',
      comments: ['Exported test', 'Second comment'],
    });
    const expectedLines = [
      '# Created by VRC Photo Atelier',
      '# Exported test',
      '# Second comment',
      'TITLE "My QuoteLook"',
      'LUT_3D_SIZE 2',
      'DOMAIN_MIN 0.0 0.0 0.0',
      'DOMAIN_MAX 1.0 1.0 1.0',
      '',
      '0.000000 0.000000 0.000000',
      '1.000000 0.000000 0.000000',
      '0.000000 1.000000 0.000000',
      '1.000000 1.000000 0.000000',
      '0.000000 0.000000 1.000000',
      '1.000000 0.000000 1.000000',
      '0.000000 1.000000 1.000000',
      '1.000000 1.000000 1.000000',
      '',
    ];
    assert.deepEqual(out.split('\n'), expectedLines);

    // 空 title 时写 "VRC Photo Atelier LUT"
    const emptyTitleOut = serializeCube(small, { title: '   ' });
    assert.ok(emptyTitleOut.includes('TITLE "VRC Photo Atelier LUT"\n'));

    // 往返误差 ≤ 1e-6
    const lut17 = identityLut(17);
    for (let i = 0; i < lut17.data.length; i++) {
      lut17.data[i] = Math.sin(i * 0.12345) * 0.5 + 0.5;
    }
    const serialized = serializeCube(lut17, { title: 'Roundtrip 17' });
    const reparsed = parseCube(serialized);
    assert.equal(reparsed.ok, true);
    const roundtripped = toLutData(reparsed.lut);
    for (let i = 0; i < lut17.data.length; i++) {
      assert.ok(
        Math.abs(roundtripped.data[i] - lut17.data[i]) <= 1e-6,
        `index ${i}: ${roundtripped.data[i]} vs ${lut17.data[i]}`,
      );
    }
  });

  await test('10. encode/decode 往返误差 ≤ 1/65535；错误 payload throw；lutId 稳定且格式正确', async () => {
    const lut = identityLut(17);
    for (let i = 0; i < lut.data.length; i++) {
      lut.data[i] = (i % 101) / 100;
    }
    const payload = encodeLutPayload(lut, 'Custom 17');
    assert.equal(payload.encoding, 'u16le-base64');
    assert.equal(payload.size, 17);
    assert.equal(payload.name, 'Custom 17');

    const decoded = decodeLutPayload(payload);
    assert.equal(decoded.size, 17);
    assert.equal(decoded.title, 'Custom 17');
    for (let i = 0; i < lut.data.length; i++) {
      assert.ok(Math.abs(decoded.data[i] - lut.data[i]) <= 1 / 65535 + 1e-7);
    }

    assert.throws(() => decodeLutPayload({ ...payload, encoding: 'invalid' }), /bad lut payload/);
    assert.throws(() => decodeLutPayload({ ...payload, size: 66 }), /bad lut payload/);
    assert.throws(() => decodeLutPayload({ ...payload, size: 1 }), /bad lut payload/);
    assert.throws(() => decodeLutPayload({ ...payload, data: 'AAAA' }), /bad lut payload/);

    const id1 = await lutId(lut);
    const id2 = await lutId(lut);
    const otherLut = identityLut(17);
    const id3 = await lutId(otherLut);
    assert.match(id1, /^lut-[0-9a-f]{16}$/);
    assert.equal(id1, id2);
    assert.notEqual(id1, id3);
  });

  await test('11. toUnityStrip(identityLut(32)) 尺寸和三个角点；size=33 throw', () => {
    const strip = toUnityStrip(identityLut(32));
    assert.equal(strip.width, 1024);
    assert.equal(strip.height, 32);
    assert.equal(strip.rgba.length, 1024 * 32 * 4);

    const pixelAt = (x, y) => {
      const idx = (y * strip.width + x) * 4;
      return [strip.rgba[idx], strip.rgba[idx + 1], strip.rgba[idx + 2], strip.rgba[idx + 3]];
    };

    // 左下角 (0, 31) -> (0, 0, 0, 255)
    assert.deepEqual(pixelAt(0, 31), [0, 0, 0, 255]);
    // 右上角 (1023, 0) -> (255, 255, 255, 255)
    assert.deepEqual(pixelAt(1023, 0), [255, 255, 255, 255]);
    // 左上角 (0, 0) -> (0, 255, 0, 255)
    assert.deepEqual(pixelAt(0, 0), [0, 255, 0, 255]);

    assert.throws(
      () => toUnityStrip(identityLut(33)),
      /unity strip needs size 16 or 32/,
    );
  });

  await test('12. 性能：生成 65³ 文本并解析，打印耗时', () => {
    const txt = makeIdentityCubeText(65, { title: 'Perf 65' });
    const t0 = performance.now();
    const res = parseCube(txt);
    const elapsed = performance.now() - t0;
    assert.equal(res.ok, true);
    assert.equal(res.lut.size, 65);
    console.log(`      65³ (274,625 行) 解析耗时：${elapsed.toFixed(1)} ms`);
    if (elapsed > 300) {
      console.warn(`WARN  65³ 解析耗时 ${elapsed.toFixed(1)} ms > 300 ms`);
    }
  });

  await test('13. task/assets/lut/ 全部 14 个测试素材校验', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const dir = path.resolve(__dirname, '..', 'task', 'assets', 'lut');
    const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');

    const validFiles = [
      ['identity-33.cube', 33],
      ['invert-17.cube', 17],
      ['warm-33.cube', 33],
      ['bw-33.cube', 33],
      ['big-65.cube', 65],
      ['huge-129.cube', 65],
      ['curve-1d-1024.cube', 33],
      ['domain-2.cube', 17],
      ['crlf-bom-title.cube', 9],
      ['long-name.cube', 17],
    ];
    for (const [name, expectedSize] of validFiles) {
      const p = parseCube(read(name));
      assert.equal(p.ok, true, `${name} should parse ok`);
      const lut = toLutData(p.lut);
      assert.equal(lut.size, expectedSize, `${name} size should be ${expectedSize}`);
    }

    assert.deepEqual(parseCube(read('bad-count.cube')), {
      ok: false,
      error: { code: 'countMismatch', expected: 35937, got: 35936 },
    });
    assert.deepEqual(parseCube(read('bad-number.cube')), {
      ok: false,
      error: { code: 'badNumber', line: 20 },
    });
    assert.deepEqual(parseCube(read('combined.cube')), {
      ok: false,
      error: { code: 'combinedUnsupported' },
    });
    assert.deepEqual(parseCube(read('empty.cube')), {
      ok: false,
      error: { code: 'empty' },
    });
  });

  console.log('');
  console.log(`结果：${passed} 通过，${failures.length} 失败`);
  if (failures.length) {
    process.exitCode = 1;
  }
})();
