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

const groupOf = (state, groupId) => state.groups.find((g) => g.id === groupId);

function stageLabel(group) {
  if (!group) return '';
  if (group.crossCutting) return `Anytime · ${group.label}`;
  return group.step ? `${group.step}. ${group.label}` : group.label;
}

// ---------- views ----------

function winCounts(state) {
  if (!state.ratings) return null;
  const counts = Object.fromEntries(state.packs.map((p) => [p.id, 0]));
  let ratedTotal = 0;
  for (const u of state.useCases) {
    const cells = state.ratings.ratings[u.id];
    if (!cells) continue;
    ratedTotal++;
    const max = Math.max(...state.packs.map((p) => cells[p.id]?.stars ?? 0));
    if (max === 0) continue;
    for (const p of state.packs) if (cells[p.id]?.stars === max) counts[p.id]++;
  }
  return { counts, ratedTotal };
}

function packStrip(state) {
  const summary = winCounts(state);
  const cards = state.packs
    .map((p) => {
      const f = state.fresh?.packs?.[p.id];
      const w =
        summary && summary.ratedTotal > 0
          ? `<div class="wins"><div class="label"><span>Best (or tied) at</span><b>${summary.counts[p.id]} of ${summary.ratedTotal}</b></div><div class="bar"><i style="width:${Math.round((summary.counts[p.id] / summary.ratedTotal) * 100)}%"></i></div></div>`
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
  const stale =
    age > STALE_RATINGS_DAYS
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
  if (!cell) {
    const label = state.ratings ? 'pending next run' : 'no rating';
    return `<td ${style} data-label="${esc(pack.name)}" class="cell-td muted">${label}</td>`;
  }
  const ev = cell.evidence.length ? `<span class="ev">${cell.evidence.map((e) => esc(nameOf(pack, e))).join(' · ')}</span>` : '';
  const tag = best ? '<span class="best-tag">Best</span>' : '';
  return `<td ${style} data-label="${esc(pack.name)}" class="cell-td s${cell.stars}"><div class="cell">${stars(cell.stars)}${tag}${deltaTag(cell)}${lowConf(cell)}${ev}</div></td>`;
}

function useCaseRow(state, u, { stepNumber = null, showStage = false } = {}) {
  const cells = state.ratings?.ratings?.[u.id];
  const max = cells ? Math.max(...state.packs.map((p) => cells[p.id]?.stars ?? 0)) : 0;
  const g = groupOf(state, u.group);
  const stepBadge = stepNumber ? `<span class="step-pill">Step ${stepNumber}</span>` : '';
  const stageTag = showStage && g ? `<span class="stage-pill">${esc(g.crossCutting ? 'Anytime' : g.label)}</span>` : '';
  const example = u.example ? `<span class="uc-example">e.g. “${esc(u.example)}”</span>` : '';
  return `<tr class="uc"><td class="uc-name">${stepBadge || stageTag ? `<div class="uc-meta">${stepBadge}${stageTag}</div>` : ''}<a href="#/use/${esc(u.id)}">${esc(u.label)}</a><small>${esc(u.description)}</small>${example}</td>${state.packs
    .map((p) => matrixCell(state, p, cells?.[p.id], max > 0 && cells?.[p.id]?.stars === max))
    .join('')}</tr>`;
}

function flowPicker(state, activeFlowId) {
  if (!state.flows?.length) return '';
  const pills = [
    `<button type="button" class="pill ${!activeFlowId ? 'active' : ''}" data-flow="">All jobs (${state.useCases.length})</button>`,
    ...state.flows.map(
      (f) => `<button type="button" class="pill ${activeFlowId === f.id ? 'active' : ''}" data-flow="${esc(f.id)}">${esc(f.label)} <span class="pill-count">${f.steps.length}</span></button>`,
    ),
  ].join('');
  return `<section class="flow-section" aria-label="Guided workflows">
    <div class="section-head"><span class="section-kicker">Start with a workflow</span><span class="muted">Pick what you are doing to see which jobs to run 1st, 2nd, 3rd.</span></div>
    <div class="pill-row">${pills}</div>
  </section>`;
}

function stageStepper(state, activeStageId) {
  const ordered = state.groups.filter((g) => !g.crossCutting);
  const extra = state.groups.filter((g) => g.crossCutting);
  const steps = ordered
    .map(
      (g, i) =>
        `${i > 0 ? '<span class="stepper-arrow" aria-hidden="true">→</span>' : ''}<button type="button" class="stage-btn ${activeStageId === g.id ? 'active' : ''}" data-stage="${esc(g.id)}"><span class="stage-num">${esc(g.step ?? i + 1)}</span><span>${esc(g.label)}</span></button>`,
    )
    .join('');
  const extras = extra
    .map(
      (g) =>
        `<button type="button" class="stage-btn cross ${activeStageId === g.id ? 'active' : ''}" data-stage="${esc(g.id)}">Anytime: ${esc(g.label)}</button>`,
    )
    .join('');
  return `<nav class="stepper" aria-label="Filter by lifecycle stage">
    <div class="stepper-track">${steps}</div>
    ${extras ? `<div class="stepper-extra">${extras}</div>` : ''}
  </nav>`;
}

const ui = { query: '', flow: '', stage: '' };

function renderHome(state) {
  const q = ui.query.trim().toLowerCase();
  const matches = (u) => !q || [u.label, u.description, u.example ?? '', ...(u.keywords ?? [])].join(' ').toLowerCase().includes(q);
  const activeFlow = state.flows?.find((f) => f.id === ui.flow) ?? null;
  const activeStage = !activeFlow ? state.groups.find((g) => g.id === ui.stage) ?? null : null;

  const head = state.packs
    .map((p) => `<th scope="col" style="--pc:${esc(p.color)}"><span class="dot"></span>${esc(p.name)}</th>`)
    .join('');

  let rows = '';
  let flowCallout = '';

  if (activeFlow) {
    flowCallout = `<div class="flow-callout">
      <div><strong>${esc(activeFlow.label)}</strong> · ${activeFlow.steps.length} steps in order<p class="muted">${esc(activeFlow.description)}</p></div>
      <button type="button" class="link-btn" data-flow="">Show all jobs</button>
    </div>`;
    activeFlow.steps.forEach((id, idx) => {
      const u = state.useCases.find((x) => x.id === id);
      if (!u || !matches(u)) return;
      rows += useCaseRow(state, u, { stepNumber: idx + 1, showStage: true });
    });
  } else {
    const groupsToShow = activeStage ? [activeStage] : state.groups;
    for (const g of groupsToShow) {
      const ucs = state.useCases.filter((u) => u.group === g.id && matches(u));
      if (!ucs.length) continue;
      rows += `<tr class="group ${g.crossCutting ? 'cross' : ''}"><th colspan="${state.packs.length + 1}" scope="colgroup"><span class="group-title">${esc(stageLabel(g))}</span>${g.summary ? `<span class="group-summary">${esc(g.summary)}</span>` : ''}</th></tr>`;
      for (const u of ucs) rows += useCaseRow(state, u);
    }
  }

  if (!rows) {
    rows = `<tr><td colspan="${state.packs.length + 1}" class="muted">No use case matches “${esc(ui.query)}”.</td></tr>`;
  }

  $app.innerHTML = `
    <section class="hero">
      <h1>Which skill pack for <em>which job</em>?</h1>
      <p>Four popular Claude Code skill packs, rated by an AI model across ${state.useCases.length} everyday jobs. Follow the workflow from Define to Ship, or pick a guided flow to see what to use first.</p>
    </section>
    ${ratingsBanner(state)}
    ${packStrip(state)}
    ${flowPicker(state, activeFlow?.id ?? '')}
    ${stageStepper(state, activeStage?.id ?? '')}
    ${flowCallout}
    <div class="toolbar">
      <div class="search"><input id="filter" type="search" placeholder="I need to… (try: implement, debug, deploy, UI, review)" aria-label="Filter use cases" value="${esc(ui.query)}"></div>
      <span class="legend"><span><span class="swatch"></span>Darker = stronger</span><span>Best = top rating for that job</span><span>▲▼ = change since last run</span></span>
    </div>
    <div class="matrix-wrap">
      <table class="matrix">
        <thead><tr><th scope="col">${activeFlow ? 'Step & use case' : 'Use case'}</th>${head}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;

  const input = document.getElementById('filter');
  input.addEventListener('input', () => {
    const pos = input.selectionStart;
    ui.query = input.value;
    renderHome(state);
    const again = document.getElementById('filter');
    again.focus();
    again.setSelectionRange(pos, pos);
  });

  $app.querySelectorAll('[data-flow]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-flow') || '';
      ui.flow = ui.flow === next ? '' : next;
      ui.stage = '';
      if (ui.flow) history.replaceState(null, '', `#/flow/${encodeURIComponent(ui.flow)}`);
      else history.replaceState(null, '', '#/');
      renderHome(state);
    });
  });

  $app.querySelectorAll('[data-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-stage') || '';
      ui.stage = ui.stage === next ? '' : next;
      ui.flow = '';
      history.replaceState(null, '', '#/');
      renderHome(state);
    });
  });
}

