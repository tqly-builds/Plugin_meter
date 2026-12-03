// Daily, no AI: fetches each pack's activity from the GitHub API into site/data/freshness.json.
// The Active/Slow/Stale label is computed in the browser from these dates, so it never goes out of date.
import path from 'node:path';
import { DATA, loadConfig, writeJson } from './lib.mjs';

const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'plugin-meter' };
if (token) headers.Authorization = `Bearer ${token}`;

async function gh(pathname, { optional = false } = {}) {
  const res = await fetch(`https://api.github.com${pathname}`, { headers });
  if (optional && res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${pathname}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const { packs } = loadConfig();
const out = { checkedAt: new Date().toISOString(), packs: {} };

for (const pack of packs) {
  const repo = await gh(`/repos/${pack.repo}`);
  const commitQuery = `per_page=1${pack.freshnessPath ? `&path=${encodeURIComponent(pack.freshnessPath)}` : ''}`;
  const commits = await gh(`/repos/${pack.repo}/commits?${commitQuery}`);
  const release = await gh(`/repos/${pack.repo}/releases/latest`, { optional: true });
  const last = commits[0];
  out.packs[pack.id] = {
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    openIssues: repo.open_issues_count,
    license: repo.license?.spdx_id ?? null,
    archived: repo.archived,
    lastChange: last?.commit?.committer?.date ?? repo.pushed_at,
    lastChangeScope: pack.freshnessPath ? `${pack.freshnessPath}/` : 'whole repo',
    lastCommitUrl: last?.html_url ?? null,
    lastRelease: release ? { tag: release.tag_name, publishedAt: release.published_at, url: release.html_url } : null,
  };
  console.log(`${pack.id}: last change ${out.packs[pack.id].lastChange}, ${repo.stargazers_count} stars`);
}

writeJson(path.join(DATA, 'freshness.json'), out);
console.log('wrote site/data/freshness.json');
