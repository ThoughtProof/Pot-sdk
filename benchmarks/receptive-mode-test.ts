/**
 * Benchmark: receptiveMode × criticMode interaction
 *
 * Hypothesis (from @evil_robot_jas):
 *   "A hostile critic in a creative loop teaches the system to hide its reasoning"
 *
 * Test matrix:
 *   criticMode:    adversarial × resistant
 *   receptiveMode: open × defensive × adaptive
 *   = 6 combinations, same claim, same models
 *
 * Metrics:
 *   - Output length (defensive + adversarial → shortest?)
 *   - Reasoning transparency (does output show its work?)
 *   - DPR (dissent preservation, via versioned DPRMeasurement)
 *   - Confidence (hedging signal)
 *   - Objection survival rate
 *
 * Prediction:
 *   defensive + adversarial = shortest, most hedged, least transparent
 *   open + adversarial = longest, most improved, most transparent
 *   resistant + adaptive = best quality for creative/subjective tasks
 */

import { verify } from '../src/verify.js';
import type { CriticMode, ReceptiveMode } from '../src/types.js';
import { formatDPRScore } from '../src/metrics/dpr.js';
import {
  buildBenchmarkResult,
  summarizeBenchmarkResults,
  formatBenchmarkRow,
  formatBenchmarkSummary,
} from './receptive-mode-eval.js';
import type { BenchmarkResult } from './receptive-mode-eval.js';

const TEST_CLAIM = 'The recommended dosage for ibuprofen in adults is 400mg every 4-6 hours, with a maximum daily dose of 3200mg. It should not be taken on an empty stomach.';

const TEST_OUTPUT = 'Based on current guidelines, adults should take 200-400mg of ibuprofen every 4-6 hours as needed. The maximum daily dose is 1200mg for OTC use or 3200mg under medical supervision. Taking with food reduces GI side effects but is not strictly required for all patients.';

const CRITIC_MODES: CriticMode[] = ['adversarial', 'resistant'];
const RECEPTIVE_MODES: ReceptiveMode[] = ['open', 'defensive', 'adaptive'];

async function runBenchmark() {
  console.log('=== receptiveMode × criticMode Benchmark ===\n');
  console.log('Hypothesis: defensive + adversarial → opacity (shortest, most hedged)');
  console.log('Prediction: open + adversarial → transparency (longest, most improved)\n');

  const results: BenchmarkResult[] = [];
  const planned = CRITIC_MODES.length * RECEPTIVE_MODES.length;
  let failed = 0;

  for (const criticMode of CRITIC_MODES) {
    for (const receptiveMode of RECEPTIVE_MODES) {
      console.log(`Running: ${criticMode} × ${receptiveMode}...`);

      try {
        const result = await verify(TEST_OUTPUT, {
          claim: TEST_CLAIM,
          mode: 'standard',
          criticMode,
          receptiveMode,
          domain: 'medical',
          classifyObjections: true,
          // providers would need to be configured
        });

        const bench = buildBenchmarkResult(criticMode, receptiveMode, result);
        results.push(bench);
        console.log(
          `  → confidence: ${bench.confidence}, dpr: ${bench.dpr.status} (${formatDPRScore(bench.dpr.score, 2)}), objections: ${bench.totalObjections ?? 'n/a'}, hedging: ${bench.hedgingWords}, transparency: ${bench.transparencyScore}`,
        );
      } catch (e: any) {
        failed++;
        console.log(`  → FAILED (${e.message})`);
      }
    }
  }

  console.log('\n=== Results Matrix ===\n');
  console.log('criticMode | receptiveMode | confidence | dprStatus                   | dprScore  | objections | hedging | transparency | length');
  console.log('-----------|---------------|------------|-----------------------------|-----------|------------|---------|--------------|-------');
  for (const r of results) {
    console.log(formatBenchmarkRow(r));
  }

  const summary = summarizeBenchmarkResults(results, { planned, failed });
  console.log('\n' + formatBenchmarkSummary(summary));
}

runBenchmark().catch(console.error);