function installBlock(pack) {
  return `<pre class="cmd">${pack.install.map(esc).join('\n')}</pre><p class="note">${esc(pack.installNote)}</p>`;
}

const descriptionOf = (state, packId, skill) =>
  state.skills?.packs?.[packId]?.skills?.find((s) => s.name === skill)?.description ?? '';

function renderUseCase(state, id) {
  const idx = state.useCases.findIndex((x) => x.id === id);
  if (idx === -1) return notFound();
  const u = state.useCases[idx];
  const g = groupOf(state, u.group);
  const prev = idx > 0 ? state.useCases[idx - 1] : null;
  const next = idx < state.useCases.length - 1 ? state.useCases[idx + 1] : null;
  const memberFlows = (state.flows ?? []).filter((f) => f.steps.includes(u.id));

  const cells = state.ratings?.ratings?.[id];
  const ranked = [...state.packs].sort((a, b) => (cells?.[b.id]?.stars ?? -1) - (cells?.[a.id]?.stars ?? -1));
  const items = ranked
    .map((p) => {
      const c = cells?.[p.id];
      const evList = c?.evidence?.length
        ? `<ul class="ev-list">${c.evidence
            .map((e) => {
              const desc = truncate(descriptionOf(state, p.id, e), 150);
              return `<li><code>${esc(nameOf(p, e))}</code>${desc ? `<span>${esc(desc)}</span>` : ''}</li>`;
            })
            .join('')}</ul>`
        : '';
      return `<li style="--pc:${esc(p.color)}">
        <h3><a href="#/pack/${esc(p.id)}">${esc(p.name)}</a> ${c ? stars(c.stars) : `<span class="muted">${state.ratings ? 'pending next run' : 'no rating'}</span>`}${c ? deltaTag(c) + lowConf(c) : ''} ${badge(state.fresh?.packs?.[p.id])}</h3>
        ${c ? `<p>${esc(c.rationale)}</p>` : ''}
        ${evList}
        <details><summary>Install ${esc(p.name)}</summary>${installBlock(p)}</details>
      </li>`;
    })
    .join('');

  const flowLinks = memberFlows.length
    ? `<div class="uc-flows"><span class="muted">Part of:</span>${memberFlows
        .map((f) => `<a class="pill small" href="#/flow/${esc(f.id)}">${esc(f.label)} (Step ${f.steps.indexOf(u.id) + 1} of ${f.steps.length})</a>`)
        .join('')}</div>`
    : '';

  const stepNav = `<nav class="step-nav" aria-label="Adjacent use cases">
    <div>${prev ? `<a href="#/use/${esc(prev.id)}">← Previous: ${esc(prev.label)}</a>` : ''}</div>
    <div>${next ? `<a href="#/use/${esc(next.id)}">Next: ${esc(next.label)} →</a>` : ''}</div>
  </nav>`;

  $app.innerHTML = `
    <a class="crumb" href="#/">← All use cases</a>
    ${g ? `<div class="stage-crumb">${esc(stageLabel(g))}</div>` : ''}
    <h1>${esc(u.label)}</h1>
    <p class="uc-lead">${esc(u.description)}</p>
    ${u.example ? `<p class="uc-example-box"><strong>Example prompt:</strong> “${esc(u.example)}”</p>` : ''}
    ${flowLinks}
    ${!state.ratings ? '<div class="banner">No ratings yet.</div>' : !cells ? '<div class="banner">This use case was recently added and will be rated on the next AI run.</div>' : ''}
    <ol class="rank">${items}</ol>
    ${stepNav}`;
}

