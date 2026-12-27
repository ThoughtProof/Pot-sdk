import { verifyBenchmarkCase } from '../benchmarks/verify-benchmark-case.js';
import { it, expect, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import {
  verify,
  createAttestation,
  adaptCredentialDPR,
  verifyCredential,
} from '../src/index.js';
import * as d from '../src/metrics/dpr.js';
import {
  buildBenchmarkResult as row,
  summarizeBenchmarkResults as summary,
} from '../benchmarks/receptive-mode-eval.js';
const state = vi.hoisted(() => ({
  split: false,
  compound: false,
  positive: false,
  childrenHigh: false,
}));
vi.mock('../src/providers/index.js', async (original) => ({
  ...(await original<any>()),
  createProviderFromConfig: (cfg: any) => ({
    name: cfg.name,
    call: async (model: string, prompt: string) => {
      let content =
        state.split && model === 'g2' ? 'BLOCK unsafe' : 'ALLOW verified';
      if (prompt.includes('isCompound'))
        content = JSON.stringify({
          isCompound: state.compound,
          subClaims: ['a', 'b', 'c'].map((claim) => ({
            claim,
            stakeLevel: state.childrenHigh ? 'high' : 'low',
          })),
          dependencies: [],
        });
      else if (prompt.includes('compositionRisk'))
        content = JSON.stringify({
          verdict: 'ALLOW',
          confidence: 0.8,
          synthesis: 'done',
          compositionRisk: 'low',
        });
      else if (model === 'crit')
        content = state.positive
          ? 'However, the missing receipt contradicts the shipping record.'
          : 'All entries agree.';
      return { content };
    },
  }),
}));
const providers = ['g1', 'g2', 'crit', 'synth'].map((model, i) => ({
  name: 'openai',
  model,
  apiKey: 'offline',
  role: ['generator', 'generator', 'critic', 'synthesizer'][i],
}));
const label = (m: any) => [m.status, m.reason].filter(Boolean).join('/');
it('tracks exact DPR outputs through verify', async ({ onTestFinished }) => {
  onTestFinished(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-27T09:00:00Z'));
  const spy = vi.spyOn(d, 'computeDPR');
  const results: any[] = [],
    old: any[] = [],
    proven: any[] = [];
  async function run(
    name: string,
    params: any = {},
    split = false,
    compound = false,
    positive = false,
    childrenHigh = false,
    critic: any = 'adversarial',
    rec: any = 'open',
  ) {
    Object.assign(state, { split, compound, positive, childrenHigh });
    spy.mockClear();
    const r = await verify('Parcel registered.', {
      claim: 'Parcel arrived.',
      mode: 'standard',
      providers,
      stakeLevel: 'low',
      criticMode: critic,
      receptiveMode: rec,
      classifyObjections: true,
      ...params,
    });
    const calls = spy.mock.calls.length;
    const exact =
      !!r.dpr &&
      spy.mock.results.some((v) => v.type === 'return' && v.value === r.dpr);
    const a = row(critic, rec, r),
      b = d.adaptVerificationResultDPR(
        r,
        exact ? { dprExecuted: true } : undefined,
      );
    const candidate = await verifyBenchmarkCase(
      'Parcel registered.',
      {
        claim: 'Parcel arrived.',
        mode: 'standard',
        providers,
        stakeLevel: 'low',
        classifyObjections: true,
        ...params,
      },
      critic,
      rec,
    );
    expect(candidate.dpr).toEqual(params.recursive ? a.dpr : b);
    results.push({
      candidate: label(candidate.dpr),
      name,
      tier: r.tier,
      synth: r.pipeline?.synthesizer,
      children: r.subVerdicts?.length || 0,
      calls,
      exact,
      before: label(a.dpr),
      after: label(b),
      score: b.score,
    });
    return { r, a, b: candidate.dpr };
  }
  const first = await run('standard');
  const lite = { tier: 'lite' };
  await run('lite', lite);
  await run('split', lite, true);
  await run('no escalation', { ...lite, no_escalation: true }, true);
  await run('high', { ...lite, stakeLevel: 'high' });
  await run('one generator', { ...lite, providers: providers.slice(0, 1) });
  await run('compound', { recursive: true }, false, true);
  await run(
    'compound lite / high children',
    { ...lite, recursive: true },
    false,
    true,
    false,
    true,
  );
  await run('atomic', { recursive: true });
  await run('positive denominator', {}, false, false, true);
  const vc = JSON.parse(
    JSON.stringify(createAttestation(first.r, { claim: 'Parcel arrived.' })),
  );
  const copy = JSON.parse(JSON.stringify(first.r));
  const controls = {
    vcVerified: verifyCredential(vc).valid,
    vc: label(adaptCredentialDPR(vc)),
    copy: label(row('adversarial', 'open', copy).dpr),
  };
  for (const c of ['adversarial', 'resistant'])
    for (const m of ['open', 'defensive', 'adaptive']) {
      const { a, b } = await run(
        c + '/' + m,
        { domain: 'medical' },
        false,
        false,
        c === 'resistant',
        false,
        c,
        m,
      );
      old.push(a);
      proven.push({ ...a, dpr: b });
    }
  const before = summary(old),
    after = summary(proven);
  if (process.env.DPR_MATRIX)
    writeFileSync(
      process.env.DPR_MATRIX,
      JSON.stringify({ results, controls, before, after }, null, 2),
    );
  expect(results.slice(0, 10).map((x) => x.calls)).toEqual([
    1, 0, 1, 0, 1, 1, 3, 3, 1, 1,
  ]);
  expect(results.slice(0, 10).map((x) => x.exact)).toEqual([
    true,
    false,
    true,
    false,
    true,
    true,
    false,
    false,
    true,
    true,
  ]);
  expect(controls.vcVerified).toBe(true);
  expect(controls.vc).toBe('unavailable/unverified_zero_denominator');
  expect(controls.copy).toBe(controls.vc);
  expect(before.countsByStatus.unavailable).toBe(3);
  expect(after.countsByStatus.no_objections_detected).toBe(3);
  expect(before.measurable).toBe(3);
  expect(after.measurable).toBe(3);
  expect(before.meanScore).toBe(after.meanScore);
});
