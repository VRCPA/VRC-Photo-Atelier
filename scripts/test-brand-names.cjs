#!/usr/bin/env node
/**
 * 品牌名守卫测试：
 *   1. 扫描全部 git 跟踪文件（含 docs/）的内容与路径，确保无旧品牌名残留；
 *   2. 以 electron/brand.json 为单一来源，校验包配置、HTML、发布工作流、MCP 环境变量与启动脚本的一致性。
 *
 * 用法：
 *   node scripts/test-brand-names.cjs
 *   node scripts/test-brand-names.cjs --only <path...>
 */
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SELF_PATH = 'scripts/test-brand-names.cjs';

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.avif',
  '.onnx', '.wasm', '.woff', '.woff2', '.ttf', '.zip',
]);

// 跳过本脚本自身（SELF_PATH），同时拼接字面量以免被仓库级 git grep 命中。
const PATTERNS = [
  new RegExp('(?<![a-z0-9])' + 'rom' + '[\\s_-]?photo', 'i'),
  new RegExp('photo[\\s_-]?' + 'studio', 'i'),
  new RegExp('(?<![a-z0-9])' + 'r' + 'ps', 'i'),
];

function matchesAny(text) {
  return PATTERNS.some((re) => re.test(text));
}

function truncateLine(line) {
  const clean = line.replace(/\r$/, '');
  return clean.length > 160 ? clean.slice(0, 160) : clean;
}

function parseArgs(argv) {
  const onlyIdx = argv.indexOf('--only');
  if (onlyIdx === -1) return { only: null };
  const filters = [];
  for (let i = onlyIdx + 1; i < argv.length; i++) {
    if (argv[i].startsWith('--')) break;
    const normalized = argv[i].replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (normalized) filters.push(normalized);
  }
  return { only: filters };
}

function matchesOnly(rel, filters) {
  if (!filters || filters.length === 0) return true;
  return filters.some((f) => rel === f || rel.startsWith(`${f}/`));
}

function findLineNumber(lines, key, value, startIndex = 0) {
  const needle = `"${key}": ${JSON.stringify(value)}`;
  for (let i = startIndex; i < lines.length; i++) {
    if (lines[i].includes(needle)) return i + 1;
  }
  return 1;
}