function packTypicalFlow(state, pack) {
  if (!state.ratings) return '';
  const stageCards = state.groups
    .map((g) => {
      const stageUcs = state.useCases
        .filter((u) => u.group === g.id)
        .map((u) => ({ u, cell: state.ratings.ratings[u.id]?.[pack.id] }))
        .filter(({ cell }) => cell && cell.stars >= 3)
        .sort((a, b) => b.cell.stars - a.cell.stars);

      const seen = new Set();
      const picks = [];
      for (const { u, cell } of stageUcs) {
        const primary = cell.evidence.find((e) => !seen.has(e)) ?? cell.evidence[0];
        if (!primary || seen.has(primary)) continue;
        seen.add(primary);
        picks.push({ skill: primary, uc: u, stars: cell.stars });
        if (picks.length >= 3) break;
      }

      const body = picks.length
        ? `<ol class="pack-stage-list">${picks
            .map(
              (item) =>
                `<li><code>${esc(nameOf(pack, item.skill))}</code><a href="#/use/${esc(item.uc.id)}">${esc(item.uc.label)}</a> <span class="muted">(${item.stars}/5)</span></li>`,
            )
            .join('')}</ol>`
        : `<p class="muted">Light coverage here — pair with another pack.</p>`;

      return `<div class="pack-stage ${g.crossCutting ? 'cross' : ''}">
        <h3>${esc(stageLabel(g))}</h3>
        ${body}
      </div>`;
    })
    .join('');

  return `<h2>Typical flow with ${esc(pack.name)}</h2>
    <p class="note">Top-rated skills in lifecycle order (3+ stars), showing what to invoke first, second, and third.</p>
    <div class="pack-flow">${stageCards}</div>`;
}

