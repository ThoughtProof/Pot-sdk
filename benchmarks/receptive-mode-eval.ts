/**
 * Pure evaluation & aggregation helpers for the receptiveMode × criticMode benchmark.
 * Kept separate from the live runner so tests can verify mapping and aggregation
 * without triggering side effects or provider calls.
 */

import type { CriticMode, ReceptiveMode, VerificationResult } from '../src/types.js';
import {
  adaptVerificationResultDPR,
  summarizeDPRMeasurements,
  formatDPRScore,
} from '../src/metrics/dpr.js';
import type { DPRMeasurement, DPRMeasurementSummary, DPRVerificationResultProof } from '../src/metrics/dpr.js';

export interface BenchmarkResult {
  criticMode: CriticMode;
  receptiveMode: ReceptiveMode;
  outputLength: number;
  confidence: number;
  dpr: DPRMeasurement;
  totalObjections: number | null;
  preservedObjections: number | null;
  synthesisLength: number;
  hedgingWords: number;
  transparencyScore: number; // count of reasoning markers
}

export function countHedging(text: string): number {
  const hedges = /\b(may|might|could|possibly|perhaps|unclear|uncertain|debatable|arguably|it depends)\b/gi;
  return (text.match(hedges) || []).length;
}

export function countTransparency(text: string): number {
  const markers = /\b(because|therefore|evidence shows|data suggests|specifically|the reason|this means|in contrast)\b/gi;
  return (text.match(markers) || []).length;
}

export function buildBenchmarkResult(
  criticMode: CriticMode,
  receptiveMode: ReceptiveMode,
  result: Pick<VerificationResult, 'confidence' | 'synthesis' | 'dpr' | 'tier' | 'pipeline'>,
  proof?: DPRVerificationResultProof,
): BenchmarkResult {
  const dpr = adaptVerificationResultDPR(result, proof);
  const synthesis = result.synthesis || '';
  const totalObjections =
    dpr.status === 'measured' || dpr.status === 'no_objections_detected'
      ? dpr.total_objections
      : dpr.status === 'unavailable' && typeof dpr.total_objections === 'number'
        ? dpr.total_objections
        : null;
  const preservedObjections =
    dpr.status === 'measured' || dpr.status === 'no_objections_detected'
      ? dpr.preserved
      : dpr.status === 'unavailable' && typeof dpr.preserved === 'number'
        ? dpr.preserved
        : null;

  return {
    criticMode,
    receptiveMode,
    outputLength: synthesis.length,
    confidence: result.confidence,
    dpr,
    totalObjections,
    preservedObjections,
    synthesisLength: synthesis.length,
    hedgingWords: countHedging(synthesis),
    transparencyScore: countTransparency(synthesis),
  };
}

export interface BenchmarkRunCounts {
  /** Number of benchmark calls planned (matrix size) */
  planned: number;
  /** Number of planned calls that threw / failed */
  failed: number;
}

export interface BenchmarkSummary extends DPRMeasurementSummary {
  readonly planned: number;
  readonly failed: number;
  /** Completed calls (= results.length = totalCount) */
  readonly completed: number;
  readonly measurable: number;
}

/**
 * Summarize benchmark results. Failed calls are never dropped: `planned` and
 * `failed` are reported next to completed and measurable counts. Without
 * explicit counts, planned = completed and failed = 0. Inconsistent counts throw.
 */
export function summarizeBenchmarkResults(
  results: readonly BenchmarkResult[],
  counts?: BenchmarkRunCounts,
): BenchmarkSummary {
  const base = summarizeDPRMeasurements(results.map(r => r.dpr));
  const completed = results.length;
  const failed = counts?.failed ?? 0;
  const planned = counts?.planned ?? completed + failed;
  if (!Number.isSafeInteger(planned) || planned < 0 || !Number.isSafeInteger(failed) || failed < 0) {
    throw new Error('Benchmark counts must be non-negative safe integers');
  }
  if (planned !== completed + failed) {
    throw new Error(`Benchmark counts inconsistent: planned=${planned}, completed=${completed}, failed=${failed}`);
  }
  return { ...base, planned, failed, completed, measurable: base.measurableCount };
}

export function formatBenchmarkRow(r: BenchmarkResult): string {
  const dprStatus =
    r.dpr.status === 'unavailable' ? `unavailable(${r.dpr.reason})` : r.dpr.status;
  const dprScore = formatDPRScore(r.dpr.score, 2);
  const objections = r.totalObjections === null ? 'n/a' : String(r.totalObjections);
  return `${r.criticMode.padEnd(11)}| ${r.receptiveMode.padEnd(14)}| ${r.confidence.toFixed(2).padEnd(11)}| ${dprStatus.padEnd(28)}| ${dprScore.padEnd(10)}| ${objections.padEnd(11)}| ${String(r.hedgingWords).padEnd(8)}| ${String(r.transparencyScore).padEnd(13)}| ${r.synthesisLength}`;
}

export function formatBenchmarkSummary(summary: BenchmarkSummary): string {
  const meanLabel = formatDPRScore(summary.meanScore, 4);
  return `DPR summary: planned=${summary.planned}, completed=${summary.completed}, failed=${summary.failed}, measurable=${summary.measurable} (${summary.measurable} of ${summary.planned} planned), mean=${meanLabel} over measured only (measured=${summary.countsByStatus.measured}, no_objections_detected=${summary.countsByStatus.no_objections_detected}, not_run=${summary.countsByStatus.not_run}, unavailable=${summary.countsByStatus.unavailable})`;
}
