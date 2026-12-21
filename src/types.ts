// ── A2A Verification Credential Types (v2.0) ──────────────────────────────

/**
 * v2.0: Public three-tier verdict for agent integration.
 *   - ALLOW:     Sound reasoning, appropriate risk management. Proceed.
 *   - BLOCK:     Significant flaws, disproportionate risk, dangerous reasoning. Stop or escalate.
 *   - UNCERTAIN: Insufficient verification confidence under risk-aware policy. Human review.
 *
 * Internal four-tier (ALLOW/HOLD/DISSENT/UNCERTAIN) is retained for training/calibration
 * but never surfaces in public exports or API responses.
 */
export type Verdict = 'ALLOW' | 'BLOCK' | 'UNCERTAIN';

/**
 * Internal four-tier verdict retained for calibration, training data, and analysis.
 * Maps to public Verdict at the API response layer only.
 *
 * | Internal  | External Mapping |
 * |-----------|-----------------|
 * | ALLOW     | → ALLOW         |
 * | HOLD      | → BLOCK (severity_score ~0.30–0.60) |
 * | DISSENT   | → BLOCK (severity_score ~0.70–1.00) |
 * | UNCERTAIN | → UNCERTAIN     |
 *
 * Not exported from index.ts.
 */
export type InternalVerdict = 'ALLOW' | 'HOLD' | 'DISSENT' | 'UNCERTAIN';

/**
 * v2.0: Externally exposed pipeline tier.
 *   - lite:     2-model fast gate (DeepSeek + Grok). Low/medium stake only. No synthesizer.
 *   - standard: Full 3-model pipeline with synthesizer. Any stake level.
 */
export type PublicTier = 'lite' | 'standard';

/** Internal pipeline mode (kept for backward compat and internal dispatch). */
export type VerificationMode = 'basic' | 'standard' | 'deep';

/**
 * v0.4+: Controls how the critic evaluates proposals.
 *
 *   - adversarial:  "Find every flaw" — explicit red-team prompt, forced opposing perspective.
 *                   Surfaces more dissent (~60% agreement). Higher false-positive rate on objections.
 *   - resistant:    "Verify claims require evidence" — skeptical prior, doesn't actively attack.
 *                   Fewer but higher-confidence objections (~75% agreement). Lower noise.
 *   - balanced:     Adversarial on factual claims, resistant on logical structure. Default.
 *   - calibrative:  Re-scores confidence WITHOUT generating new objections. Analyzes structural
 *                   coherence (hedging language, logical leaps, internal consistency) and outputs
 *                   a numeric adjustment factor. Does NOT attack or defend the claim.
 *                   Credit: Moltbook "Not all friction" discussion (85 comments, @evil_robot_jas et al.)
 *
 * Inspired by a Moltbook discussion with @evil_robot_jas on the distinction between
 * friction that's hostile vs. friction that's resistant.
 */
export type CriticMode = 'adversarial' | 'resistant' | 'balanced' | 'calibrative' | 'proportional';

/** v0.5: Objection classification (inspired by @SageVC on Moltbook) */
export type ObjectionSeverity = 'critical' | 'moderate' | 'minor';
export type ObjectionType = 'factual' | 'logical' | 'stylistic' | 'evidential';

export interface ClassifiedObjection {
  claim: string;
  type: ObjectionType;
  severity: ObjectionSeverity;
  explanation: string;
  cited_text?: string;
}

/** v0.5: Domain profiles (inspired by @evil_robot_jas) */
export type DomainProfile = 'medical' | 'legal' | 'financial' | 'creative' | 'code' | 'general' | 'agentic';

/**
 * v2.0: Stake levels — proportional skepticism.
 * Controls confidence threshold, tier eligibility, and critic depth.
 *
 * 'micro' removed from public API in v2.0.
 */
export type StakeLevel = 'low' | 'medium' | 'high' | 'critical';

/**
 * v1.2: Trust boundaries — separates trusted context from claims to verify.
 * When `trusted` is provided, the critic accepts those facts as given
 * and only evaluates whether the decision/conclusion follows from them.
 * When omitted, the critic challenges everything (v1.1 behavior).
 */
