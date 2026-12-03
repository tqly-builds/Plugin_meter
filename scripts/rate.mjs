// Biweekly AI job: asks an OpenRouter model to rate every pack on every use case.
// Needs OPENROUTER_API_KEY (secret) and OPENROUTER_MODEL (repo variable). Run scripts/fetch-skills.mjs first.
import path from 'node:path';
import { DATA, loadConfig, readJson, writeJson } from './lib.mjs';
import { runPipeline } from './rating-core.mjs';

const key = process.env.OPENROUTER_API_KEY;
const model = process.env.OPENROUTER_MODEL;
const maxCost = Number(process.env.MAX_COST_USD || 5);
const runs = Number(process.env.RATING_RUNS || 2);
if (!key) throw new Error('OPENROUTER_API_KEY is not set (add it as a GitHub Actions secret).');
if (!model) throw new Error('OPENROUTER_MODEL is not set (add it as a GitHub Actions repository variable, e.g. an id from openrouter.ai/models).');

let spent = 0;
let costKnown = true;
async function callModel(messages) {
  if (spent >= maxCost) throw new Error(`cost cap reached: $${spent.toFixed(4)} spent of $${maxCost}`);
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'X-Title': 'plugin-meter',
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0,
      max_tokens: 16000,
      response_format: { type: 'json_object' },
      usage: { include: true },
    }),
  });
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  const text = body.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text) throw new Error(`OpenRouter returned no content: ${JSON.stringify(body).slice(0, 300)}`);
  if (typeof body.usage?.cost === 'number') spent += body.usage.cost;
  else costKnown = false;
  return { text };
}

const { packs, useCases } = loadConfig();
const skills = readJson(path.join(DATA, 'skills.json'));
const skillsByPack = Object.fromEntries(packs.map((p) => [p.id, skills.packs[p.id].skills]));
const latestPath = path.join(DATA, 'ratings', 'latest.json');
const previous = readJson(latestPath, null);

console.log(`rating ${packs.length} packs x ${useCases.length} use cases with ${model} (${runs} runs, cap $${maxCost})`);
const result = await runPipeline({ callModel, packs, useCases, skillsByPack, previous, runs });

const ratedAt = new Date().toISOString();
const latest = {
  ratedAt,
  model,
  runs,
  costUsd: costKnown ? Number(spent.toFixed(4)) : null,
  packCommits: Object.fromEntries(packs.map((p) => [p.id, skills.packs[p.id].commit])),
  ratings: result.ratings,
  changes: result.changes,
  signature: result.signature,
  suggestedUseCases: result.suggestedUseCases,
};
// Only written after every call succeeded, so a failed run never leaves partial data behind.
writeJson(latestPath, latest);
writeJson(path.join(DATA, 'ratings', 'history', `${ratedAt.slice(0, 10)}.json`), latest);
writeJson(path.join(DATA, 'unique.json'), { ratedAt, packs: result.unique });
console.log(`done: ${result.changes.length} cells changed, cost ${costKnown ? '$' + spent.toFixed(4) : 'unknown'}`);
