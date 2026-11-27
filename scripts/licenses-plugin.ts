import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * 生成 dist/THIRD_PARTY_NOTICES.txt：
 * 本项目的第三方声明（THIRD_PARTY_NOTICES.md + licenses/）+ 实际打进包里的 npm 包及其许可证全文。
 * 主线程与 Worker 是两次独立的 Rollup 构建，模块 id 先汇总到 `seen`，最后在主构建写出。
 */

const ROOT = path.resolve(__dirname, '..');

/** 包内没有许可证文件时使用的全文（其余在 wasm 里的运行时也由这些包提供） */
const FALLBACK: Record<string, string> = {
  'onnxruntime-web': 'licenses/onnxruntime-LICENSE.txt',
  'onnxruntime-common': 'licenses/onnxruntime-LICENSE.txt',
  '@mediapipe/tasks-vision': 'licenses/Apache-2.0.txt',
  '@napolab/texture-bridge': 'licenses/texture-bridge-LICENSE.txt',
  'client-only@0.0.1': 'licenses/client-only-0.0.1-MIT.txt',
  'standardwebhooks@1.1.1': 'licenses/standardwebhooks-1.1.1-MIT.txt',
};
/** 通过复制 wasm 进入产物、不一定出现在模块图里的包 */
const ALWAYS = ['onnxruntime-web', '@mediapipe/tasks-vision'];

const seen = new Set<string>();

function packageRoot(id: string): string | null {
  const norm = id.replace(/\\/g, '/').split('?')[0];
  const m = norm.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//);
  return m ? m[1] : null;
}

export function licenseText(dir: string, name: string): string | null {
  const documents: string[] = [];
  const read = (folder: string, prefix = '') => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const label = prefix + entry.name;
      if (!prefix && !/^(licen[cs]es?|copying|notices?|third[-_]party[-_]notices?)(\.|-|_|$)/i.test(entry.name)) continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) read(file, label + '/');
      else if (entry.isFile()) documents.push(`[${label}]\n\n${fs.readFileSync(file, 'utf8').trim()}`);
    }
  };
  read(dir);
  const version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
  const fb = FALLBACK[`${name}@${version}`] ?? FALLBACK[name]
    ?? (name.startsWith('@napolab/texture-bridge-') ? FALLBACK['@napolab/texture-bridge'] : undefined);
  // A package's THIRD-PARTY-NOTICES does not replace its own missing license.
  if (fb) documents.push(`[${fb}]\n\n${fs.readFileSync(path.join(ROOT, fb), 'utf8').trim()}`);
  return documents.length ? documents.join('\n\n') : null;
}

function collect(ids: Iterable<string>) {
  for (const id of ids) {
    const root = packageRoot(id);
    if (root) seen.add(root);
  }
}

/** 主进程直接 require 的生产依赖（如 @anthropic-ai/sdk）及其依赖：随 node_modules 一起打进安装包 */
function productionDeps(): string[] {
  const out: string[] = [];
  const visit = (name: string, from: string) => {
    // 按 Node 的查找规则向上找 node_modules/<name>
    for (let dir = from; ; ) {
      const cand = path.join(dir, 'node_modules', name);
      if (fs.existsSync(path.join(cand, 'package.json'))) {
        const key = cand.replace(/\\/g, '/');
        if (out.includes(key)) return;
        out.push(key);
        const pj = JSON.parse(fs.readFileSync(path.join(cand, 'package.json'), 'utf8'));
        for (const d of Object.keys({ ...pj.dependencies, ...pj.optionalDependencies })) visit(d, cand);
        return;
      }
      const up = path.dirname(dir);
      if (up === dir) return;
      dir = up;
    }
  };
  const root = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const d of Object.keys({ ...root.dependencies, ...root.optionalDependencies })) visit(d, ROOT);
  return out;
}

function render(): string {
  const rootName = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).name;
  const pkgs = new Map<string, { name: string; version: string; license: string; text: string | null }>();
  const roots = [...seen, ...ALWAYS.map((n) => path.join(ROOT, 'node_modules', n).replace(/\\/g, '/')), ...productionDeps()];
  for (const root of roots) {
    const pj = path.join(root, 'package.json');
    if (!fs.existsSync(pj)) continue;
    const p = JSON.parse(fs.readFileSync(pj, 'utf8'));
    if (!p.name || p.name === rootName) continue;
    const key = `${p.name}@${p.version}`;
    if (pkgs.has(key)) continue;
    const license = typeof p.license === 'string' ? p.license : p.license?.type ?? 'UNKNOWN';
    pkgs.set(key, { name: p.name, version: p.version, license, text: licenseText(root, p.name) });
  }
  const list = [...pkgs.values()].sort((a, b) => a.name.localeCompare(b.name));
  const missing = list.filter((p) => !p.text);
  if (missing.length) throw new Error(`[licenses] no license file for: ${missing.map((p) => `${p.name}@${p.version}`).join(', ')}`);

  const rule = '='.repeat(78);
  const parts: string[] = [];
  parts.push(fs.readFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8').trim());
  for (const f of fs.readdirSync(path.join(ROOT, 'licenses')).sort()) {
    parts.push(`${rule}\nlicenses/${f}\n${rule}\n\n${fs.readFileSync(path.join(ROOT, 'licenses', f), 'utf8').trim()}`);
  }
  parts.push(
    `${rule}\nBundled JavaScript packages (${list.length})\n${rule}\n\n` +
      list.map((p) => `${p.name}@${p.version}  ${p.license}`).join('\n')
  );
  for (const p of list) {
    parts.push(`${rule}\n${p.name}@${p.version}  (${p.license})\n${rule}\n\n${p.text ?? `License: ${p.license} (no license file in the package)`}`);
  }
  return parts.join('\n\n\n') + '\n';
}

