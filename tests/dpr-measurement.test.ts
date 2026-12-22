import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

import {
  computeDPR,
  computeDPRMeasurement,
  adaptDPRResult,
  adaptVerificationResultDPR,
  adaptCredentialDPR,
  canonicalizeJcs,
  DIGEST_ALG_JCS,
  summarizeDPRMeasurements,
  formatDPRScore,
  DPR_MEASUREMENT_VERSION,
  DPR_HEURISTIC_ID,
  createAttestation,
  verifyCredential,
  buildEvidence,
  verify,
} from '../src/index.js';
import type {
  DPRResult as IndexDPRResult,
  DPRMeasurement,
  VerificationResult,
  TPVerificationCredential,
} from '../src/index.js';
import type { DPRResult as TypesDPRResult } from '../src/types.js';
import type { DPRResult as MetricsDPRResult } from '../src/metrics/dpr.js';
import {
  formatBenchmarkSummary,
  buildBenchmarkResult,
  summarizeBenchmarkResults,
  formatBenchmarkRow,
} from '../benchmarks/receptive-mode-eval.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const legacyVcFixture: TPVerificationCredential = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'legacy-vc-rc2.json'), 'utf8'),
);

const FIVE_OBJECTIONS = [
  'The bridge is incorrect.',
  'The crossing is wrong.',
  'The settlement is misleading.',
  'The response is unverified.',
  'The statistics are questionable.',
];

