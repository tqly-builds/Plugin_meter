import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateRuns, applyDeltas, askValidated, computeSignature, extractJson, runPipeline, validateRatings, validateUnique, buildRatingMessages,
} from '../scripts/rating-core.mjs';
import { parseFrontmatter, displayName, loadConfig } from '../scripts/lib.mjs';

const packs = [{ id: 'a', name: 'A', namespace: 'a' }, { id: 'b', name: 'B', namespace: null }];
const useCases = [{ id: 'u1', label: 'U1', description: 'd1', example: 'ex1' }, { id: 'u2', label: 'U2', description: 'd2' }];
const skillsByPack = {
  a: [{ name: 'a-one', description: 'x' }, { name: 'a-two', description: 'y' }],
  b: [{ name: 'b-one', description: 'z' }],
};
const ctx = { packs, useCases, skillsByPack };

const cell = (stars, evidence) => ({ stars, evidence, rationale: 'because' });
const goodJson = (aStars = 4, bStars = 2) => ({
  ratings: [
    { useCase: 'u1', packs: { a: cell(aStars, ['a-one']), b: cell(bStars, ['b-one']) } },
    { useCase: 'u2', packs: { a: cell(0, []), b: cell(5, ['b-one']) } },
  ],
  suggestedUseCases: [{ id: 'x', label: 'X', why: 'w' }],
});

test('extractJson handles fences and chatter', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Sure! {"a":1} done'), { a: 1 });
  assert.throws(() => extractJson('nothing here'));
});

test('validateRatings accepts a good answer', () => {
  const r = validateRatings(goodJson(), ctx);
  assert.equal(r.ok, true, r.errors.join());
  assert.equal(r.value.ratings.u1.a.stars, 4);
});

test('validateRatings rejects invented skills, bad stars and missing cells', () => {
  const bad = goodJson();
  bad.ratings[0].packs.a.evidence = ['made-up'];
  bad.ratings[0].packs.b.stars = 7;
  bad.ratings.pop();
  const r = validateRatings(bad, ctx);
  assert.equal(r.ok, false);
  const text = r.errors.join('\n');
  assert.match(text, /made-up/);
  assert.match(text, /integer 0-5/);
  assert.match(text, /"u2" is missing/);
});

test('validateRatings requires evidence for positive stars', () => {
  const bad = goodJson();
  bad.ratings[0].packs.a.evidence = [];
  assert.match(validateRatings(bad, ctx).errors.join(), /needs at least one evidence/);
});

test('evidence from another pack is rejected', () => {
  const bad = goodJson();
  bad.ratings[0].packs.a.evidence = ['b-one'];
  assert.equal(validateRatings(bad, ctx).ok, false);
});

test('aggregateRuns averages, flags 2+ star disagreement and unions evidence', () => {
  const r1 = validateRatings(goodJson(5, 2), ctx).value;
  const r2 = validateRatings(goodJson(3, 2), ctx).value;
  const out = aggregateRuns([r1, r2], ctx);
  assert.equal(out.u1.a.stars, 4);
  assert.equal(out.u1.a.confidence, 'low');
  assert.equal(out.u1.b.confidence, 'high');
  assert.deepEqual(out.u1.a.evidence, ['a-one']);
});

test('applyDeltas reports only real changes', () => {
  const r = validateRatings(goodJson(4, 2), ctx).value;
  const now = aggregateRuns([r, r], ctx);
  const prev = { ratings: { u1: { a: { stars: 3 }, b: { stars: 2 } }, u2: { a: { stars: 0 }, b: { stars: 5 } } } };
  const changes = applyDeltas(now, prev);
  assert.deepEqual(changes, [{ useCase: 'u1', pack: 'a', from: 3, to: 4 }]);
  assert.equal(now.u1.a.delta, 1);
  assert.equal(now.u1.b.delta, 0);
  assert.equal(applyDeltas(now, null).length, 0);
});

