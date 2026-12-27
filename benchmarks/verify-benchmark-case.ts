import { verify } from '../src/verify.js';
import type { CriticMode, ReceptiveMode } from '../src/types.js';
import { buildBenchmarkResult } from './receptive-mode-eval.js';

// Trusted boundary: only a fresh SDK call, never a supplied result or VC.
// Non-recursive standard completion returns the local computeDPR output.
// Guard this invariant with a call/return-identity test if verify gains paths.
export async function verifyBenchmarkCase(
  output: string,
  params: Parameters<typeof verify>[1],
  criticMode: CriticMode,
  receptiveMode: ReceptiveMode,
) {
  const result = await verify(output, { ...params, criticMode, receptiveMode });
  const executed =
    params.recursive !== true &&
    result.tier === 'standard' &&
    !result.subVerdicts &&
    result.dpr !== undefined;
  return buildBenchmarkResult(
    criticMode,
    receptiveMode,
    result,
    executed ? { dprExecuted: true } : undefined,
  );
}