function scanPackageLock(rel) {
  const hits = [];
  let raw;
  try {
    raw = fs.readFileSync(rel, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return hits;
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return hits;
  }
  const lines = raw.split('\n');
  if (typeof parsed.name === 'string' && matchesAny(parsed.name)) {
    const line = findLineNumber(lines, 'name', parsed.name, 0);
    hits.push({ line, text: truncateLine(lines[line - 1] ?? `"name": ${JSON.stringify(parsed.name)}`) });
  }
  const rootPkg = parsed.packages && parsed.packages[''];
  if (rootPkg && typeof rootPkg.name === 'string' && matchesAny(rootPkg.name)) {
    const startIdx = lines.findIndex((l) => l.includes('"": {'));
    const line = findLineNumber(lines, 'name', rootPkg.name, startIdx >= 0 ? startIdx : 0);
    hits.push({ line, text: truncateLine(lines[line - 1] ?? `"name": ${JSON.stringify(rootPkg.name)}`) });
  }
  return hits;
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(rel, 'utf8'));
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function checkConsistency(trackedFiles) {
  const errors = [];
  const fail = (file, msg) => errors.push(`${file}: ${msg}`);

  const brandFile = 'electron/brand.json';
  const brand = readJson(brandFile);
  const { name, shortName, slug, sidecarExt, comicExt, comicFormat, scheme, mcpServerId } = brand;

  // 1. electron/brand.json 自身格式与自洽性
  if (typeof sidecarExt !== 'string' || !sidecarExt.startsWith('.') || sidecarExt.length < 2 || sidecarExt !== sidecarExt.toLowerCase()) {
    fail(brandFile, `sidecarExt expected lowercase string starting with ".", got ${JSON.stringify(sidecarExt)}`);
  }
  if (typeof comicExt !== 'string' || !comicExt.startsWith('.') || comicExt.length < 2 || comicExt !== comicExt.toLowerCase()) {
    fail(brandFile, `comicExt expected lowercase string starting with ".", got ${JSON.stringify(comicExt)}`);
  }
  if (comicFormat !== `${slug}/comic`) {
    fail(brandFile, `comicFormat expected ${JSON.stringify(`${slug}/comic`)}, got ${JSON.stringify(comicFormat)}`);
  }
  if (mcpServerId !== slug) {
    fail(brandFile, `mcpServerId expected ${JSON.stringify(slug)}, got ${JSON.stringify(mcpServerId)}`);
  }
  if (typeof scheme !== 'string' || !/^[a-z]+$/.test(scheme)) {
    fail(brandFile, `scheme expected /^[a-z]+$/, got ${JSON.stringify(scheme)}`);
  }

  // 2. package.json
  const pkgFile = 'package.json';
  const pkg = readJson(pkgFile);
  if (pkg.name !== slug) fail(pkgFile, `name expected ${JSON.stringify(slug)}, got ${JSON.stringify(pkg.name)}`);
  if (pkg.productName !== name) fail(pkgFile, `productName expected ${JSON.stringify(name)}, got ${JSON.stringify(pkg.productName)}`);
  if (pkg.build?.productName !== name) fail(pkgFile, `build.productName expected ${JSON.stringify(name)}, got ${JSON.stringify(pkg.build?.productName)}`);
  if (pkg.build?.nsis?.shortcutName !== name) fail(pkgFile, `build.nsis.shortcutName expected ${JSON.stringify(name)}, got ${JSON.stringify(pkg.build?.nsis?.shortcutName)}`);
  if (pkg.build?.executableName !== shortName) fail(pkgFile, `build.executableName expected ${JSON.stringify(shortName)}, got ${JSON.stringify(pkg.build?.executableName)}`);

  const winPrefix = `${shortName}-Setup-`;
  const winArtifact = pkg.build?.win?.artifactName;
  if (typeof winArtifact !== 'string' || !winArtifact.startsWith(winPrefix)) {
    fail(pkgFile, `build.win.artifactName expected prefix ${JSON.stringify(winPrefix)}, got ${JSON.stringify(winArtifact)}`);
  }
  const macPrefix = `${shortName}-`;
  const macArtifact = pkg.build?.mac?.artifactName;
  if (typeof macArtifact !== 'string' || !macArtifact.startsWith(macPrefix)) {
    fail(pkgFile, `build.mac.artifactName expected prefix ${JSON.stringify(macPrefix)}, got ${JSON.stringify(macArtifact)}`);
  }
  const asarUnpack = pkg.build?.asarUnpack;
  if (!Array.isArray(asarUnpack) || !asarUnpack.includes(brandFile)) {
    fail(pkgFile, `build.asarUnpack expected to include ${JSON.stringify(brandFile)}, got ${JSON.stringify(asarUnpack)}`);
  }

  // 3. package-lock.json
  const lockFile = 'package-lock.json';
  const lock = readJson(lockFile);
  if (lock.name !== slug) fail(lockFile, `name expected ${JSON.stringify(slug)}, got ${JSON.stringify(lock.name)}`);
  const rootLockName = lock.packages?.['']?.name;
  if (rootLockName !== slug) fail(lockFile, `packages[""].name expected ${JSON.stringify(slug)}, got ${JSON.stringify(rootLockName)}`);

  // 4. index.html <title>
  const htmlFile = 'index.html';
  const html = fs.readFileSync(htmlFile, 'utf8');
  const titleMatch = html.match(/<title>([^<]*)<\/title>/);
  const actualTitle = titleMatch ? titleMatch[1] : null;
  if (actualTitle !== name) {
    fail(htmlFile, `<title> expected ${JSON.stringify(name)}, got ${JSON.stringify(actualTitle)}`);
  }

  // 5. .github/workflows/release.yml
  const releaseYmlFile = '.github/workflows/release.yml';
  const releaseYml = fs.readFileSync(releaseYmlFile, 'utf8');
  const installers = [...releaseYml.matchAll(/^\s*installer:\s*(\S+)\s*$/gm)].map((m) => m[1]);
  if (installers.length !== 3) {
    fail(releaseYmlFile, `expected 3 installer entries, got ${installers.length} (${JSON.stringify(installers)})`);
  }
  for (const inst of installers) {
    if (!inst.startsWith(`${shortName}-`)) {
      fail(releaseYmlFile, `installer expected prefix ${JSON.stringify(`${shortName}-`)}, got ${JSON.stringify(inst)}`);
    }
  }

  // 6. scripts/create-release-draft.ps1
  const draftPs1File = 'scripts/create-release-draft.ps1';
  const draftPs1 = fs.readFileSync(draftPs1File, 'utf8');
  const namesMatch = draftPs1.match(/\$names\s*=\s*@\(([^)]+)\)/);
  const ps1Names = namesMatch ? [...namesMatch[1].matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] ?? m[2]) : [];
  if (ps1Names.length !== 3) {
    fail(draftPs1File, `$names expected 3 entries, got ${ps1Names.length} (${JSON.stringify(ps1Names)})`);
  }
  for (const item of ps1Names) {
    if (!item.startsWith(`${shortName}-`)) {
      fail(draftPs1File, `$names entry expected prefix ${JSON.stringify(`${shortName}-`)}, got ${JSON.stringify(item)}`);
    }
  }

  // 7. electron/about-meta.json
  const aboutMetaFile = 'electron/about-meta.json';
  const aboutMeta = readJson(aboutMetaFile);
  const expectedRepoName = name.replace(/\s+/g, '-');
  const repoOwner = aboutMeta.repository?.owner;
  const repoName = aboutMeta.repository?.name;
  if (repoName !== expectedRepoName) {
    fail(aboutMetaFile, `repository.name expected ${JSON.stringify(expectedRepoName)}, got ${JSON.stringify(repoName)}`);
  }
  const expectedUrlPrefix = `https://github.com/${repoOwner}/${expectedRepoName}`;
  if (typeof aboutMeta.repository?.url !== 'string' || !aboutMeta.repository.url.startsWith(expectedUrlPrefix)) {
    fail(aboutMetaFile, `repository.url expected prefix ${JSON.stringify(expectedUrlPrefix)}, got ${JSON.stringify(aboutMeta.repository?.url)}`);
  }
  if (typeof aboutMeta.repository?.releasesUrl !== 'string' || !aboutMeta.repository.releasesUrl.startsWith(expectedUrlPrefix)) {
    fail(aboutMetaFile, `repository.releasesUrl expected prefix ${JSON.stringify(expectedUrlPrefix)}, got ${JSON.stringify(aboutMeta.repository?.releasesUrl)}`);
  }

  // 8. MCP 环境变量一致性（electron/mcp-stdio.cjs vs src/components/McpSettingsPanel.tsx）
  const mcpStdioFile = 'electron/mcp-stdio.cjs';
  const mcpPanelFile = 'src/components/McpSettingsPanel.tsx';
  const envRe = new RegExp(`${escapeRegExp(shortName)}_MCP_[A-Z]+`, 'g');
  const stdioEnvs = [...new Set(fs.readFileSync(mcpStdioFile, 'utf8').match(envRe) || [])].sort();
  const panelEnvs = [...new Set(fs.readFileSync(mcpPanelFile, 'utf8').match(envRe) || [])].sort();
  if (stdioEnvs.length === 0 || panelEnvs.length === 0 || JSON.stringify(stdioEnvs) !== JSON.stringify(panelEnvs)) {
    fail(
      `${mcpStdioFile} <-> ${mcpPanelFile}`,
      `MCP env vars mismatch: stdio=${JSON.stringify(stdioEnvs)}, panel=${JSON.stringify(panelEnvs)}`,
    );
  }

  // 9. .bat 中的 exe 路径
  const expectedExePath = `release\\win-unpacked\\${shortName}.exe`;
  const batFiles = trackedFiles.filter((f) => f.toLowerCase().endsWith('.bat'));
  let checkedExeRefs = 0;
  for (const bat of batFiles) {
    const text = fs.readFileSync(bat, 'utf8');
    const matches = [...text.matchAll(/release\\win-unpacked\\[^\s"']+\.exe/gi)];
    for (const m of matches) {
      checkedExeRefs++;
      if (m[0] !== expectedExePath) {
        fail(bat, `exe path expected ${JSON.stringify(expectedExePath)}, got ${JSON.stringify(m[0])}`);
      }
    }
  }
  if (checkedExeRefs === 0) {
    fail('*.bat', `expected at least one reference to ${JSON.stringify(expectedExePath)}, found none`);
  }

  return errors;
}

function main() {
  const { only } = parseArgs(process.argv.slice(2));
  const rawList = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z']);
  const files = rawList.toString('utf8').split('\0').filter(Boolean);

  let totalHits = 0;
  let hitFiles = 0;

  for (const rel of files) {
    if (rel === SELF_PATH) continue;
    if (!matchesOnly(rel, only)) continue;

    const fileHits = [];

    // 路径本身也要检查（包括二进制文件名）
    if (matchesAny(rel)) {
      fileHits.push({ line: 0, text: truncateLine(`[path] ${rel}`) });
    }

    if (rel === 'package-lock.json') {
      fileHits.push(...scanPackageLock(rel));
    } else if (!BINARY_EXTS.has(path.extname(rel).toLowerCase())) {
      let buf;
      try {
        buf = fs.readFileSync(rel);
      } catch (err) {
        if (err.code === 'ENOENT') continue;
        throw err;
      }
      const probe = buf.subarray(0, Math.min(buf.length, 8192));
      if (!probe.includes(0)) {
        const lines = buf.toString('utf8').split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (matchesAny(lines[i])) {
            fileHits.push({ line: i + 1, text: truncateLine(lines[i]) });
          }
        }
      }
    }

    if (fileHits.length > 0) {
      hitFiles++;
      totalHits += fileHits.length;
      for (const hit of fileHits) {
        console.log(`${rel}:${hit.line}: ${hit.text}`);
      }
    }
  }

  const consistencyErrors = only ? [] : checkConsistency(files);
  for (const err of consistencyErrors) {
    console.log(`[consistency] ${err}`);
  }

  if (totalHits === 0 && consistencyErrors.length === 0) {
    console.log('brand names: clean');
    process.exit(0);
  }
  if (totalHits > 0) console.log(`${totalHits} hits in ${hitFiles} files`);
  if (consistencyErrors.length > 0) console.log(`${consistencyErrors.length} consistency error(s)`);
  process.exit(1);
}

main();