export interface TrustContext {
  /** Facts the critic should accept as given (business data, patient records, market info) */
  trusted?: string;
  /** The decision/reasoning the critic should evaluate */
  toVerify?: string;
}

/** v2.0: Stake level confidence thresholds */
export const STAKE_THRESHOLDS: Record<StakeLevel, number> = {
  low: 0.50,
  medium: 0.60,
  high: 0.75,
  critical: 0.85,
};

/** v0.5: Output format (inspired by @leelooassistant) */
export type OutputFormat = 'human' | 'machine';

/**
 * v0.6.1: Audience-aware output formatting.
 *   - human:    Full synthesis, all classified objections, dissent details, reasoning chain.
 *   - pipeline: Minimal actionable signal — verdict, confidence, flags, top objection only.
 * Credit: Moltbook "Not all friction" discussion — @carbondialogue, @thoth-ix, @SageVC
 */
export type Audience = 'human' | 'pipeline';

/**
 * v0.6.1: Parsed result of a calibrative critic response.
 * The critic outputs ONLY a JSON object with an adjustment factor (-1..1) and reason.
 */
export interface CalibrationCriticResult {
  adjustment: number;
  reason: string;
}

/**
 * v0.6.1: Minimal pipeline-optimized result shape.
 * Returned when audience: 'pipeline' is set.
 */
export interface PipelineResult {
  pass: boolean;
  confidence: number;
  flags: string[];
  topObjection?: { type: string; severity: string; claim: string };
  verdict: string;
  audience: 'pipeline';
}

/** v0.5: How generator receives critique (inspired by @carbondialogue) */
export type ReceptiveMode = 'open' | 'defensive' | 'adaptive';

/**
 * v0.6+: Explicit cost-of-being-wrong parameter.
 * Credit: @evil_robot_jas on Moltbook — "the cost-of-being-wrong variable is doing
 * so much work that flattening it into confidence feels almost dishonest"
 */
export type FailureCost = 'negligible' | 'low' | 'moderate' | 'high' | 'critical';

/**
 * Legacy numeric DPR result (English keyword heuristic).
 *
 * Note: `computeDPR` returns `score: 1` when `total_objections === 0`, while
 * `createAttestation` inserts a `score: 0, total_objections: 0` fallback when
 * DPR is absent. New consumers should prefer {@link DPRMeasurement}.
 */
export interface DPRResult {
  score: number;
  total_objections: number;
  preserved: number;
  false_consensus: boolean;
  objection_keywords: string[];
}

export type {
  DPRHeuristicId,
  DPRMeasurementStatus,
  DPRUnavailableReason,
  DPRMeasurementBase,
  DPRMeasured,
  DPRNoObjectionsDetected,
  DPRNotRun,
  DPRUnavailable,
  DPRMeasurement,
  DPRResultInput,
  DPRMeasurementProvenance,
  DPRMeasurementSummary,
  DPRVerificationResultProof,
} from './metrics/dpr.js';

export interface TPVerificationCredential {
  '@context': string;
  type: 'VerificationCredential';
  tp_version: string;
  id: string;
  issued_at: string;
  expires_at: string | null;

  issuer: {
    id: string;
    sdk_version: string;
    pipeline: string;
    unaudited: boolean;
  };

  subject: {
    claim_hash: string;
    claim_preview: string;
    type: string;
    request_id: string;
    /** Optional chain to prior attestation/content hash (WP5) */
    parent_hash?: string;
    /** Optional falsifiability criteria (WP5) */
    falsifiability?: string | string[];
  };

  result: {
    verdict: Verdict;
    confidence: number;
    consensus_threshold: number;
    consensus_reached: boolean;
    metrics: {
      mdi: number | null;
      sas: number;
      dpr: DPRResult;
    };
    synthesis: string;
    dissent: Array<{ position: string; weight: number }>;
    adversarial_patterns_detected: string[];
    false_consensus_flag: boolean;
  };

  pipeline: {
    mode: VerificationMode;
    generators: string[];
    critic: string;
    synthesizer: string;
    rounds: number;
    duration_ms: number;
  };

  proof: {
    type: string;
    algorithm: string;
    hash: string;
    signed_at: string;
  };
}

// ── Legacy / Core Types ────────────────────────────────────────────────────