/** 挂在 worker.plugins 上：只收集 Worker 构建的模块 */
export function collectLicenses(): Plugin {
  return {
    name: 'vrcpa-collect-licenses',
    apply: 'build',
    generateBundle() {
      collect(this.getModuleIds());
    },
  };
}

/** 挂在主 plugins 上：收集主构建的模块并写出声明文件 */
export function thirdPartyNotices(): Plugin {
  return {
    name: 'vrcpa-third-party-notices',
    apply: 'build',
    buildStart() { seen.clear(); },
    generateBundle() {
      collect(this.getModuleIds());
      this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.txt', source: render() });
    },
  };
}

export interface MitPackageEntry {
  name: string;
  version: string;
  license: string;
  url: string | null;
  copyright: string | null;
  text: string;
}

const RUNTIME_GRAPH_ROOTS = [
  'react',
  'react-dom',
  '@heroui/react',
  '@heroui/styles',
  'lucide-react',
  'mp4-muxer',
  'onnxruntime-web',
  '@napolab/texture-bridge',
  '@anthropic-ai/sdk',
];
const SINGLE_RUNTIME_PKGS = ['electron', 'tailwindcss'];

function normalizePackageUrl(pj: Record<string, unknown>): string | null {
  let raw = typeof pj.homepage === 'string' ? pj.homepage.trim() : '';
  if (!raw) {
    const repo = pj.repository;
    const repoUrl = typeof repo === 'string'
      ? repo
      : (repo && typeof repo === 'object' && typeof (repo as { url?: unknown }).url === 'string'
        ? (repo as { url: string }).url
        : '');
    raw = repoUrl.trim().replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://');
    if (raw && !/^https?:\/\//.test(raw) && /^[\w.-]+\/[\w.-]+$/.test(raw)) {
      raw = `https://github.com/${raw}`;
    }
  }
  return /^https?:\/\//i.test(raw) ? raw : null;
}

function extractCopyright(dir: string, name: string): string | null {
  const txt = licenseText(dir, name);
  if (!txt) return null;
  const match = txt.match(/^Copyright\s*(?:\(c\)|\d{4})[^\r\n]*/im);
  return match ? match[0].trim() : null;
}

/** 收集应用运行时与打包产物中使用的 MIT 协议第三方包 */
export function collectMitPackages(): MitPackageEntry[] {
  const visited = new Map<string, MitPackageEntry | null>();

  const addPkg = (dir: string, recurse: boolean) => {
    const pjPath = path.join(dir, 'package.json');
    if (!fs.existsSync(pjPath)) return;
    const pj = JSON.parse(fs.readFileSync(pjPath, 'utf8')) as Record<string, unknown>;
    const name = typeof pj.name === 'string' ? pj.name : '';
    const key = `${name}@${pj.version}`;
    if (!name || visited.has(key)) return;
    if (name.startsWith('@types/') || name === 'undici-types') {
      visited.set(key, null);
      return;
    }
    const rawLic = pj.license;
    const lic = typeof rawLic === 'string'
      ? rawLic
      : (rawLic && typeof rawLic === 'object' && typeof (rawLic as { type?: unknown }).type === 'string'
        ? (rawLic as { type: string }).type
        : 'UNKNOWN');
    const version = typeof pj.version === 'string' ? pj.version : '';
    const historicalMit = fs.existsSync(path.join(dir, 'LICENSE-MIT'));
    const includesMit = lic === 'MIT' || historicalMit;
    const text = includesMit ? licenseText(dir, name) : null;
    if (includesMit && !text) throw new Error(`[licenses] no MIT license file for: ${key}`);
    visited.set(
      key,
      includesMit
        ? {
            name,
            version,
            license: historicalMit && lic !== 'MIT' ? `${lic} / MIT (prior contributions)` : 'MIT',
            url: normalizePackageUrl(pj),
            copyright: extractCopyright(dir, name),
            text: text!,
          }
        : null,
    );
    if (recurse) {
      for (const dep of Object.keys({ ...(pj.dependencies as object), ...(pj.optionalDependencies as object) })) {
        visit(dep, dir, true);
      }
    }
  };

  const visit = (name: string, from: string, recurse: boolean) => {
    for (let dir = from; ; ) {
      const cand = path.join(dir, 'node_modules', name);
      if (fs.existsSync(path.join(cand, 'package.json'))) {
        addPkg(cand, recurse);
        return;
      }
      const up = path.dirname(dir);
      if (up === dir) return;
      dir = up;
    }
  };

  for (const name of RUNTIME_GRAPH_ROOTS) visit(name, ROOT, true);
  for (const name of SINGLE_RUNTIME_PKGS) visit(name, ROOT, false);

  return [...visited.values()]
    .filter((entry): entry is MitPackageEntry => entry !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

const VIRTUAL_MIT_ID = 'virtual:mit-packages';
const RESOLVED_VIRTUAL_MIT_ID = `\0${VIRTUAL_MIT_ID}`;

/** 提供 virtual:mit-packages 虚拟模块，供「设置 → 关于」折叠展示 MIT 依赖包 */
export function mitPackagesVirtual(): Plugin {
  return {
    name: 'vrcpa-mit-packages-virtual',
    resolveId(id) {
      if (id === VIRTUAL_MIT_ID) return RESOLVED_VIRTUAL_MIT_ID;
      return null;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_MIT_ID) return null;
      return `export default ${JSON.stringify(collectMitPackages())};\n`;
    },
  };
}