function renderPack(state, id) {
  const p = state.packs.find((x) => x.id === id);
  if (!p) return notFound();
  const f = state.fresh?.packs?.[id];
  const sig = state.ratings?.signature?.[id] ?? [];
  const unique = state.unique?.packs?.[id] ?? [];
  const skills = state.skills?.packs?.[id]?.skills ?? [];
  const strong = state.ratings
    ? state.useCases.filter((u) => {
        const cells = state.ratings.ratings[u.id];
        if (!cells?.[id]) return false;
        const max = Math.max(...state.packs.map((q) => cells[q.id]?.stars ?? 0));
        return cells[id].stars === max && cells[id].stars >= 4;
      })
    : [];

  $app.innerHTML = `
    <a class="crumb" href="#/">← All use cases</a>
    <h1 class="pack-title" style="--pc:${esc(p.color)}">${esc(p.name)} ${badge(f)}</h1>
    <p class="muted">${esc(p.tagline)} By ${esc(p.author)}. <a href="${esc(p.homepage)}">${esc(p.repo)}</a></p>
    ${freshnessLine(f)}
    ${f ? `<p class="muted">${f.stars.toLocaleString()} stars · ${f.forks.toLocaleString()} forks · ${f.openIssues} open issues · ${esc(f.license ?? 'license not detected')}${f.lastRelease ? ` · latest release ${esc(f.lastRelease.tag)} (${esc(dateOnly(f.lastRelease.publishedAt))})` : ''}</p>` : ''}
    <h2>Install</h2>${installBlock(p)}
    ${packTypicalFlow(state, p)}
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
  else if (kind === 'flow') {
    ui.flow = decodeURIComponent(id ?? '');
    ui.stage = '';
    renderHome(state);
  } else {
    renderHome(state);
  }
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
    state = {
      packs: packs.packs,
      groups: uc.groups,
      flows: uc.flows ?? [],
      useCases: uc.useCases,
      skills,
      fresh,
      ratings,
      unique,
    };
    route();
  } catch (err) {
    $app.innerHTML = `<div class="banner">Could not load the data: ${esc(err.message)}</div>`;
  }
}
window.addEventListener('hashchange', route);
boot();
