import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { overrideBy, run } from '../src/action.ts';
import type { LabelEvent } from '../src/action.ts';
import { makeRepo } from './helpers/repo.ts';

const L = 'agentgate-approved';
const ev = (login: string, type: string, event = 'labeled'): LabelEvent => ({ event, label: { name: L }, actor: { login, type } });

test('override accepted from a human reviewer', () => {
  assert.deepEqual(overrideBy([ev('piyush97', 'User')], L, 'copilot-swe-agent[bot]'), { accepted: true, reason: 'approval by @piyush97' });
});
test('override rejected for bot, PR author, or later unlabel', () => {
  assert.equal(overrideBy([ev('github-actions[bot]', 'Bot')], L, 'dev').accepted, false);
  assert.equal(overrideBy([ev('dev', 'User')], L, 'dev').accepted, false);
  assert.equal(overrideBy([ev('lead', 'User'), ev('lead', 'User', 'unlabeled')], L, 'dev').reason, 'the label was removed');
});

test('override accepted from the repo owner on their own PR', () => {
  assert.deepEqual(overrideBy([ev('owner', 'User')], L, 'owner', 'owner'), {
    accepted: true,
    reason: 'approval by repo owner @owner',
  });
  assert.equal(overrideBy([ev('dev', 'User')], L, 'dev', 'owner').accepted, false);
});

function env(dir: string, event: unknown): { env: NodeJS.ProcessEnv; summary: string; output: string } {
  const scratch = mkdtempSync(join(tmpdir(), 'agentgate-action-'));
  const eventPath = join(scratch, 'event.json');
  const summary = join(scratch, 'summary.md');
  const output = join(scratch, 'output.txt');
  writeFileSync(eventPath, JSON.stringify(event));
  writeFileSync(summary, '');
  writeFileSync(output, '');
  return {
    env: {
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_OUTPUT: output,
      GITHUB_WORKSPACE: dir,
      GITHUB_API_URL: 'https://api.example.com',
      GITHUB_REPOSITORY: 'o/r',
      'INPUT_CONFIG-PATH': '.agentgate.json',
      'INPUT_GITHUB-TOKEN': 't',
    },
    summary,
    output,
  };
}

const prEvent = (base: string, head: string, labels: string[] = [], author = 'dev') => ({
  pull_request: { number: 1, base: { sha: base }, head: { sha: head }, user: { login: author }, labels: labels.map((name) => ({ name })) },
});

test('run(): non-PR event → 2', async () => {
  const r = makeRepo(); r.write('a', 'a\n'); r.commit('b');
  const { env: e } = env(r.dir, { push: {} });
  assert.equal(await run(e, () => { throw new Error('fetch must not be called'); }), 2);
});

test('run(): blocking PR writes summary, annotations, verdict output', async () => {
  const r = makeRepo(); r.write('a', 'a\n'); const base = r.commit('b');
  r.write('tests/a.test.ts', 'it.skip("y", () => {});\n'); const head = r.commit('h');
  const { env: e, summary, output } = env(r.dir, prEvent(base, head));
  const code = await run(e, () => { throw new Error('fetch must not be called'); });
  assert.equal(code, 1);
  assert.match(readFileSync(summary, 'utf8'), /agentgate: BLOCK/);
  assert.match(readFileSync(output, 'utf8'), /verdict=block/);
});

test('run(): self-applied label keeps block and says why', async () => {
  const r = makeRepo(); r.write('a', 'a\n'); const base = r.commit('b');
  r.write('tests/a.test.ts', 'it.skip("y", () => {});\n'); const head = r.commit('h');
  const { env: e, summary, output } = env(r.dir, { ...prEvent(base, head, [L], 'dev'), action: 'labeled', label: { name: L } });
  const fetchFn = (async () => new Response(JSON.stringify([ev('dev', 'User')]), { status: 200 })) as unknown as typeof fetch;
  const code = await run(e, fetchFn);
  assert.equal(code, 1);
  assert.match(readFileSync(summary, 'utf8'), /Override ignored: applied by the PR author/);
  assert.match(readFileSync(output, 'utf8'), /verdict=block/);
});

test('run(): human override downgrades to warn', async () => {
  const r = makeRepo(); r.write('a', 'a\n'); const base = r.commit('b');
  r.write('tests/a.test.ts', 'it.skip("y", () => {});\n'); const head = r.commit('h');
  const { env: e, summary, output } = env(r.dir, { ...prEvent(base, head, [L], 'bot[bot]'), action: 'labeled', label: { name: L } });
  const fetchFn = (async () => new Response(JSON.stringify([ev('piyush97', 'User')]), { status: 200 })) as unknown as typeof fetch;
  const code = await run(e, fetchFn);
  assert.equal(code, 0);
  assert.match(readFileSync(summary, 'utf8'), /Override applied: approval by @piyush97/);
  assert.match(readFileSync(output, 'utf8'), /verdict=warn/);
});

