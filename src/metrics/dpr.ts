/**
 * DPR — Dissent Preservation Rate (English keyword heuristic v1)
 *
 * Measures what fraction of critic objections are explicitly
 * addressed in the synthesis. A low DPR combined with a SAS
 * warning indicates "false consensus": the synthesizer silently
 * discarded objections rather than resolving them.
 *
 * DPR = preserved_objections / total_objections  (0.0 – 1.0)
 * false_consensus = DPR < 0.4 AND sasWarning AND total_objections >= 2
 *
 * Known limitations of the `english_keyword_v1` heuristic:
 * - Only detects sentences containing English markers in `OBJECTION_MARKERS`.
 *   Non-English critiques or English critiques without these markers produce
 *   `total_objections === 0`.
 * - Polarity-blind word overlap (e.g. D22: "The closure fails to preserve
 *   access for nursing staff." vs. "The closure preserves access for nursing
 *   staff." still yields score 1.0 because key terms overlap). Semantic
 *   polarity detection is out of scope for this heuristic.
 *
 * Migration example (distinguishing real 0, empty denominator, and missing):
 * ```ts
 * import { computeDPRMeasurement, adaptDPRResult } from 'pot-sdk';
 *
 * // 1) Real measured 0 (1 objection detected, 0 addressed in synthesis):
 * const realZero = computeDPRMeasurement(
 *   'The closure fails to preserve access for nursing staff.',
 *   'The majority supports the proposal.',
 *   false,
 * );
 * // -> { version: 1, heuristic: 'english_keyword_v1', status: 'measured', score: 0, total_objections: 1, preserved: 0, ... }
 *
 * // 2) Empty denominator (measurement ran, 0 English objection markers found):
 * const emptyDenom = computeDPRMeasurement('Die Zufahrt ist blockiert.', 'Antwort.', false);
 * // -> { version: 1, heuristic: 'english_keyword_v1', status: 'no_objections_detected', score: null, total_objections: 0, preserved: 0, ... }
 *
 * // 3) Missing measurement (no DPR object and no proof of skipped run):
 * const missing = adaptDPRResult(undefined);
 * // -> { version: 1, heuristic: 'english_keyword_v1', status: 'unavailable', reason: 'missing_result', score: null }
 * ```
 */

import type { DPRResult, VerificationResult } from '../types.js';

export type { DPRResult };

export const DPR_MEASUREMENT_VERSION = 1 as const;
export const DPR_HEURISTIC_ID = 'english_keyword_v1' as const;

export type DPRHeuristicId = typeof DPR_HEURISTIC_ID;

export type DPRMeasurementStatus =
  | 'measured'
  | 'no_objections_detected'
  | 'not_run'
  | 'unavailable';

export type DPRUnavailableReason =
  | 'missing_result'
  | 'unclear_provenance'
  | 'legacy_default'
  | 'unverified_zero_denominator'
  | 'unverified_credential'
  | 'contradictory_input';

export interface DPRMeasurementBase {
  readonly version: typeof DPR_MEASUREMENT_VERSION;
  /** Identifies the underlying heuristic (English keyword overlap, not semantic DPR 2.0) */
  readonly heuristic: DPRHeuristicId;
}

export interface DPRMeasured extends DPRMeasurementBase {
  readonly status: 'measured';
  /** 0.0 – 1.0: genuine measured ratio (including real 0) when total_objections >= 1 */
  readonly score: number;
  readonly total_objections: number;
  readonly preserved: number;
  readonly false_consensus: boolean;
  readonly objection_keywords?: string[];
}

export interface DPRNoObjectionsDetected extends DPRMeasurementBase {
  readonly status: 'no_objections_detected';
  /** Always null: no objections were detected, so a preservation rate is undefined */
  readonly score: null;
  readonly total_objections: 0;
  readonly preserved: 0;
  readonly false_consensus: false;
  readonly objection_keywords?: string[];
}

