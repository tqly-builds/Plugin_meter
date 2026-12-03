// Reads every tracked pack's skill names + descriptions into site/data/skills.json.
// Set PACK_DIR_<ID> (e.g. PACK_DIR_GSTACK=/path/to/clone) to use an existing checkout instead of cloning.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA, gitHead, listFiles, loadConfig, parseFrontmatter, shallowClone, syncConfigToSite, writeJson } from './lib.mjs';

const { packs } = loadConfig();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-meter-'));
const out = { packs: {} };

for (const pack of packs) {
  const override = process.env[`PACK_DIR_${pack.id.toUpperCase()}`];
  let dir = override;
  if (!dir) {
    dir = path.join(tmp, pack.id);
    console.log(`cloning ${pack.repo} …`);
    shallowClone(pack.repo, dir);
  }
  const filter = new RegExp(pack.skillFilter);
  const skills = [];
  for (const rel of listFiles(dir).filter((p) => filter.test(p))) {
    const fm = parseFrontmatter(fs.readFileSync(path.join(dir, rel), 'utf8'));
    const fallbackName = path.basename(path.dirname(rel)) === '.' ? pack.id : path.basename(path.dirname(rel));
    skills.push({ name: fm.name || fallbackName, description: fm.description || '', path: rel });
  }
  // Some packs ship alias folders with the same skill name; keep the folder named after the skill.
  const byName = new Map();
  for (const s of skills) {
    const prev = byName.get(s.name);
    const isHome = path.basename(path.dirname(s.path)) === s.name;
    if (!prev || (isHome && path.basename(path.dirname(prev.path)) !== s.name)) byName.set(s.name, s);
    if (prev) console.warn(`  note: duplicate skill name "${s.name}" in ${pack.id}; keeping ${byName.get(s.name).path}`);
  }
  skills.length = 0;
  skills.push(...[...byName.values()].sort((a, b) => a.name.localeCompare(b.name)));
  if (skills.length === 0) throw new Error(`No skills found for ${pack.id}; check its skillFilter in config/packs.json`);
  console.log(`  ${pack.id}: ${skills.length} skills`);
  out.packs[pack.id] = { commit: gitHead(dir), skills };
}

fs.rmSync(tmp, { recursive: true, force: true });
writeJson(path.join(DATA, 'skills.json'), out);
syncConfigToSite();
console.log('wrote site/data/skills.json');
