/**
 * Shared execution isolation constants and capability descriptor for THE ACADEMY.
 *
 * Security invariant:
 * Arbitrary learner code NEVER runs in the Express server or Cloudflare API Worker.
 * Browser execution runs in a terminable Worker created inside a sandboxed iframe with an opaque origin and network-denying CSP.
 * Verified server-side execution requires a separately isolated sandbox service configured
 * with explicit runtime, memory, timeout, termination, network, filesystem, and I/O limits.
 */

export const MAX_SANDBOX_CODE_BYTES = 12_000;
export const MAX_SANDBOX_OUTPUT_CHARS = 8_000;
export const MAX_SANDBOX_TESTS = 20;
export const SANDBOX_TIMEOUT_MS = 1_500;
export const MAX_TEST_VALUE_CHARS = 500;

export interface IsolatedServerExecutionRequirements {
  runtimeTimeoutMs: number;
  memoryLimitMb: number;
  allowNetwork: false;
  allowFilesystemWrite: false;
  maxInputBytes: number;
  maxOutputBytes: number;
  requiresHardTermination: true;
}

export const SERVER_VERIFIED_EXECUTION_REQUIREMENTS: Readonly<IsolatedServerExecutionRequirements> = {
  runtimeTimeoutMs: 3_000,
  memoryLimitMb: 128,
  allowNetwork: false,
  allowFilesystemWrite: false,
  maxInputBytes: MAX_SANDBOX_CODE_BYTES,
  maxOutputBytes: MAX_SANDBOX_OUTPUT_CHARS,
  requiresHardTermination: true,
};

export interface VerifiedExecutionCapability {
  configured: boolean;
  mode: 'advisory_local_only' | 'isolated_server_sandbox';
  reason: string;
  requirements: Readonly<IsolatedServerExecutionRequirements>;
}

export function resolveVerifiedExecutionCapability(): VerifiedExecutionCapability {
  return {
    configured: false,
    mode: 'advisory_local_only',
    reason:
      'No isolated server-side code execution service is configured in this runtime. Arbitrary learner code is never executed in the API Worker; local runs remain strictly advisory.',
    requirements: SERVER_VERIFIED_EXECUTION_REQUIREMENTS,
  };
}

export function measureUtf8Bytes(input: string): number {
  return new TextEncoder().encode(input).byteLength;
}

export function validateCodeSubmissionSize(code: string): { ok: true; bytes: number } | { ok: false; error: string } {
  const bytes = measureUtf8Bytes(code);
  if (bytes > MAX_SANDBOX_CODE_BYTES) {
    return {
      ok: false,
      error: `Code submission exceeds the ${MAX_SANDBOX_CODE_BYTES.toLocaleString()} byte limit (${bytes.toLocaleString()} bytes received).`,
    };
  }
  return { ok: true, bytes };
}