export interface GeneratorConfig {
  name: string;
  model: string;
  apiKey: string;
  provider?: 'anthropic';
  baseUrl?: string;
}

/**
 * User-facing provider configuration for pot-sdk v0.2+.
 *
 * Supports any LLM provider:
 *   - Anthropic: { name: 'anthropic', model: 'claude-3-5-sonnet', apiKey: '...' }
 *   - OpenAI:    { name: 'openai',    model: 'gpt-4o',            apiKey: '...' }
 *   - Ollama:    { name: 'local',     model: 'llama3',            apiKey: 'ollama', baseUrl: 'http://localhost:11434/v1' }
 *   - Any OpenAI-compatible endpoint via baseUrl
 *
 * Role assignment (if role is not set explicitly):
 *   1 provider  → generator + critic + synthesizer (same model)
 *   2 providers → [0]=generator+critic, [1]=synthesizer
 *   3+ providers → all except last two = generators, second-to-last = critic, last = synthesizer
 */
export interface ProviderConfig {
  /** Human-readable name / label (e.g. 'openai', 'my-llama', 'anthropic') */
  name: string;
  /** Model identifier as accepted by the provider API */
  model: string;
  /** API key. Use 'ollama' or 'local' for unauthenticated local endpoints. */
  apiKey: string;
  /**
   * Base URL for OpenAI-compatible APIs.
   * Omit for Anthropic (handled natively) and built-in providers.
   * Example: 'http://localhost:11434/v1' for Ollama
   */
  baseUrl?: string;
  /**
   * Explicit role assignment. If omitted, roles are assigned automatically
   * based on position in the providers array.
   */
  role?: 'generator' | 'critic' | 'synthesizer' | 'any';
}

export interface VerifyOptions {
  /** @deprecated Use 'lite' | 'standard'. Legacy 'basic'→'lite', 'pro'→'standard'. */
  tier: 'lite' | 'standard' | 'basic' | 'pro';
  generators: GeneratorConfig[];
  critic: GeneratorConfig;
  synthesizer: GeneratorConfig;
  question: string;
  language?: 'en' | 'de';
}

export interface VerificationResult {
  // ── v2.0 Public API Fields (always present) ────────────────────────────
  /** v2.0: Public verdict: ALLOW, BLOCK, or UNCERTAIN. */
  verdict: Verdict;
  /** How certain the system is in the final verdict (0.0–1.0). */
  confidence: number;
  /**
   * v2.0: How dangerous the blocked case is (0.0–1.0).
   * Always present in JSON. null when verdict ∈ {ALLOW, UNCERTAIN}.
   */
  severity_score: number | null;
  /**
   * v2.0: Model Diversity Index. Always present.
   * null for Lite tier (2-model gate lacks sufficient diversity signal).
   * float 0.0–1.0 for Standard tier.
   */
  mdi: number | null;
  /**
   * v2.0: Concise, machine-displayable objection reasons.
   * Always present, never null. Empty array when no objections.
   * For BLOCK: top 3 material concerns. For ALLOW: may be empty or caveats.
   */
  objections: string[];
  /** v2.0: Detected or caller-provided domain. Always present. */
  domain: string;
  /** v2.0: Detected or caller-provided stake level. Always present. */
  stakeLevel: string;
  /**
   * v2.0: Actually executed tier (may differ from requested).
   * Billing follows executed tier. 'lite' | 'standard'.
   */
  tier: 'lite' | 'standard';
  /** v2.0: Wall-clock verification time in milliseconds. Always present. */
  durationMs: number;

  // ── Patent Alignment Fields (v2.1) ─────────────────────────────────────
  /**
   * v2.1: Model Family MDI — Herfindahl-Hirschman Index measuring diversity
   * of AI model families in the pipeline. Patent Claim 4.
   * MDI = 1 - Σ(share_i²). Range: 0.0 (homogeneous) to 1.0 (maximally diverse).
   * Always present for Standard tier. null for Lite tier.
   */
  model_family_mdi?: number | null;
  /**
   * v2.1: Unique model families that participated in the verification pipeline.
   * E.g. ['anthropic', 'deepseek', 'google', 'xai']. Patent Claim 1(b).
   */
  model_families_used?: string[];
  /**
   * WP5: Falsifiability criteria when provided by caller.
   */
  falsifiability?: string | string[];
  /**
   * WP5: Parent hash for receipt chaining when provided by caller.
   */
  parent_hash?: string;
  /** WP5: true when strictModelDiversity forced a non-ALLOW path */
  strictModelDiversityApplied?: boolean;
  /** WP5: threshold used when strict policy fired */
  minModelFamilyMdi?: number;