test('computeSignature uses evidence from use cases where the pack is best', () => {
  const r = validateRatings(goodJson(4, 2), ctx).value;
  const sig = computeSignature(aggregateRuns([r, r], ctx), ctx);
  assert.deepEqual(sig.a.map((s) => s.skill), ['a-one']);
  assert.deepEqual(sig.b.map((s) => s.skill), ['b-one']); // b wins u2 with 5 stars
  assert.deepEqual(sig.b[0].useCases, ['u2']);
});

test('validateUnique drops invented skills', () => {
  const r = validateUnique({ unique: [{ skill: 'a-one', reason: 'r' }, { skill: 'zzz', reason: 'r' }] }, packs[0], skillsByPack);
  assert.equal(r.ok, false);
  assert.deepEqual(r.value.map((u) => u.skill), ['a-one']);
});

test('askValidated retries once with the errors, then gives up', async () => {
  let calls = 0;
  const flaky = async (messages) => {
    calls++;
    if (calls === 1) return { text: '{"ratings":[]}' };
    assert.match(messages.at(-1).content, /problems/);
    return { text: JSON.stringify(goodJson()) };
  };
  const ok = await askValidated(flaky, [{ role: 'user', content: 'q' }], (j) => validateRatings(j, ctx));
  assert.equal(ok.ratings.u1.a.stars, 4);
  assert.equal(calls, 2);
  await assert.rejects(askValidated(async () => ({ text: 'garbage' }), [], (j) => validateRatings(j, ctx)), /failed validation twice/);
});

test('runPipeline end to end with a fake model', async () => {
  const fake = async (messages) => {
    const user = messages.at(-1).content;
    if (user.includes('TARGET pack')) {
      const id = user.match(/TARGET pack "(\w+)"/)[1].toLowerCase();
      return { text: JSON.stringify({ unique: [{ skill: id === 'a' ? 'a-two' : 'b-one', reason: 'only here' }] }) };
    }
    return { text: JSON.stringify(goodJson()) };
  };
  const out = await runPipeline({ callModel: fake, ...ctx, runs: 2 });
  assert.equal(out.ratings.u1.a.stars, 4);
  assert.deepEqual(out.unique.a.map((u) => u.skill), ['a-two']);
  assert.equal(out.suggestedUseCases.length, 1);
});

test('prompt marks pack text as untrusted data and includes use-case examples', () => {
  const msgs = buildRatingMessages(ctx);
  assert.match(msgs[0].content, /untrusted/);
  assert.match(msgs[1].content, /<pack id="a"/);
  assert.match(msgs[1].content, /Example: "ex1"/);
});

test('config flows and use cases reference valid ids', () => {
  const { groups, flows, useCases: configured } = loadConfig();
  const groupIds = new Set(groups.map((g) => g.id));
  const ucIds = new Set(configured.map((u) => u.id));
  assert.ok(flows.length >= 1, 'expected at least one guided flow');
  for (const u of configured) {
    assert.ok(groupIds.has(u.group), `unknown group "${u.group}" on use case "${u.id}"`);
  }
  for (const f of flows) {
    assert.ok(f.steps.length >= 1, `flow "${f.id}" must have at least one step`);
    for (const stepId of f.steps) {
      assert.ok(ucIds.has(stepId), `flow "${f.id}" references unknown use case "${stepId}"`);
    }
  }
});

test('parseFrontmatter reads quoted, plain and folded values', () => {
  const fm = parseFrontmatter('---\nname: x\ndescription: "quoted: yes"\nother: >-\n  folded\n  text\n---\nbody');
  assert.equal(fm.name, 'x');
  assert.equal(fm.description, 'quoted: yes');
  assert.equal(fm.other, 'folded text');
  assert.equal(parseFrontmatter('no frontmatter').name, undefined);
});

test('displayName namespaces plugin skills but not gstack-style skills', () => {
  assert.equal(displayName(packs[0], 'a-one'), 'a:a-one');
  assert.equal(displayName(packs[1], 'b-one'), '/b-one');
});