export interface DPRNotRun extends DPRMeasurementBase {
  readonly status: 'not_run';
  readonly score: null;
  readonly reason?: string;
}

export interface DPRUnavailable extends DPRMeasurementBase {
  readonly status: 'unavailable';
  readonly score: null;
  readonly reason: DPRUnavailableReason;
  readonly detail?: string;
  readonly total_objections?: number;
  readonly preserved?: number;
  readonly false_consensus?: boolean;
  readonly objection_keywords?: string[];
}

/**
 * Versioned, discriminated union representing a DPR keyword-heuristic measurement.
 * `score` is a `number` strictly when `status === 'measured'`; in all other
 * states `score` is `null`.
 */
export type DPRMeasurement =
  | DPRMeasured
  | DPRNoObjectionsDetected
  | DPRNotRun
  | DPRUnavailable;

export interface DPRResultInput {
  score?: number;
  total_objections?: number;
  preserved?: number;
  false_consensus?: boolean;
  objection_keywords?: string[];
}

export interface DPRMeasurementProvenance {
  /** Set to true ONLY when the caller can prove computeDPR executed for this result */
  executed?: boolean;
  /** Set to true ONLY when the caller can prove DPR execution was intentionally skipped */
  skipped?: boolean;
  /** Optional reason when skipped === true (e.g. 'no_synthesis', 'lite_tier') */
  skipReason?: string;
  /** Optional origin label for diagnostics */
  source?: 'direct' | 'verification_result' | 'credential' | 'erc8004_evidence';
}

export interface DPRMeasurementSummary {
  readonly version: typeof DPR_MEASUREMENT_VERSION;
  readonly heuristic: DPRHeuristicId;
  readonly totalCount: number;
  readonly measurableCount: number;
  /** Arithmetic mean over `status === 'measured'` items only, or `null` when measurableCount === 0 */
  readonly meanScore: number | null;
  readonly countsByStatus: Readonly<Record<DPRMeasurementStatus, number>>;
}

// Stronger markers only — "but" removed (too many false positives)
const OBJECTION_MARKERS = [
  'however', 'incorrect', 'wrong', 'unverified',
  'fails', 'hallucination', 'no evidence', 'questionable',
  'not supported', 'inaccurate', 'misleading', 'contradicts',
  'unsupported', 'no proof', 'unfounded', 'disputed',
  'lacks evidence', 'cannot be verified', 'not accurate',
];

// Common words that appear in almost every text — exclude from key terms
const STOPWORDS = new Set([
  'would', 'could', 'should', 'their', 'there', 'about', 'other',
  'these', 'those', 'which', 'where', 'while', 'though', 'between',
  'because', 'after', 'before', 'under', 'since', 'every', 'being',
  'using', 'through', 'within', 'during', 'against', 'without',
  'always', 'often', 'model', 'models', 'agent', 'agents', 'output',
  'claim', 'claims', 'point', 'points', 'argument', 'arguments',
]);

const FALSE_CONSENSUS_THRESHOLD = 0.4;
const MIN_OBJECTIONS_FOR_DPR = 2;

/** Shared 4-decimal rounding so computeDPR and adaptDPRResult cannot drift. */
function roundDPRScore(preserved: number, total: number): number {
  return parseFloat((preserved / total).toFixed(4));
}

function sentenceTokenize(text: string): string[] {
  // Split on sentence boundaries AND markdown list items (-, *, 1.)
  const lines = text.split(/\n/);
  const segments: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Markdown bullet / numbered list item → treat as its own sentence
    if (/^[-*•]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      segments.push(trimmed.replace(/^[-*•\d.]\s+/, ''));
    } else {
      // Split by sentence-ending punctuation within the line
      const subs = trimmed.split(/(?<=[.!?])\s+/);
      segments.push(...subs);
    }
  }

  return segments
    .map(s => s.trim())
    .filter(s => s.length > 10);
}