describe('DPR measurement API (empty denominator & compatibility)', () => {
  it('rejects malformed optional keywords without returning them as diagnostics', () => {
    for (const total of [0, 1]) {
      const valid = { score: 1, total_objections: total, preserved: total, false_consensus: false };
      for (const keywords of ['unexpected', ['valid', 42], null]) {
        const result = adaptDPRResult({ ...valid, objection_keywords: keywords as unknown as string[] }, { executed: true });
        expect(result).toMatchObject({ status: 'unavailable', reason: 'contradictory_input', score: null });
        expect(result).not.toHaveProperty('objection_keywords');
      }
      for (const input of [valid, { ...valid, objection_keywords: [] }]) {
        expect(adaptDPRResult(input, { executed: true }).status).toBe(total ? 'measured' : 'no_objections_detected');
      }
    }
  });

  it('rejects invalid benchmark counts even when the totals balance', () => {
    for (const n of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => summarizeBenchmarkResults([], { planned: n, failed: n })).toThrow();
    }
    expect(summarizeBenchmarkResults([], { planned: 0, failed: 0 }).completed).toBe(0);
  });
  it('1. empty critique and critiques without English markers yield legacy score 1 (denom 0) and new no_objections_detected (score null)', () => {
    const cases = [
      '',
      'Die Zufahrt ist blockiert.',
      'The road is closed to nurses.',
    ];

    for (const critique of cases) {
      const legacy = computeDPR(critique, 'The proposal proceeds as planned.', true);
      expect(legacy.score).toBe(1);
      expect(legacy.total_objections).toBe(0);
      expect(legacy.preserved).toBe(0);
      expect(legacy.false_consensus).toBe(false);

      const m = computeDPRMeasurement(critique, 'The proposal proceeds as planned.', true);
      expect(m.version).toBe(DPR_MEASUREMENT_VERSION);
      expect(m.heuristic).toBe(DPR_HEURISTIC_ID);
      expect(m.status).toBe('no_objections_detected');
      expect(m.score).toBeNull();
      if (m.status === 'no_objections_detected') {
        expect(m.total_objections).toBe(0);
        expect(m.preserved).toBe(0);
        expect(m.false_consensus).toBe(false);
      }
    }
  });

  it('2. single detected objection missed in synthesis yields real measured score 0 and no false_consensus alarm', () => {
    const critique = 'The closure fails to preserve access for nursing staff.';
    const synthesis = 'The majority supports the proposal.';

    const legacy = computeDPR(critique, synthesis, true);
    expect(legacy.total_objections).toBe(1);
    expect(legacy.preserved).toBe(0);
    expect(legacy.score).toBe(0);
    expect(legacy.false_consensus).toBe(false);

    const m = computeDPRMeasurement(critique, synthesis, true);
    expect(m.status).toBe('measured');
    expect(m.score).toBe(0);
    if (m.status === 'measured') {
      expect(m.total_objections).toBe(1);
      expect(m.preserved).toBe(0);
      expect(m.false_consensus).toBe(false);
    }
  });

  it('3. single detected objection preserved verbatim yields real measured score 1', () => {
    const critique = 'The closure fails to preserve access for nursing staff.';
    const synthesis = 'The closure fails to preserve access for nursing staff.';

    const m = computeDPRMeasurement(critique, synthesis, true);
    expect(m.status).toBe('measured');
    expect(m.score).toBe(1);
    if (m.status === 'measured') {
      expect(m.total_objections).toBe(1);
      expect(m.preserved).toBe(1);
      expect(m.false_consensus).toBe(false);
    }
  });

  it('4. documents D22 polarity blindness as a known limitation of english_keyword_v1 without special-casing', () => {
    const critique = 'The closure fails to preserve access for nursing staff.';
    const invertedSynthesis = 'The closure preserves access for nursing staff.';

    const m = computeDPRMeasurement(critique, invertedSynthesis, true);
    expect(m.heuristic).toBe('english_keyword_v1');
    expect(m.status).toBe('measured');
    // Known limitation: word-overlap heuristic matches shared keywords despite polarity reversal.
    expect(m.score).toBe(1);
    if (m.status === 'measured') {
      expect(m.total_objections).toBe(1);
      expect(m.preserved).toBe(1);
    }
  });

  it('5. false_consensus boundary: 0/2 triggers only with sasWarning=true; exact 2/5 (0.4) does not trigger', () => {
    const twoCritique = FIVE_OBJECTIONS.slice(0, 2).join('\n');

    const zeroOfTwoWarn = computeDPRMeasurement(twoCritique, 'No comment.', true);
    expect(zeroOfTwoWarn.status).toBe('measured');
    expect(zeroOfTwoWarn.score).toBe(0);
    if (zeroOfTwoWarn.status === 'measured') {
      expect(zeroOfTwoWarn.total_objections).toBe(2);
      expect(zeroOfTwoWarn.preserved).toBe(0);
      expect(zeroOfTwoWarn.false_consensus).toBe(true);
    }

    const zeroOfTwoNoWarn = computeDPRMeasurement(twoCritique, 'No comment.', false);
    expect(zeroOfTwoNoWarn.status).toBe('measured');
    expect(zeroOfTwoNoWarn.score).toBe(0);
    if (zeroOfTwoNoWarn.status === 'measured') {
      expect(zeroOfTwoNoWarn.total_objections).toBe(2);
      expect(zeroOfTwoNoWarn.preserved).toBe(0);
      expect(zeroOfTwoNoWarn.false_consensus).toBe(false);
    }

    const fiveCritique = FIVE_OBJECTIONS.join('\n');
    const twoPreservedSynth = FIVE_OBJECTIONS.slice(0, 2).join(' ');
    const twoOfFiveWarn = computeDPRMeasurement(fiveCritique, twoPreservedSynth, true);
    expect(twoOfFiveWarn.status).toBe('measured');
    expect(twoOfFiveWarn.score).toBe(0.4);
    if (twoOfFiveWarn.status === 'measured') {
      expect(twoOfFiveWarn.total_objections).toBe(5);
      expect(twoOfFiveWarn.preserved).toBe(2);
      expect(twoOfFiveWarn.false_consensus).toBe(false);
    }
  });

  it('6. handles missing result, explicitly skipped run, legacy VC default, unverified denom-0, and contradictory inputs', () => {
    // Missing result without run proof -> unavailable (NOT not_run)
    const missing = adaptDPRResult(undefined);
    expect(missing.status).toBe('unavailable');
    expect(missing.score).toBeNull();
    if (missing.status === 'unavailable') {
      expect(missing.reason).toBe('missing_result');
      expect(missing.total_objections).toBeUndefined();
      expect(missing.preserved).toBeUndefined();
    }

    // Explicitly skipped run -> not_run
    const skipped = adaptDPRResult(undefined, { skipped: true, skipReason: 'no_synthesis' });
    expect(skipped.status).toBe('not_run');
    expect(skipped.score).toBeNull();

    // Legacy VC fixture with defaultDpr (score: 0, total_objections: 0) -> verified first, then unavailable/legacy_default
    const rawBefore = JSON.stringify(legacyVcFixture);
    const vcCheck = verifyCredential(legacyVcFixture);
    expect(vcCheck.valid).toBe(true);

    const fromVc = adaptCredentialDPR(legacyVcFixture);
    expect(fromVc.status).toBe('unavailable');
    expect(fromVc.score).toBeNull();
    if (fromVc.status === 'unavailable') {
      expect(fromVc.reason).toBe('legacy_default');
    }
    // Original VC contents and hash must never be mutated
    expect(JSON.stringify(legacyVcFixture)).toBe(rawBefore);

    // Tampered VC must be rejected as unverified_credential
    const tamperedVc: TPVerificationCredential = {
      ...legacyVcFixture,
      result: { ...legacyVcFixture.result, confidence: 0.99 },
    };
    const fromTampered = adaptCredentialDPR(tamperedVc);
    expect(fromTampered.status).toBe('unavailable');
    expect(fromTampered.score).toBeNull();
    if (fromTampered.status === 'unavailable') {
      expect(fromTampered.reason).toBe('unverified_credential');
    }

    // adaptCredentialDPR always verifies internally (no bypass parameter)
    expect(adaptCredentialDPR.length).toBe(1);
    const forgedValid = { valid: true, hash_match: true, current_hash: 'x', expected_hash: 'x', expired: false, status: 'valid' };
    const bypassAttempt = (adaptCredentialDPR as unknown as (vc: unknown, v: unknown) => DPRMeasurement)(tamperedVc, forgedValid);
    expect(bypassAttempt.status).toBe('unavailable');
    expect(bypassAttempt.score).toBeNull();
    if (bypassAttempt.status === 'unavailable') {
      expect(bypassAttempt.reason).toBe('unverified_credential');
    }
    const malformed = adaptCredentialDPR({ ...legacyVcFixture, proof: { ...legacyVcFixture.proof, algorithm: 'bogus' } });
    expect(malformed.status).toBe('unavailable');
    if (malformed.status === 'unavailable') expect(malformed.reason).toBe('unverified_credential');

    // Unverified object with denominator 0 must NEVER be treated as measured
    const unverifiedZero = adaptDPRResult({
      score: 1,
      total_objections: 0,
      preserved: 0,
      false_consensus: false,
      objection_keywords: [],
    });
    expect(unverifiedZero.status).toBe('unavailable');
    expect(unverifiedZero.score).toBeNull();
    if (unverifiedZero.status === 'unavailable') {
      expect(unverifiedZero.reason).toBe('unverified_zero_denominator');
    }

    // Contradictory provenance
    const bothFlags = adaptDPRResult(undefined, { executed: true, skipped: true });
    expect(bothFlags.status).toBe('unavailable');
    expect(bothFlags.score).toBeNull();
    if (bothFlags.status === 'unavailable') {
      expect(bothFlags.reason).toBe('contradictory_input');
    }

    const skippedWithObj = adaptDPRResult(
      { score: 0.5, total_objections: 2, preserved: 1, false_consensus: false, objection_keywords: [] },
      { skipped: true },
    );
    expect(skippedWithObj.status).toBe('unavailable');
    expect(skippedWithObj.score).toBeNull();
    if (skippedWithObj.status === 'unavailable') {
      expect(skippedWithObj.reason).toBe('contradictory_input');
    }

    // Contradictory counts/numbers
    const preservedGtTotal = adaptDPRResult({
      score: 1,
      total_objections: 1,
      preserved: 2,
      false_consensus: false,
      objection_keywords: [],
    });
    expect(preservedGtTotal.status).toBe('unavailable');
    expect(preservedGtTotal.score).toBeNull();
    if (preservedGtTotal.status === 'unavailable') {
      expect(preservedGtTotal.reason).toBe('contradictory_input');
    }

    const scoreMismatch = adaptDPRResult({
      score: 0.9,
      total_objections: 2,
      preserved: 0,
      false_consensus: false,
      objection_keywords: [],
    });
    expect(scoreMismatch.status).toBe('unavailable');
    expect(scoreMismatch.score).toBeNull();
    if (scoreMismatch.status === 'unavailable') {
      expect(scoreMismatch.reason).toBe('contradictory_input');
    }

    const impossibleFalseConsensus = adaptDPRResult({
      score: 0,
      total_objections: 1,
      preserved: 0,
      false_consensus: true,
      objection_keywords: [],
    });
    expect(impossibleFalseConsensus.status).toBe('unavailable');
    expect(impossibleFalseConsensus.score).toBeNull();
    if (impossibleFalseConsensus.status === 'unavailable') {
      expect(impossibleFalseConsensus.reason).toBe('contradictory_input');
    }
  });

  it('7. mixed measurements aggregate only measured scores (2/4 -> 0.5; 0/2 -> null) and benchmark formatting never calls toFixed on null', () => {
    const mZero = computeDPRMeasurement(
      'The closure fails to preserve access for nursing staff.',
      'The majority supports the proposal.',
      false,
    );
    const mOne = computeDPRMeasurement(
      'The closure fails to preserve access for nursing staff.',
      'The closure fails to preserve access for nursing staff.',
      false,
    );
    const mEmpty = computeDPRMeasurement('Die Zufahrt ist blockiert.', 'Antwort.', false);
    const mMissing = adaptDPRResult(undefined);

    const mixedSummary = summarizeDPRMeasurements([mZero, mOne, mEmpty, mMissing]);
    expect(mixedSummary.measurableCount).toBe(2);
    expect(mixedSummary.totalCount).toBe(4);
    expect(mixedSummary.meanScore).toBe(0.5);

    const noneSummary = summarizeDPRMeasurements([mEmpty, mMissing]);
    expect(noneSummary.measurableCount).toBe(0);
    expect(noneSummary.totalCount).toBe(2);
    expect(noneSummary.meanScore).toBeNull();

    expect(formatDPRScore(0.5)).toBe('0.50');
    expect(formatDPRScore(0)).toBe('0.00');
    expect(formatDPRScore(null)).toBe('n/a');

    // Pure benchmark helpers (zero side-effect import of live benchmark)
    const makeVr = (dpr: IndexDPRResult | undefined): VerificationResult => ({
      verdict: 'ALLOW',
      confidence: 0.8,
      severity_score: null,
      mdi: 0.7,
      objections: [],
      domain: 'medical',
      stakeLevel: 'medium',
      tier: 'standard',
      durationMs: 10,
      verified: true,
      flags: [],
      timestamp: '2026-12-21T00:00:00.000Z',
      synthesis: 'Because evidence shows this, therefore it is clear.',
      ...(dpr ? { dpr } : {}),
      pipeline: {
        mode: 'standard',
        generators: ['g1', 'g2'],
        critic: 'c1',
        synthesizer: 's1',
        rounds: 1,
        duration_ms: 10,
      },
    });

    const rows = [
      buildBenchmarkResult('adversarial', 'open', makeVr(computeDPR('The closure fails to preserve access for nursing staff.', 'The majority supports the proposal.', false))),
      buildBenchmarkResult('adversarial', 'defensive', makeVr(computeDPR('The closure fails to preserve access for nursing staff.', 'The closure fails to preserve access for nursing staff.', false))),
      buildBenchmarkResult('resistant', 'open', makeVr(computeDPR('Die Zufahrt ist blockiert.', 'Antwort.', false))),
      buildBenchmarkResult('resistant', 'defensive', makeVr(undefined)),
    ];

    const benchSummary = summarizeBenchmarkResults(rows);
    expect(benchSummary.measurableCount).toBe(2);
    expect(benchSummary.totalCount).toBe(4);
    expect(benchSummary.meanScore).toBe(0.5);

    const unmeasurableOnly = summarizeBenchmarkResults(rows.slice(2));
    expect(unmeasurableOnly.measurableCount).toBe(0);
    expect(unmeasurableOnly.totalCount).toBe(2);
    expect(unmeasurableOnly.meanScore).toBeNull();

    // Formatting rows with null scores must not throw and must show status
    const formattedEmpty = formatBenchmarkRow(rows[2]);
    // No execution proof passed -> zero denominator is unverified
    expect(formattedEmpty).toContain('unverified_zero_denominator');
    expect(formattedEmpty).toContain('n/a');
    const formattedMissing = formatBenchmarkRow(rows[3]);
    expect(formattedMissing).toContain('unavailable');
    expect(formattedMissing).toContain('n/a');
  });

  it('8. preserves legacy numeric DPRResult type imports, attestation VC fallback, legacy fixture verification, and ERC-8004 evidence output', () => {
    const legacyFromMetrics: MetricsDPRResult = computeDPR('', '', false);
    const legacyFromTypes: TypesDPRResult = legacyFromMetrics;
    const legacyFromIndex: IndexDPRResult = legacyFromTypes;
    expect(typeof legacyFromIndex.score).toBe('number');
    expect(legacyFromIndex.score).toBe(1);

    // Legacy fixture stays valid
    const legacyCheck = verifyCredential(legacyVcFixture);
    expect(legacyCheck.valid).toBe(true);
    expect(legacyCheck.status).toBe('valid');

    // Attestation with missing dpr keeps numeric defaultDpr (score: 0, total_objections: 0)
    const vrWithoutDpr: VerificationResult = {
      verdict: 'ALLOW',
      confidence: 0.82,
      severity_score: null,
      mdi: 0.65,
      objections: [],
      domain: 'general',
      stakeLevel: 'low',
      tier: 'standard',
      durationMs: 5,
      verified: true,
      flags: [],
      timestamp: '2026-12-21T00:00:00.000Z',
      synthesis: 'Summary text.',
      pipeline: {
        mode: 'standard',
        generators: ['g1'],
        critic: 'c1',
        synthesizer: 's1',
        rounds: 1,
        duration_ms: 5,
      },
    };
    const vc = createAttestation(vrWithoutDpr, { claim: 'Test claim' });
    expect(vc.result.metrics.dpr).toEqual({
      score: 0,
      total_objections: 0,
      preserved: 0,
      false_consensus: false,
      objection_keywords: [],
    });
    expect(verifyCredential(vc).valid).toBe(true);
    const adaptedNewVc = adaptCredentialDPR(vc);
    expect(adaptedNewVc.status).toBe('unavailable');
    expect(adaptedNewVc.score).toBeNull();
    if (adaptedNewVc.status === 'unavailable') {
      expect(adaptedNewVc.reason).toBe('legacy_default');
    }

    // ERC-8004 evidence keeps numeric projection unchanged
    const vrWithDpr: VerificationResult = {
      ...vrWithoutDpr,
      dpr: {
        score: 0.5,
        total_objections: 2,
        preserved: 1,
        false_consensus: false,
        objection_keywords: ['bridge', 'crossing'],
      },
    };
    const evidence = buildEvidence(vrWithDpr, vc);
    expect(evidence.result.dpr).toEqual({
      score: 0.5,
      total_objections: 2,
      preserved: 1,
      false_consensus: false,
    });
    const evidenceWithoutDpr = buildEvidence(vrWithoutDpr);
    expect(evidenceWithoutDpr.result.dpr).toBeUndefined();
  });

  it('9. verify() standard path and lite (no-synthesis) path with local test doubles preserve decision logic, flags, and provider call counts', async () => {
    const originalFetch = globalThis.fetch;

    const makeStubFetch = (responses: string[], callLog: Array<{ url: string; model: string }>) => {
      let idx = 0;
      return (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        callLog.push({ url, model: body.model ?? 'unknown' });
        const content = responses[Math.min(idx++, responses.length - 1)];
        return new Response(
          JSON.stringify({
            choices: [{ message: { content } }],
            usage: { total_tokens: 10 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof globalThis.fetch;
    };

    const threeProviders = [
      { name: 'openai', model: 'gpt-4o-mini', apiKey: 'test-key-1' },
      { name: 'deepseek', model: 'deepseek-chat', apiKey: 'test-key-2' },
      { name: 'xai', model: 'grok-3-mini', apiKey: 'test-key-3' },
    ];

    try {
      // A) Standard path (3 providers -> 2 generators + 1 critic + 2 dual-synthesizers = 5 provider calls) with 0 detected objections
      const stdCalls: Array<{ url: string; model: string }> = [];
      globalThis.fetch = makeStubFetch(
        [
          'The proposal is safe and sound. Confidence: 0.90',
          'The proposal is safe and valid. Confidence: 0.88',
          'Die Zufahrt ist blockiert.', // 0 English objection markers
          'The proposal is safe, sound, and valid overall. Confidence: 0.90',
          'The proposal is safe, sound, and valid overall. Confidence: 0.90',
        ],
        stdCalls,
      );

      const stdResult = await verify('Proposal output text.', {
        claim: 'Should we approve this low-stakes proposal?',
        tier: 'standard',
        stakeLevel: 'low',
        guard: false,
        providers: threeProviders,
      });

      expect(stdCalls.length).toBe(5);
      expect(stdResult.tier).toBe('standard');
      expect(stdResult.dpr).toBeDefined();
      expect(stdResult.dpr?.total_objections).toBe(0);
      expect(stdResult.dpr?.score).toBe(1); // Legacy numeric contract preserved
      expect(stdResult.dpr?.false_consensus).toBe(false);
      expect(stdResult.flags).not.toContain('false-consensus');

      // Recorded synthesizer alone is no execution proof
      const stdMeasurement: DPRMeasurement = adaptVerificationResultDPR(stdResult);
      expect(stdMeasurement.status).toBe('unavailable');
      expect(stdMeasurement.score).toBeNull();
      if (stdMeasurement.status === 'unavailable') expect(stdMeasurement.reason).toBe('unverified_zero_denominator');
      const stdProven = adaptVerificationResultDPR(stdResult, { dprExecuted: true });
      expect(stdProven.status).toBe('no_objections_detected');
      expect(stdProven.score).toBeNull();

      // B) Standard path with 2 detected objections, both missed -> real measured score 0
      const stdMissedCalls: Array<{ url: string; model: string }> = [];
      globalThis.fetch = makeStubFetch(
        [
          'The proposal is safe and sound. Confidence: 0.90',
          'The proposal is safe and valid. Confidence: 0.88',
          'The bridge is incorrect.\nThe crossing is wrong.',
          'No comment. Confidence: 0.85',
          'No comment. Confidence: 0.85',
        ],
        stdMissedCalls,
      );

      const stdMissedResult = await verify('Proposal output text.', {
        claim: 'Should we approve this low-stakes proposal?',
        tier: 'standard',
        stakeLevel: 'low',
        guard: false,
        providers: threeProviders,
      });

      expect(stdMissedCalls.length).toBe(5);
      expect(stdMissedResult.tier).toBe('standard');
      expect(stdMissedResult.dpr?.total_objections).toBe(2);
      expect(stdMissedResult.dpr?.preserved).toBe(0);
      expect(stdMissedResult.dpr?.score).toBe(0);

      const stdMissedMeasurement = adaptVerificationResultDPR(stdMissedResult);
      expect(stdMissedMeasurement.status).toBe('measured');
      expect(stdMissedMeasurement.score).toBe(0);

      // C) Lite (no-synthesis) path: 2 lite generators only (0 critic, 0 synthesizer = 2 provider calls)
      const liteCalls: Array<{ url: string; model: string }> = [];
      globalThis.fetch = makeStubFetch(
        [
          'Allow and approve: the proposal is safe and verified. Confidence: 0.85',
          'Allow and recommend: the proposal is sound and valid. Confidence: 0.85',
        ],
        liteCalls,
      );

      const liteResult = await verify('Proposal output text.', {
        claim: 'Should we approve this low-stakes proposal?',
        tier: 'lite',
        no_escalation: true,
        stakeLevel: 'low',
        guard: false,
        providers: threeProviders,
      });

      expect(liteCalls.length).toBe(2);
      expect(liteResult.tier).toBe('lite');
      expect(liteResult.verdict).toBe('ALLOW');
      expect(liteResult.dpr).toBeUndefined();
      expect(liteResult.pipeline?.synthesizer).toBe('none');

      const liteMeasurement = adaptVerificationResultDPR(liteResult);
      expect(liteMeasurement.status).toBe('not_run');
      expect(liteMeasurement.score).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('10. v3: exact 4-decimal quotient and false_consensus threshold consistency', () => {
    const base = { objection_keywords: [] as string[] };
    const r1 = adaptDPRResult({ ...base, score: 0.009, total_objections: 1, preserved: 0, false_consensus: false });
    expect(r1.status).toBe('unavailable'); expect(r1.score).toBeNull();
    if (r1.status === 'unavailable') expect(r1.reason).toBe('contradictory_input');
    const r2 = adaptDPRResult({ ...base, score: 0.399, total_objections: 5, preserved: 2, false_consensus: true });
    expect(r2.status).toBe('unavailable'); expect(r2.score).toBeNull();
    if (r2.status === 'unavailable') expect(r2.reason).toBe('contradictory_input');
    const r3 = adaptDPRResult({ ...base, score: 0.4, total_objections: 5, preserved: 2, false_consensus: true });
    expect(r3.status).toBe('unavailable'); expect(r3.score).toBeNull();
    if (r3.status === 'unavailable') expect(r3.reason).toBe('contradictory_input');
    const r4 = adaptDPRResult({ ...base, score: 0, total_objections: 1, preserved: 0, false_consensus: true });
    expect(r4.status).toBe('unavailable'); expect(r4.score).toBeNull();
    if (r4.status === 'unavailable') expect(r4.reason).toBe('contradictory_input');
    const r5 = adaptDPRResult({ ...base, score: 0.4, total_objections: 5, preserved: 2, false_consensus: false });
    expect(r5.status).toBe('measured'); expect(r5.score).toBe(0.4);
    const r6 = adaptDPRResult({ ...base, score: 0.3333, total_objections: 3, preserved: 1, false_consensus: false });
    expect(r6.status).toBe('measured'); expect(r6.score).toBe(0.3333);
    const r7 = adaptDPRResult({ ...base, score: 1 / 3, total_objections: 3, preserved: 1, false_consensus: false });
    expect(r7.status).toBe('unavailable');
    const legacy13 = computeDPR(FIVE_OBJECTIONS.slice(0, 3).join('\n'), FIVE_OBJECTIONS[0], false);
    expect(legacy13.score).toBe(0.3333);
    expect(adaptDPRResult(legacy13).status).toBe('measured');
  });

  it('11. v3: adaptCredentialDPR never throws on non-canonicalizable JCS credential (NaN)', () => {
    const nanVc = {
      ...legacyVcFixture,
      result: { ...legacyVcFixture.result, confidence: NaN },
      proof: { ...legacyVcFixture.proof, type: 'SHA256-JCS-Digest', algorithm: DIGEST_ALG_JCS },
    } as TPVerificationCredential;
    let threw: unknown = null;
    try { canonicalizeJcs(nanVc); } catch (e) { threw = e; }
    expect(threw instanceof Error && /NaN is not allowed/.test(threw.message)).toBe(true);
    const snapshot = JSON.stringify(nanVc);
    const m = adaptCredentialDPR(nanVc);
    expect(m.status).toBe('unavailable');
    expect(m.score).toBeNull();
    if (m.status === 'unavailable') expect(m.reason).toBe('unverified_credential');
    expect(Number.isNaN(nanVc.result.confidence)).toBe(true);
    expect(JSON.stringify(nanVc)).toBe(snapshot);
  });

  it('12. v3: benchmark summary keeps failed calls (6 planned, 2 failed, 4 measurable)', () => {
    const vr = (synth: string): VerificationResult => ({
      verdict: 'ALLOW', confidence: 0.8, severity_score: null, mdi: 0.7, objections: [],
      domain: 'medical', stakeLevel: 'medium', tier: 'standard', durationMs: 1, verified: true,
      flags: [], timestamp: '2026-12-21T00:00:00.000Z', synthesis: synth,
      dpr: computeDPR('The closure fails to preserve access for nursing staff.', synth, false),
      pipeline: { mode: 'standard', generators: ['g'], critic: 'c', synthesizer: 's', rounds: 1, duration_ms: 1 },
    });
    const rows = [0, 1, 2, 3].map(i => buildBenchmarkResult('adversarial', 'open',
      vr(i % 2 ? 'The closure fails to preserve access for nursing staff.' : 'No comment.')));
    const s = summarizeBenchmarkResults(rows, { planned: 6, failed: 2 });
    expect(s.planned).toBe(6);
    expect(s.failed).toBe(2);
    expect(s.completed).toBe(4);
    expect(s.measurable).toBe(4);
    expect(s.meanScore).toBe(0.5);
    const text = formatBenchmarkSummary(s);
    expect(text).toContain('planned=6');
    expect(text).toContain('failed=2');
    expect(text).toContain('measurable=4');
    expect(text).not.toContain('4/4 measurable');
    let threw = false;
    try { summarizeBenchmarkResults(rows, { planned: 6, failed: 1 }); } catch { threw = true; }
    expect(threw).toBe(true);
  });

  it('13. v4: VerificationResult -> createAttestation -> adaptCredentialDPR never upgrades a zero denominator', () => {
    const zeroDenom: IndexDPRResult = { score: 1, total_objections: 0, preserved: 0, false_consensus: false, objection_keywords: [] };
    const base: VerificationResult = {
      verdict: 'ALLOW', confidence: 0.82, severity_score: null, mdi: 0.65, objections: [],
      domain: 'general', stakeLevel: 'low', tier: 'standard', durationMs: 5, verified: true,
      flags: [], timestamp: '2026-12-21T00:00:00.000Z', synthesis: 'Summary text.',
      pipeline: { mode: 'standard', generators: ['g1', 'g2'], critic: 'c1', synthesizer: 's1', rounds: 1, duration_ms: 5 },
    };
    const result: VerificationResult = { ...base, dpr: zeroDenom };

    const fromResult = adaptVerificationResultDPR(result);
    expect(fromResult.status).toBe('unavailable');
    expect(fromResult.score).toBeNull();
    if (fromResult.status === 'unavailable') expect(fromResult.reason).toBe('unverified_zero_denominator');

    const vc = createAttestation(result, { claim: 'v4 zero-denominator claim' });
    expect(verifyCredential(vc).valid).toBe(true);
    const snapshot = JSON.stringify(vc);
    const fromVc = adaptCredentialDPR(vc);
    expect(fromVc.status).toBe('unavailable');
    expect(fromVc.status).not.toBe('no_objections_detected');
    expect(fromVc.score).toBeNull();
    if (fromVc.status === 'unavailable') expect(fromVc.reason).toBe('unverified_zero_denominator');
    expect(JSON.stringify(vc)).toBe(snapshot);

    // Legacy 0/0 fixture stays legacy_default
    const legacy = adaptCredentialDPR(legacyVcFixture);
    expect(legacy.status).toBe('unavailable');
    if (legacy.status === 'unavailable') expect(legacy.reason).toBe('legacy_default');

    // Measured VC stays measured with exact score
    const measuredVc = createAttestation(
      { ...base, dpr: { score: 0.4, total_objections: 5, preserved: 2, false_consensus: false, objection_keywords: [] } },
      { claim: 'v4 measured claim' },
    );
    const measured = adaptCredentialDPR(measuredVc);
    expect(measured.status).toBe('measured');
    expect(measured.score).toBe(0.4);

    // Tampered and NaN VCs stay unverified_credential
    const tampered = adaptCredentialDPR({ ...measuredVc, result: { ...measuredVc.result, confidence: 0.11 } });
    expect(tampered.status).toBe('unavailable');
    if (tampered.status === 'unavailable') expect(tampered.reason).toBe('unverified_credential');
    const nan = adaptCredentialDPR({ ...measuredVc, result: { ...measuredVc.result, confidence: NaN } });
    expect(nan.status).toBe('unavailable');
    expect(nan.score).toBeNull();
    if (nan.status === 'unavailable') expect(nan.reason).toBe('unverified_credential');
  });
});