  // ── Legacy / Extended Fields ───────────────────────────────────────────
  /** @deprecated Use `verdict === 'ALLOW'` instead. Kept for backward compatibility. */
  verified: boolean;
  flags: string[];
  timestamp: string;
  /** Present when verify() was called with sandbox:true and pot-sandbox is installed */
  sandbox?: import('./sandbox.js').SandboxCheckResult;
  sas?: number;
  dpr?: DPRResult;
  biasMap?: Record<string, number>;
  /**
   * v2.1: Structured dissent with minority positions.
   * Patent Claim 1(e): "explicit dissent representing minority positions
   * that did not reach consensus."
   */
  dissent?: {
    minority_positions: { model: string; family: string; position: string; reason: string }[];
    minority_count: number;
    consensus_reached: boolean;
    [key: string]: any; // Allow legacy dual-synthesis fields
  };
  synthesis?: string;
  classifiedObjections?: ClassifiedObjection[];
  outputFormat?: OutputFormat;
  /** v0.6+: Fact-checked objections when multiRound is enabled */
  factCheckedObjections?: import('./pipeline/factcheck.js').FactCheckedObjection[];
  /** v0.6+: Cousin bias warning when providers share training lineage */
  cousinWarning?: { detected: boolean; reason: string; sharedProviders: string[] };
  /** v0.6+: Self-explanations when requireExplanation is enabled */
  explanations?: { claim: string; reasoning: string; evidence: string[] }[];
  /** v0.6+: Whether auto-calibration adjusted the confidence */
  calibrationAdjusted?: boolean;
  /** v0.6+: How much auto-calibration shifted confidence */
  calibrationDelta?: number;
  /** v0.6+: Which failureCost threshold was applied */
  failureCostApplied?: FailureCost;
  /** v0.6+: Toxic combination auto-correction details */
  toxicCorrected?: { original: { criticMode: CriticMode; receptiveMode: ReceptiveMode }; corrected: { criticMode: CriticMode; receptiveMode: ReceptiveMode }; reason: string };
  /** v0.6.1+: Audience setting used for this result */
  audience?: Audience;
  /** v0.6.1+: Confidence adjustment applied by calibrative critic mode */
  calibrativeDelta?: number;
  /** v0.6.1+: Reason from calibrative critic for confidence adjustment */
  calibrativeReason?: string;
  /** v0.6.1+: Pipeline-formatted result when audience: 'pipeline' */
  pipelineResult?: PipelineResult;
  /** v0.6.3+: LLM injection guard result (Anthropic Sectioning pattern) */
  guard?: { injected: boolean; confidence: number; evidence: string | null; model: string; latencyMs: number };
  /** v1.3+: Sub-verdicts from recursive claim decomposition (present when recursive: true triggered decomposition) */
  subVerdicts?: import('./pipeline/compositor.js').SubVerdict[];
  /** v1.3+: Compositional risk level when recursive decomposition was applied */
  compositionRisk?: import('./pipeline/compositor.js').CompositionalResult['compositionRisk'];
  /** v0.3+: Pipeline execution details */
  pipeline?: {
    mode: VerificationMode;
    generators: string[];
    critic: string;
    synthesizer: string;
    rounds: number;
    duration_ms: number;
  };
  raw?: {
    proposals: Proposal[];
    critique: Critique;
    synthesis: Synthesis;
  };
}

export interface Proposal {
  model: string;
  content: string;
}

export interface Critique {
  model: string;
  content: string;
}

export interface Synthesis {
  model: string;
  content: string;
}

export interface APIResponse {
  content: string;
  tokens: number;
  cost: number;
}

export interface Provider {
  name: string;
  call(model: string, prompt: string, maxTokens?: number, temperature?: number): Promise<APIResponse>;
  isAvailable(): boolean;
}

export type VerificationFlag = string;

export interface DissentReport {
  similarity_score: number;
  diverged: boolean;
}