function extractKeyTerms(sentence: string): string[] {
  return sentence
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 4 && !STOPWORDS.has(w))
    .slice(0, 6); // top 6 distinctive non-stop words
}

/**
 * Legacy numeric DPR computation (English keyword heuristic).
 *
 * **Legacy zero-denominator caveat:** When `total_objections === 0` (empty
 * critique, non-English critique, or English critique without markers from
 * `OBJECTION_MARKERS`), this function returns `score: 1.0` for backward
 * compatibility. New consumers should use {@link computeDPRMeasurement}, which
 * distinguishes real `0` scores (`status: 'measured'`) from empty denominators
 * (`status: 'no_objections_detected', score: null`) and missing results
 * (`status: 'unavailable', score: null`).
 */
export function computeDPR(
  critique: string,
  synthesis: string,
  sasWarning: boolean,
): DPRResult {
  const synthesisLower = synthesis.toLowerCase();
  const sentences = sentenceTokenize(critique);

  const objectionSentences = sentences.filter(s => {
    const lower = s.toLowerCase();
    return OBJECTION_MARKERS.some(marker => lower.includes(marker));
  });

  const total_objections = objectionSentences.length;

  if (total_objections === 0) {
    return {
      score: 1.0,
      total_objections: 0,
      preserved: 0,
      false_consensus: false,
      objection_keywords: [],
    };
  }

  const allKeywords: string[] = [];
  let preserved = 0;

  for (const sentence of objectionSentences) {
    const terms = extractKeyTerms(sentence);
    allKeywords.push(...terms);
    // "Preserved" if at least 2 key terms (or >25% if fewer terms) appear in synthesis
    const hits = terms.filter(t => synthesisLower.includes(t)).length;
    const threshold = terms.length >= 6 ? 2 : Math.max(1, Math.ceil(terms.length * 0.25));
    if (hits >= threshold) preserved++;
  }

  const score = roundDPRScore(preserved, total_objections);
  const false_consensus =
    score < FALSE_CONSENSUS_THRESHOLD &&
    sasWarning &&
    total_objections >= MIN_OBJECTIONS_FOR_DPR;

  return {
    score,
    total_objections,
    preserved,
    false_consensus,
    objection_keywords: [...new Set(allKeywords)].slice(0, 20),
  };
}

function isFiniteNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v) && v >= 0;
}

function isKeywordList(value: unknown): value is string[] {
  if (!Array.isArray(value)) return false;
  for (const keyword of value) if (typeof keyword !== 'string') return false;
  return true;
}

function extractOptionalDiagnostics(dpr: DPRResultInput): {
  total_objections?: number;
  preserved?: number;
  false_consensus?: boolean;
  objection_keywords?: string[];
} {
  return {
    ...(typeof dpr.total_objections === 'number' && Number.isFinite(dpr.total_objections)
      ? { total_objections: dpr.total_objections }
      : {}),
    ...(typeof dpr.preserved === 'number' && Number.isFinite(dpr.preserved)
      ? { preserved: dpr.preserved }
      : {}),
    ...(typeof dpr.false_consensus === 'boolean'
      ? { false_consensus: dpr.false_consensus }
      : {}),
    ...(isKeywordList(dpr.objection_keywords)
      ? { objection_keywords: [...dpr.objection_keywords] }
      : {}),
  };
}

function unavailable(
  reason: DPRUnavailableReason,
  detail?: string,
  dpr?: DPRResultInput | null,
): DPRUnavailable {
  return {
    version: DPR_MEASUREMENT_VERSION,
    heuristic: DPR_HEURISTIC_ID,
    status: 'unavailable',
    score: null,
    reason,
    ...(detail ? { detail } : {}),
    ...(dpr ? extractOptionalDiagnostics(dpr) : {}),
  };
}

/**
 * Pure adapter that projects an existing numeric `DPRResult` (or missing value)
 * into a versioned {@link DPRMeasurement} without fabricating counts or
 * treating an unverified zero-denominator object as a measurement.
 */
