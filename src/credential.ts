/**
 * TP-VC Verification — v0.3
 *
 * Verify the integrity and validity of a received Verification Credential.
 * Used by agents consuming TP-VCs from other agents.
 */

import { createHash } from 'crypto';
import type { TPVerificationCredential } from './types.js';
import { canonicalizeForAlgorithm, DIGEST_ALG_JCS, DIGEST_ALG_LEGACY } from './schema.js';
import {
  adaptDPRResult,
  DPR_HEURISTIC_ID,
  DPR_MEASUREMENT_VERSION,
} from './metrics/dpr.js';
import type { DPRMeasurement } from './metrics/dpr.js';

/**
 * Valid (proof.type, proof.algorithm) pairs.
 * Both fields must agree; a mismatch is treated as malformed.
 *
 * Historical variants:
 * - 'SHA256-Canonical' (pre-#6, published rc.2)
 * - 'SHA256-Canonical-Digest' (post-#6, current master)
 */
const VALID_TYPE_ALG_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['SHA256-Canonical', DIGEST_ALG_LEGACY],
  ['SHA256-Canonical-Digest', DIGEST_ALG_LEGACY],
  ['SHA256-JCS-Digest', DIGEST_ALG_JCS],
];

function isValidTypeAlgPair(type: string | undefined, algorithm: string | undefined): boolean {
  if (!type || !algorithm) return false;
  return VALID_TYPE_ALG_PAIRS.some(([t, a]) => t === type && a === algorithm);
}

export interface CredentialVerifyResult {
  /** Overall validity (hash matches + not expired + well-formed) */
  valid: boolean;
  /** Whether the proof hash matches the VC body */
  hash_match: boolean;
  /** Recomputed hash of the VC body */
  current_hash: string;
  /** Hash from the VC's proof field */
  expected_hash: string;
  /** Whether the credential has expired */
  expired: boolean;
  /** Human-readable status */
  status: 'valid' | 'hash-mismatch' | 'expired' | 'malformed';
}

/**
 * Verify a ThoughtProof Verification Credential (TP-VC).
 *
 * Checks:
 * 1. Structure — required fields present
 * 2. Integrity — content digest matches canonical body (SHA-256, NOT a signature)
 * 3. Expiry — not past expires_at
 *
 * IMPORTANT: This verifies **integrity only** (bytes unaltered, not expired).
 * It does NOT verify **authenticity** (who issued this record). The `proof`
 * field is a content-binding digest, not a cryptographic signature. Anyone
 * can compute the same digest over the same body. For issuer authentication,
 * use a signed attestation (EAS, Ed25519) instead.
 *
 * @example
 * ```typescript
 * const check = verifyCredential(vc);
 * if (check.valid) {
 *   // VC body is untampered and not expired — but NOT cryptographically authenticated
 * }
 * ```
 */
export function verifyCredential(vc: TPVerificationCredential): CredentialVerifyResult {
  // Malformed check — structure
  if (!vc || !vc.proof || !vc.proof.hash || !vc.type || vc.type !== 'VerificationCredential') {
    return {
      valid: false,
      hash_match: false,
      current_hash: '',
      expected_hash: vc?.proof?.hash || '',
      expired: false,
      status: 'malformed',
    };
  }

  // Malformed check — proof.type ↔ proof.algorithm consistency (fail-closed)
  if (!isValidTypeAlgPair(vc.proof.type, vc.proof.algorithm)) {
    return {
      valid: false,
      hash_match: false,
      current_hash: '',
      expected_hash: vc.proof.hash,
      expired: false,
      status: 'malformed',
    };
  }

  // Check expiry
  const expired = vc.expires_at ? new Date(vc.expires_at) < new Date() : false;

  // Recompute hash over VC body (everything except `proof`).
  // Dual-path: JCS for pot-jcs-sha256-v1, legacy key-sort for historical digests.
  // canonicalizeForAlgorithm throws on unsupported algorithm — already validated above.
  const { proof, ...body } = vc;
  const canonical = canonicalizeForAlgorithm(body, vc.proof.algorithm);
  const currentHash = `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
  const hashMatch = currentHash === vc.proof.hash;

  if (expired) {
    return {
      valid: false,
      hash_match: hashMatch,
      current_hash: currentHash,
      expected_hash: vc.proof.hash,
      expired: true,
      status: 'expired',
    };
  }

  return {
    valid: hashMatch,
    hash_match: hashMatch,
    current_hash: currentHash,
    expected_hash: vc.proof.hash,
    expired: false,
    status: hashMatch ? 'valid' : 'hash-mismatch',
  };
}

/**
 * Project the DPR field of a Verification Credential into a {@link DPRMeasurement}
 * after verifying the credential's integrity via {@link verifyCredential}.
 * Verification is always performed internally; there is no parameter to
 * supply a precomputed verification result.
 *
 * Never mutates the credential, its stored numeric DPR values, or its proof hash.
 * Unverified, tampered, expired, or malformed credentials (including ones whose
 * verification throws) return `status: 'unavailable', reason: 'unverified_credential', score: null`.
 *
 * The credential hash verifies content, not execution. A verified VC is therefore
 * never treated as proof that DPR ran:
 * - legacy 0/0 placeholder (score 0) -> `unavailable` / `legacy_default`
 * - zero denominator with score 1 -> `unavailable` / `unverified_zero_denominator`
 * - total_objections >= 1 with consistent values -> `measured` with the exact stored score
 * It never returns `no_objections_detected`. No VC field is added or changed.
 */
export function adaptCredentialDPR(vc: TPVerificationCredential): DPRMeasurement {
  // Always verify here; no caller-supplied verification result can bypass this check.
  // Malformed / non-canonicalizable VCs (e.g. JCS with NaN) must never throw out of the adapter.
  let check: CredentialVerifyResult;
  try {
    check = verifyCredential(vc);
  } catch (err) {
    return {
      version: DPR_MEASUREMENT_VERSION,
      heuristic: DPR_HEURISTIC_ID,
      status: 'unavailable',
      score: null,
      reason: 'unverified_credential',
      detail: `Credential verification threw: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!check.valid) {
    return {
      version: DPR_MEASUREMENT_VERSION,
      heuristic: DPR_HEURISTIC_ID,
      status: 'unavailable',
      score: null,
      reason: 'unverified_credential',
      detail: `Credential verification failed: ${check.status}`,
    };
  }

  // Integrity verification proves the stored content is unaltered, NOT that DPR
  // actually executed. Therefore no execution proof is passed: a zero denominator
  // can only ever become legacy_default (score 0) or unverified_zero_denominator (score 1).
  return adaptDPRResult(vc.result?.metrics?.dpr, { source: 'credential' });
}
