// Plugin Meter front end: plain ES modules, no build step. Reads the JSON files in /data.

const $app = document.getElementById('app');
const DAY = 86400000;
const STALE_RATINGS_DAYS = 35;

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function getJson(url, { optional = false } = {}) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) {
      if (optional) return null;
      throw new Error(`${url}: HTTP ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    if (optional) return null;
    throw err;
  }
}

function ago(iso) {
  if (!iso) return 'unknown';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return '1 day ago';
  if (days < 60) return `${days} days ago`;
  return `${Math.floor(days / 30)} months ago`;
}
const dateOnly = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : 'unknown');

function status(fresh) {
  if (!fresh?.lastChange) return { key: 'unknown', label: 'Not checked yet' };
  if (fresh.archived) return { key: 'stale', label: 'Archived' };
  const days = (Date.now() - new Date(fresh.lastChange).getTime()) / DAY;
  if (days <= 30) return { key: 'active', label: 'Active' };
  if (days <= 90) return { key: 'slow', label: 'Slow' };
  return { key: 'stale', label: 'Stale' };
}

const nameOf = (pack, skill) => (pack.namespace ? `${pack.namespace}:${skill}` : `/${skill}`);

function stars(n) {
  const segs = [1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('');
  return `<span class="meter" role="img" aria-label="${n} out of 5">${segs}</span><span class="score" aria-hidden="true">${n}<small>/5</small></span>`;
}

function deltaTag(cell) {
  if (typeof cell.delta !== 'number' || cell.delta === 0) return '';
  const up = cell.delta > 0;
  return `<span class="delta ${up ? 'up' : 'down'}" title="${up ? 'Up' : 'Down'} ${Math.abs(cell.delta)} since the previous run">${up ? '▲' : '▼'}${Math.abs(cell.delta)}</span>`;
}

const lowConf = (cell) =>
  cell.confidence === 'low' ? `<span class="lowconf" title="Two rating runs disagreed by 2 or more stars, so treat this one with care">~ unsure</span>` : '';

function badge(fresh) {
  const s = status(fresh);
  return `<span class="badge ${s.key}">${esc(s.label)}</span>`;
}

function freshnessLine(fresh) {
  if (!fresh?.lastChange) return '<p class="muted">Activity not checked yet.</p>';
  return `<p>Last change ${esc(ago(fresh.lastChange))} <span class="muted">(${esc(dateOnly(fresh.lastChange))}, ${esc(fresh.lastChangeScope)})</span></p>`;
}

// ---------- views ----------

function winCounts(state) {
  const counts = Object.fromEntries(state.packs.map((p) => [p.id, 0]));
  if (!state.ratings) return null;
  for (const u of state.useCases) {
    const cells = state.ratings.ratings[u.id];
    if (!cells) continue;
    const max = Math.max(...state.packs.map((p) => cells[p.id]?.stars ?? 0));
    if (max === 0) continue;
    for (const p of state.packs) if (cells[p.id]?.stars === max) counts[p.id]++;
  }
  return counts;
}

function packStrip(state) {
  const wins = winCounts(state);
  const total = state.useCases.length;
  const cards = state.packs
    .map((p) => {
      const f = state.fresh?.packs?.[p.id];
      const w = wins
        ? `<div class="wins"><div class="label"><span>Best (or tied) at</span><b>${wins[p.id]} of ${total}</b></div><div class="bar"><i style="width:${Math.round((wins[p.id] / total) * 100)}%"></i></div></div>`
        : '';
      return `<li class="pack-card" style="--pc:${esc(p.color)}">
        <h3><a href="#/pack/${esc(p.id)}">${esc(p.name)}</a> ${badge(f)}</h3>
        <p class="tag">${esc(p.tagline)}</p>
        ${freshnessLine(f)}
        <p class="muted">${f ? `${f.stars.toLocaleString()} stars · ${esc(f.license ?? 'license not detected')}` : ''}${f?.lastRelease ? ` · release ${esc(f.lastRelease.tag)}` : ''}</p>
        ${w}
      </li>`;
    })
    .join('');
  return `<ul class="packs">${cards}</ul>`;
}

function ratingsBanner(state) {
  const r = state.ratings;
  if (!r) return `<div class="banner">No ratings yet. The first AI rating run has not happened. Once it runs, stars appear here.</div>`;
  const age = Math.floor((Date.now() - new Date(r.ratedAt).getTime()) / DAY);
  const stale = age > STALE_RATINGS_DAYS
    ? `<div class="banner"><strong>Ratings are stale.</strong> They were last generated ${esc(ago(r.ratedAt))}; the latest run may have failed. Activity dates below are still current.</div>`
    : '';
  const changes = r.changes?.length
    ? `<details><summary>${r.changes.length} rating change${r.changes.length === 1 ? '' : 's'} in the latest run</summary><ul>${r.changes
        .map((c) => {
          const uc = state.useCases.find((u) => u.id === c.useCase);
          const pk = state.packs.find((p) => p.id === c.pack);
          return `<li>${esc(pk?.name ?? c.pack)} on <a href="#/use/${esc(c.useCase)}">${esc(uc?.label ?? c.useCase)}</a>: ${c.from} → ${c.to}</li>`;
        })
        .join('')}</ul></details>`
    : '';
  return `${stale}<p class="note">Ratings generated ${esc(dateOnly(r.ratedAt))} (${esc(ago(r.ratedAt))}) by ${esc(r.model)}, averaged over ${esc(r.runs)} runs.</p>${changes}`;
}

function matrixCell(state, pack, cell, best) {
  const style = `style="--pc:${esc(pack.color)}"`;
  if (!cell) return `<td ${style} data-label="${esc(pack.name)}" class="cell-td muted">no rating</td>`;
  const ev = cell.evidence.length ? `<span class="ev">${cell.evidence.map((e) => esc(nameOf(pack, e))).join(' · ')}</span>` : '';
  const tag = best ? '<span class="best-tag">Best</span>' : '';
  return `<td ${style} data-label="${esc(pack.name)}" class="cell-td s${cell.stars}"><div class="cell">${stars(cell.stars)}${tag}${deltaTag(cell)}${lowConf(cell)}${ev}</div></td>`;
}

function renderHome(state, query = '') {
  const q = query.trim().toLowerCase();
  const matches = (u) => !q || [u.label, u.description, ...(u.keywords ?? [])].join(' ').toLowerCase().includes(q);
  const head = state.packs
    .map((p) => `<th scope="col" style="--pc:${esc(p.color)}"><span class="dot"></span>${esc(p.name)}</th>`)
    .join('');
  let rows = '';
  for (const g of state.groups) {
    const ucs = state.useCases.filter((u) => u.group === g.id && matches(u));
    if (!ucs.length) continue;
    rows += `<tr class="group"><th colspan="${state.packs.length + 1}" scope="colgroup">${esc(g.label)}</th></tr>`;
    for (const u of ucs) {
      const cells = state.ratings?.ratings?.[u.id];
      const max = cells ? Math.max(...state.packs.map((p) => cells[p.id]?.stars ?? 0)) : 0;
      rows += `<tr class="uc"><td class="uc-name"><a href="#/use/${esc(u.id)}">${esc(u.label)}</a><small>${esc(u.description)}</small></td>${state.packs
        .map((p) => matrixCell(state, p, cells?.[p.id], max > 0 && cells?.[p.id]?.stars === max))
        .join('')}</tr>`;
    }
  }
  if (!rows) rows = `<tr><td colspan="${state.packs.length + 1}" class="muted">No use case matches “${esc(query)}”.</td></tr>`;

  $app.innerHTML = `
    <section class="hero">
      <h1>Which skill pack for <em>which job</em>?</h1>
      <p>Four popular Claude Code skill packs, rated by an AI model on ${state.useCases.length} everyday jobs. Pick the job, see who is strongest and which skills to use.</p>
    </section>
    ${ratingsBanner(state)}
    ${packStrip(state)}
    <div class="toolbar">
      <div class="search"><input id="filter" type="search" placeholder="I need to… (try: debug, deploy, UI, review)" aria-label="Filter use cases" value="${esc(query)}"></div>
      <span class="legend"><span><span class="swatch"></span>Darker = stronger</span><span>Best = top rating for that job</span><span>▲▼ = change since last run</span></span>
    </div>
    <div class="matrix-wrap">
      <table class="matrix">
        <thead><tr><th scope="col">Use case</th>${head}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  const input = document.getElementById('filter');
  input.addEventListener('input', () => {
    const pos = input.selectionStart;
    renderHome(state, input.value);
    const again = document.getElementById('filter');
    again.focus();
    again.setSelectionRange(pos, pos);
  });
}

function installBlock(pack) {
  return `<pre class="cmd">${pack.install.map(esc).join('\n')}</pre><p class="note">${esc(pack.installNote)}</p>`;
}

function renderUseCase(state, id) {
  const u = state.useCases.find((x) => x.id === id);
  if (!u) return notFound();
  const cells = state.ratings?.ratings?.[id];
  const ranked = [...state.packs].sort((a, b) => (cells?.[b.id]?.stars ?? -1) - (cells?.[a.id]?.stars ?? -1));
  const items = ranked
    .map((p) => {
      const c = cells?.[p.id];
      return `<li style="--pc:${esc(p.color)}">
        <h3><a href="#/pack/${esc(p.id)}">${esc(p.name)}</a> ${c ? stars(c.stars) : '<span class="muted">no rating</span>'}${c ? deltaTag(c) + lowConf(c) : ''} ${badge(state.fresh?.packs?.[p.id])}</h3>
        ${c ? `<p>${esc(c.rationale)}</p>` : ''}
        ${c?.evidence?.length ? `<ul class="chips">${c.evidence.map((e) => `<li title="${esc(descriptionOf(state, p.id, e))}">${esc(nameOf(p, e))}</li>`).join('')}</ul>` : ''}
        <details><summary>Install ${esc(p.name)}</summary>${installBlock(p)}</details>
      </li>`;
    })
    .join('');
  $app.innerHTML = `
    <a class="crumb" href="#/">← All use cases</a>
    <h1>${esc(u.label)}</h1>
    <p class="muted">${esc(u.description)}</p>
    ${state.ratings ? '' : '<div class="banner">No ratings yet.</div>'}
    <ol class="rank">${items}</ol>`;
}

const descriptionOf = (state, packId, skill) =>
  state.skills?.packs?.[packId]?.skills?.find((s) => s.name === skill)?.description ?? '';

function renderPack(state, id) {
  const p = state.packs.find((x) => x.id === id);
  if (!p) return notFound();
  const f = state.fresh?.packs?.[id];
  const sig = state.ratings?.signature?.[id] ?? [];
  const unique = state.unique?.packs?.[id] ?? [];
  const skills = state.skills?.packs?.[id]?.skills ?? [];
  const strong = state.ratings
    ? state.useCases.filter((u) => state.ratings.ratings[u.id]?.[id]?.stars === Math.max(...state.packs.map((q) => state.ratings.ratings[u.id]?.[q.id]?.stars ?? 0)) && state.ratings.ratings[u.id][id].stars >= 4)
    : [];

  $app.innerHTML = `
    <a class="crumb" href="#/">← All use cases</a>
    <h1 class="pack-title" style="--pc:${esc(p.color)}">${esc(p.name)} ${badge(f)}</h1>
    <p class="muted">${esc(p.tagline)} By ${esc(p.author)}. <a href="${esc(p.homepage)}">${esc(p.repo)}</a></p>
    ${freshnessLine(f)}
    ${f ? `<p class="muted">${f.stars.toLocaleString()} stars · ${f.forks.toLocaleString()} forks · ${f.openIssues} open issues · ${esc(f.license ?? 'license not detected')}${f.lastRelease ? ` · latest release ${esc(f.lastRelease.tag)} (${esc(dateOnly(f.lastRelease.publishedAt))})` : ''}</p>` : ''}
    <h2>Install</h2>${installBlock(p)}
    ${strong.length ? `<h2>Strongest at</h2><ul class="chips">${strong.map((u) => `<li><a href="#/use/${esc(u.id)}">${esc(u.label)}</a></li>`).join('')}</ul>` : ''}
    <div class="cols">
      <section>
        <h2>Signature skills</h2>
        <p class="note">Not “most used”: nobody publishes usage numbers. These are the skills cited most often in the use cases where this pack rates best.</p>
        ${sig.length ? `<table class="skilltable"><tbody>${sig.map((s) => `<tr><td>${esc(nameOf(p, s.skill))}</td><td>${esc(truncate(descriptionOf(state, id, s.skill), 160))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Appears after the first rating run.</p>'}
      </section>
      <section>
        <h2>Only here</h2>
        <p class="note">Skills with no equivalent in the other three packs. AI judgment, so arguable.</p>
        ${unique.length ? `<table class="skilltable"><tbody>${unique.map((s) => `<tr><td>${esc(nameOf(p, s.skill))}</td><td>${esc(s.reason)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Appears after the first rating run.</p>'}
      </section>
    </div>
    <details><summary>All ${skills.length} skills</summary>
      <table class="skilltable"><tbody>${skills.map((s) => `<tr><td>${esc(nameOf(p, s.name))}</td><td>${esc(truncate(s.description, 200))}</td></tr>`).join('')}</tbody></table>
    </details>`;
}

const truncate = (t, n) => (t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '…');

function notFound() {
  $app.innerHTML = `<p>Page not found. <a href="#/">Back to the comparison</a>.</p>`;
}

// ---------- boot ----------

let state;
function route() {
  if (!state) return;
  const [, kind, id] = location.hash.split('/');
  if (kind === 'use') renderUseCase(state, decodeURIComponent(id ?? ''));
  else if (kind === 'pack') renderPack(state, decodeURIComponent(id ?? ''));
  else renderHome(state);
  window.scrollTo(0, 0);
}

async function boot() {
  try {
    const [packs, uc, skills, fresh, ratings, unique] = await Promise.all([
      getJson('data/packs.json'),
      getJson('data/use-cases.json'),
      getJson('data/skills.json', { optional: true }),
      getJson('data/freshness.json', { optional: true }),
      getJson('data/ratings/latest.json', { optional: true }),
      getJson('data/unique.json', { optional: true }),
    ]);
    state = { packs: packs.packs, groups: uc.groups, useCases: uc.useCases, skills, fresh, ratings, unique };
    route();
  } catch (err) {
    $app.innerHTML = `<div class="banner">Could not load the data: ${esc(err.message)}</div>`;
  }
}
window.addEventListener('hashchange', route);
boot();