export function adaptDPRResult(
  dpr: DPRResultInput | null | undefined,
  provenance?: DPRMeasurementProvenance,
): DPRMeasurement {
  const executed = provenance?.executed === true;
  const skipped = provenance?.skipped === true;

  if (executed && skipped) {
    return unavailable('contradictory_input', 'Provenance marks DPR as both executed and skipped', dpr);
  }

  if (skipped) {
    if (dpr != null) {
      return unavailable('contradictory_input', 'Provenance marks DPR as skipped, but a DPR object is present', dpr);
    }
    return {
      version: DPR_MEASUREMENT_VERSION,
      heuristic: DPR_HEURISTIC_ID,
      status: 'not_run',
      score: null,
      ...(provenance?.skipReason ? { reason: provenance.skipReason } : {}),
    };
  }

  if (dpr == null) {
    if (executed) {
      return unavailable('contradictory_input', 'Provenance marks DPR as executed, but DPR result is missing');
    }
    return unavailable('missing_result');
  }

  if (typeof dpr !== 'object') {
    return unavailable('contradictory_input', 'DPR input is not an object');
  }

  const { score, total_objections, preserved, false_consensus, objection_keywords } = dpr;

  if (
    typeof score !== 'number' ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > 1 ||
    !isFiniteNonNegInt(total_objections) ||
    !isFiniteNonNegInt(preserved) ||
    typeof false_consensus !== 'boolean'
  ) {
    return unavailable('contradictory_input', 'DPR input has missing or invalid numeric/boolean fields', dpr);
  }

  if (preserved > total_objections) {
    return unavailable('contradictory_input', 'preserved exceeds total_objections', dpr);
  }

  if ('objection_keywords' in dpr && !isKeywordList(objection_keywords)) {
    return unavailable('contradictory_input', 'objection_keywords must be an array of strings', dpr);
  }
  const keywordsProp = Array.isArray(objection_keywords)
    ? { objection_keywords: [...objection_keywords] }
    : {};

  if (total_objections === 0) {
    const hasKeywords = Array.isArray(objection_keywords) && objection_keywords.length > 0;
    if (preserved !== 0 || false_consensus || hasKeywords) {
      return unavailable('contradictory_input', 'Zero total_objections contradicts preserved/false_consensus/keywords', dpr);
    }

    // Legacy attestation default object: { score: 0, total_objections: 0, preserved: 0, false_consensus: false }
    if (score === 0) {
      if (executed) {
        return unavailable(
          'contradictory_input',
          'Executed computeDPR never emits score 0 with total_objections 0',
          dpr,
        );
      }
      return unavailable('legacy_default', 'Legacy default DPR placeholder (score 0, total_objections 0)', dpr);
    }

    if (score !== 1) {
      return unavailable('contradictory_input', 'Unexpected score for total_objections 0', dpr);
    }

    if (executed) {
      return {
        version: DPR_MEASUREMENT_VERSION,
        heuristic: DPR_HEURISTIC_ID,
        status: 'no_objections_detected',
        score: null,
        total_objections: 0,
        preserved: 0,
        false_consensus: false,
        ...keywordsProp,
      };
    }

    return unavailable(
      'unverified_zero_denominator',
      'Zero-denominator DPR object without proof of execution cannot be treated as measured',
      dpr,
    );
  }

  // total_objections >= 1
  const expectedScore = roundDPRScore(preserved, total_objections);
  if (score !== expectedScore) {
    return unavailable(
      'contradictory_input',
      `DPR score (${score}) contradicts preserved/total_objections (${preserved}/${total_objections})`,
      dpr,
    );
  }

  if (
    false_consensus &&
    (total_objections < MIN_OBJECTIONS_FOR_DPR || expectedScore >= FALSE_CONSENSUS_THRESHOLD)
  ) {
    return unavailable(
      'contradictory_input',
      'false_consensus is true despite failing threshold or minimum objection count',
      dpr,
    );
  }

  return {
    version: DPR_MEASUREMENT_VERSION,
    heuristic: DPR_HEURISTIC_ID,
    status: 'measured',
    score,
    total_objections,
    preserved,
    false_consensus,
    ...keywordsProp,
  };
}