for (const action of ['synchronize', 'opened', 'reopened', 'unlabeled', 'labeled']) {
  test(`run(): existing approval cannot bypass a ${action} event`, async () => {
    const r = makeRepo(); r.write('a', 'a\n'); const base = r.commit('b');
    r.write('tests/a.test.ts', 'it.skip("y", () => {});\n'); const head = r.commit('h');
    const event = { ...prEvent(base, head, [L]), action, label: { name: 'unrelated-label' } };
    const { env: e, summary, output } = env(r.dir, event);
    let calls = 0;
    const fetchFn = (async () => { calls++; return Response.json([ev('lead', 'User')]); }) as typeof fetch;
    assert.equal(await run(e, fetchFn), 1);
    assert.match(readFileSync(summary, 'utf8'), /Override ignored:/);
    assert.match(readFileSync(output, 'utf8'), /verdict=block/);
    assert.equal(calls, 0);
  });
}

for (const failure of ['HTTP', 'network', 'invalid JSON', 'invalid events', 'off-host pagination', 'pagination limit']) {
  test(`run(): ${failure} cannot approve a blocking PR`, async () => {
    const r = makeRepo(); r.write('a', 'a\n'); const base = r.commit('b');
    r.write('tests/a.test.ts', 'it.skip("y", () => {});\n'); const head = r.commit('h');
    const { env: e, summary, output } = env(r.dir, { ...prEvent(base, head, [L]), action: 'labeled', label: { name: L } });
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      if (failure === 'HTTP') return new Response('', { status: 503 });
      if (failure === 'network') throw new Error('network unavailable');
      if (failure === 'invalid JSON') return new Response('{');
      if (failure === 'invalid events') return Response.json({ message: 'unexpected payload' });
      const next = failure === 'off-host pagination' ? 'https://untrusted.example/events' : `${e.GITHUB_API_URL}/repos/o/r/issues/1/events?page=${calls + 1}`;
      return Response.json([ev('lead', 'User')], { headers: { link: `<${next}>; rel="next"` } });
    }) as typeof fetch;
    assert.equal(await run(e, fetchFn), 1);
    assert.match(readFileSync(summary, 'utf8'), /Override ignored: could not read label events/);
    assert.match(readFileSync(output, 'utf8'), /verdict=block/);
    assert.equal(calls, failure === 'pagination limit' ? 10 : 1);
  });
}

test('override rejects incomplete actor data', () => {
  assert.equal(overrideBy([{ event: 'labeled', label: { name: L }, actor: { type: 'User' } } as LabelEvent], L, 'dev').accepted, false);
});

for (const failure of ['missing event', 'invalid event JSON', 'GITHUB_STEP_SUMMARY', 'GITHUB_OUTPUT']) {
  test(`run(): ${failure} is an environment error with exit 2`, async () => {
    const r = makeRepo(); r.write('a', 'a\n'); const base = r.commit('b');
    const { env: e, summary } = env(r.dir, prEvent(base, base));
    if (failure === 'missing event') e.GITHUB_EVENT_PATH += '.missing';
    else if (failure === 'invalid event JSON') writeFileSync(e.GITHUB_EVENT_PATH!, '{');
    else e[failure] = join(summary, 'not-a-directory');
    assert.equal(await run(e, () => { throw new Error('fetch must not be called'); }), 2);
  });
}

test('run(): jumps to rel="last" page on busy PRs and honors human override', async () => {
  const r = makeRepo(); r.write('a', 'a\n'); const base = r.commit('b');
  r.write('tests/a.test.ts', `it.${'skip'}("y", () => {});\n`); const head = r.commit('h');
  const { env: e, summary, output } = env(r.dir, { ...prEvent(base, head, [L], 'bot[bot]'), action: 'labeled', label: { name: L } });
  const visited: string[] = [];
  const fetchFn = (async (url: string) => {
    visited.push(url);
    if (visited.length === 1) {
      return Response.json([], {
        headers: {
          link: `<${e.GITHUB_API_URL}/repos/o/r/issues/1/events?per_page=100&page=2>; rel="next", <${e.GITHUB_API_URL}/repos/o/r/issues/1/events?per_page=100&page=25>; rel="last"`,
        },
      });
    }
    return Response.json([ev('piyush97', 'User')]);
  }) as unknown as typeof fetch;

  const code = await run(e, fetchFn);
  assert.equal(code, 0);
  assert.equal(visited.length, 2);
  assert.match(visited[1]!, /page=25$/);
  assert.match(readFileSync(summary, 'utf8'), /Override applied: approval by @piyush97/);
  assert.match(readFileSync(output, 'utf8'), /verdict=warn/);
});

test('run(): off-host rel="last" or rel="prev" fails closed', async () => {
  const r = makeRepo(); r.write('a', 'a\n'); const base = r.commit('b');
  r.write('tests/a.test.ts', `it.${'skip'}("y", () => {});\n`); const head = r.commit('h');
  const { env: e, summary, output } = env(r.dir, { ...prEvent(base, head, [L]), action: 'labeled', label: { name: L } });
  const fetchFn = (async () =>
    Response.json([], {
      headers: { link: '<https://evil.example/events?page=25>; rel="last"' },
    })) as unknown as typeof fetch;

  assert.equal(await run(e, fetchFn), 1);
  assert.match(readFileSync(summary, 'utf8'), /unsafe pagination URL/);
  assert.match(readFileSync(output, 'utf8'), /verdict=block/);
});
