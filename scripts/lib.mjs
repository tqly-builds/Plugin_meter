// Shared helpers. Zero dependencies: needs Node 20+.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = path.join(ROOT, 'site', 'data');

export function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (fallback !== undefined && err.code === 'ENOENT') return fallback;
    throw err;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

export function loadConfig() {
  const { packs } = readJson(path.join(ROOT, 'config', 'packs.json'));
  const { groups, flows = [], useCases } = readJson(path.join(ROOT, 'config', 'use-cases.json'));
  return { packs, groups, flows, useCases };
}

/** Copy the config the website needs into site/data so the site never reads config/. */
export function syncConfigToSite() {
  const { packs, groups, flows, useCases } = loadConfig();
  writeJson(path.join(DATA, 'packs.json'), { packs });
  writeJson(path.join(DATA, 'use-cases.json'), { groups, flows, useCases });
}

/** Minimal frontmatter reader: handles `key: value`, quoted values and `>-` / `|` blocks. */
export function parseFrontmatter(text) {
  const match = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---(\n|$)/);
  if (!match) return {};
  const lines = match[1].split('\n');
  const out = {};
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    const [, key, rawValue] = m;
    let value = rawValue.trim();
    if (/^[>|][+-]?$/.test(value)) {
      const block = [];
      while (i + 1 < lines.length && /^\s+\S|^\s*$/.test(lines[i + 1])) block.push(lines[++i].trim());
      value = block.join(' ').replace(/\s+/g, ' ').trim();
    } else if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1).replace(/\\"/g, '"');
    }
    out[key] = value;
  }
  return out;
}

export function displayName(pack, skillName) {
  return pack.namespace ? `${pack.namespace}:${skillName}` : `/${skillName}`;
}

export function listFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true })
    .map((p) => p.split(path.sep).join('/'))
    .filter((p) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(p));
}

export function shallowClone(repo, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  execFileSync('git', ['clone', '--depth', '1', '--quiet', `https://github.com/${repo}.git`, dest], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' },
  });
}

export function gitHead(dir) {
  return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

export function truncate(text, max) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…';
}