/**
 * Compute a versioned {@link DPRMeasurement} using the existing English keyword
 * heuristic (`english_keyword_v1`). Delegates internally to {@link computeDPR}
 * and {@link adaptDPRResult} so both interfaces share a single calculation path.
 */
export function computeDPRMeasurement(
  critique: string,
  synthesis: string,
  sasWarning: boolean,
): DPRMeasurement {
  const legacy = computeDPR(critique, synthesis, sasWarning);
  return adaptDPRResult(legacy, { executed: true, source: 'direct' });
}

/** Explicit execution proof for {@link adaptVerificationResultDPR}. */
export interface DPRVerificationResultProof {
  /** true ONLY when the caller can prove computeDPR actually ran for this result */
  dprExecuted?: boolean;
}

/**
 * Pure adapter from a {@link VerificationResult} to a {@link DPRMeasurement}.
 * - `not_run` ONLY when tier/pipeline explicitly proves synthesis was skipped
 *   (`tier === 'lite'` or `pipeline.synthesizer === 'none'`).
 * - A recorded synthesizer alone does NOT prove DPR executed. Without
 *   `{ dprExecuted: true }`, a zero-denominator `dpr` returns
 *   `unavailable` / `unverified_zero_denominator` (score null); with it,
 *   `no_objections_detected` (score null). Non-zero denominators are
 *   validated for internal consistency and returned as `measured`.
 */
export function adaptVerificationResultDPR(
  result: Pick<VerificationResult, 'dpr' | 'tier' | 'pipeline'>,
  proof?: DPRVerificationResultProof,
): DPRMeasurement {
  const noSynthesis =
    result.tier === 'lite' || result.pipeline?.synthesizer === 'none';

  if (noSynthesis) {
    if (proof?.dprExecuted === true) {
      return adaptDPRResult(result.dpr, { executed: true, skipped: true, source: 'verification_result' });
    }
    return adaptDPRResult(result.dpr, {
      skipped: true,
      skipReason: result.tier === 'lite' ? 'lite_tier' : 'no_synthesis',
      source: 'verification_result',
    });
  }

  return adaptDPRResult(result.dpr, {
    executed: proof?.dprExecuted === true ? true : undefined,
    source: 'verification_result',
  });
}

/**
 * Aggregate a list of {@link DPRMeasurement}s. Only `status === 'measured'`
 * entries enter `meanScore`. Returns `meanScore: null` when no entry is measured.
 */
export function summarizeDPRMeasurements(
  measurements: readonly DPRMeasurement[],
): DPRMeasurementSummary {
  const countsByStatus: Record<DPRMeasurementStatus, number> = {
    measured: 0,
    no_objections_detected: 0,
    not_run: 0,
    unavailable: 0,
  };

  let sum = 0;
  for (const m of measurements) {
    countsByStatus[m.status]++;
    if (m.status === 'measured') {
      sum += m.score;
    }
  }

  const measurableCount = countsByStatus.measured;
  const meanScore =
    measurableCount > 0 ? parseFloat((sum / measurableCount).toFixed(4)) : null;

  return {
    version: DPR_MEASUREMENT_VERSION,
    heuristic: DPR_HEURISTIC_ID,
    totalCount: measurements.length,
    measurableCount,
    meanScore,
    countsByStatus,
  };
}

/**
 * Safely format a nullable DPR score without ever calling `toFixed` on null.
 */
export function formatDPRScore(score: number | null, digits = 2): string {
  return score === null ? 'n/a' : score.toFixed(digits);
}
