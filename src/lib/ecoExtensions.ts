/**
 * Declarative Extensions & Creators Registry contracts.
 *
 * Pure, dependency-free domain rules shared by frontend, Express, and Cloudflare Worker:
 * - Extension types & strict trust boundaries (no arbitrary server code inside Draftwork Core)
 * - Permission scopes with explicit risk tiers
 * - Manifest validation (slug, semver, SPDX license, safe URLs, dependency grammar, secret-leak guard)
 * - Qualification ladder transitions (submitted -> listed -> verified -> featured)
 * - Version comparison & compatibility checks
 */

import type { ExtensionQualificationStatus } from './ecosystem';

export const DRAFTWORK_EXTENSION_API_VERSION = '1.0.0';

export type ExtensionKind =
  | 'ui_widget'
  | 'workflow_template'
  | 'documentation_theme'
  | 'integration_adapter'
  | 'nysor_block_pack';

export const EXTENSION_KIND_META: Record<
  ExtensionKind,
  {
    label: string;
    description: string;
    trustBoundary: string;
    maxPermissionRisk: PermissionRisk;
  }
> = {
  ui_widget: {
    label: 'UI widget',
    description: 'Declarative workspace panel or view component with read-only metadata.',
    trustBoundary: 'Isolated client boundary — cannot access auth tokens, private DB tables, or server runtimes.',
    maxPermissionRisk: 'medium',
  },
  workflow_template: {
    label: 'Workflow template',
    description: 'Reusable milestone, task checklist, and review structure for new projects.',
    trustBoundary: 'Pure declarative JSON/schema — zero executable scripts.',
    maxPermissionRisk: 'low',
  },
  documentation_theme: {
    label: 'Documentation theme',
    description: 'Accessible typography, layout, and section presets for project docs and portfolios.',
    trustBoundary: 'Declarative CSS token presets — no arbitrary script execution.',
    maxPermissionRisk: 'low',
  },
  integration_adapter: {
    label: 'Integration adapter',
    description: 'Manifested bridge connecting Draftwork events to an external service or webhook.',
    trustBoundary: 'External host boundary — requires explicit network scope and verified review before broad use.',
    maxPermissionRisk: 'high',
  },
  nysor_block_pack: {
    label: 'Nysor block pack',
    description: 'Declarative catalog of computational blocks and Dissolvers for standalone Nysor runtimes.',
    trustBoundary: 'Executes exclusively inside an independent Nysor runtime, never inside Draftwork Core.',
    maxPermissionRisk: 'high',
  },
};

export type PermissionRisk = 'low' | 'medium' | 'high';

export type ExtensionPermissionScope =
  | 'read:public_projects'
  | 'read:profile'
  | 'write:project_notes'
  | 'read:project_tasks'
  | 'network:external_api'
  | 'compute:nysor_runtime'
  | 'workspace:env_access';

export const EXTENSION_PERMISSION_SCOPES: Record<
  ExtensionPermissionScope,
  { label: string; risk: PermissionRisk; description: string }
> = {
  'read:public_projects': {
    label: 'Read public projects',
    risk: 'low',
    description: 'Access publicly listed project metadata, milestones, and tags.',
  },
  'read:profile': {
    label: 'Read public profile',
    risk: 'low',
    description: 'Display basic creator or contributor identity without private email or credentials.',
  },
  'read:project_tasks': {
    label: 'Read project tasks',
    risk: 'medium',
    description: 'Read task status and assignments inside projects where a user enables the extension.',
  },
  'write:project_notes': {
    label: 'Write project notes',
    risk: 'medium',
    description: 'Create or update draft documentation notes within an authorized project.',
  },
  'network:external_api': {
    label: 'External network requests',
    risk: 'high',
    description: 'Communicate with explicitly declared third-party HTTPS endpoints.',
  },
  'compute:nysor_runtime': {
    label: 'Standalone Nysor runtime',
    risk: 'high',
    description: 'Submit declared graph jobs to an external user-bound Nysor engine.',
  },
  'workspace:env_access': {
    label: 'Cloud workspace configuration',
    risk: 'high',
    description: 'Attach environment metadata to a provisioned Linux workspace.',
  },
};

const RISK_ORDER: Record<PermissionRisk, number> = { low: 1, medium: 2, high: 3 };

export const ALLOWED_SPDX_LICENSES = [
  'MIT',
  'Apache-2.0',
  'BSD-3-Clause',
  'ISC',
  'MPL-2.0',
  'GPL-3.0-only',
  'AGPL-3.0-only',
  'CC-BY-4.0',
  'UNLICENSED',
] as const;

export interface ExtensionDependency {
  slug: string;
  versionRange: string;
}

export interface ExtensionManifestInput {
  slug: string;
  name: string;
  kind: ExtensionKind;
  version: string;
  summary: string;
  description: string;
  license: string;
  repositoryUrl?: string | null;
  documentationUrl?: string | null;
  changelog?: string;
  permissions: ExtensionPermissionScope[];
  dependencies: ExtensionDependency[];
  minDraftworkApiVersion: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,47}$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const DEP_RANGE_RE = /^(?:\^|~|>=|=)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const EMBEDDED_SECRET_RE = /\b(?:sk-[a-zA-Z0-9]{16,}|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/;

export function isValidSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw || !raw.trim()) return true;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isValidExtensionSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

export function isValidSemver(version: string): boolean {
  return SEMVER_RE.test(version);
}

export function compareSemver(a: string, b: string): number {
  const parse = (version: string) => {
    const match = SEMVER_RE.exec(version);
    if (!match) {
      throw new TypeError(`Invalid semantic version: ${version}`);
    }
    return {
      core: [match[1], match[2], match[3]],
      prerelease: match[4]?.split('.') ?? null,
    };
  };

  // Compare decimal strings without losing precision for large SemVer identifiers.
  const compareNumericStrings = (left: string, right: string): number => {
    const normalizedLeft = left.replace(/^0+(?=\\d)/, '');
    const normalizedRight = right.replace(/^0+(?=\\d)/, '');
    if (normalizedLeft.length !== normalizedRight.length) {
      return normalizedLeft.length > normalizedRight.length ? 1 : -1;
    }
    if (normalizedLeft === normalizedRight) return 0;
    return normalizedLeft > normalizedRight ? 1 : -1;
  };

  const compareIdentifiers = (left: string, right: string): number => {
    const leftNumeric = /^\\d+$/.test(left);
    const rightNumeric = /^\\d+$/.test(right);
    if (leftNumeric && rightNumeric) return compareNumericStrings(left, right);
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    if (left === right) return 0;
    return left > right ? 1 : -1;
  };

  const left = parse(a);
  const right = parse(b);

  for (let i = 0; i < 3; i += 1) {
    const order = compareNumericStrings(left.core[i], right.core[i]);
    if (order !== 0) return order;
  }

  // A normal release has higher precedence than any prerelease of that release.
  if (left.prerelease === null && right.prerelease === null) return 0;
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;

  const sharedLength = Math.min(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < sharedLength; i += 1) {
    const order = compareIdentifiers(left.prerelease[i], right.prerelease[i]);
    if (order !== 0) return order;
  }
  if (left.prerelease.length === right.prerelease.length) return 0;
  return left.prerelease.length > right.prerelease.length ? 1 : -1;
}

export function checkPermissionBoundary(
  kind: ExtensionKind,
  permissions: readonly ExtensionPermissionScope[],
): { ok: boolean; violations: string[] } {
  const meta = EXTENSION_KIND_META[kind];
  const maxRank = RISK_ORDER[meta.maxPermissionRisk];
  const violations: string[] = [];

  for (const scope of permissions) {
    const spec = EXTENSION_PERMISSION_SCOPES[scope];
    if (!spec) {
      violations.push(`Unknown permission scope: ${String(scope)}`);
      continue;
    }
    if (RISK_ORDER[spec.risk] > maxRank) {
      violations.push(
        `${meta.label} cannot declare high-boundary scope "${scope}" (${spec.risk} risk exceeds ${meta.maxPermissionRisk}).`,
      );
    }
    if (scope === 'compute:nysor_runtime' && kind !== 'nysor_block_pack' && kind !== 'integration_adapter') {
      violations.push(`Only Nysor block packs or integration adapters may request "${scope}".`);
    }
    if (scope === 'workspace:env_access' && kind !== 'integration_adapter') {
      violations.push(`Only integration adapters may request "${scope}".`);
    }
  }
  return { ok: violations.length === 0, violations };
}

export function computeHighestPermissionRisk(
  permissions: readonly ExtensionPermissionScope[],
): PermissionRisk {
  let highest: PermissionRisk = 'low';
  for (const scope of permissions) {
    const spec = EXTENSION_PERMISSION_SCOPES[scope];
    if (spec && RISK_ORDER[spec.risk] > RISK_ORDER[highest]) {
      highest = spec.risk;
    }
  }
  return highest;
}

export function validateExtensionManifest(input: ExtensionManifestInput): {
  ok: boolean;
  errors: string[];
  highestRisk: PermissionRisk;
} {
  const errors: string[] = [];
  if (!isValidExtensionSlug(input.slug)) {
    errors.push('Slug must be 3–48 lowercase letters, numbers, or hyphens.');
  }
  if (!input.name || input.name.trim().length < 3 || input.name.trim().length > 64) {
    errors.push('Name must be between 3 and 64 characters.');
  }
  if (!(input.kind in EXTENSION_KIND_META)) {
    errors.push('Unsupported extension type.');
  }
  if (!isValidSemver(input.version)) {
    errors.push('Version must follow semantic versioning (e.g. 1.0.0).');
  }
  if (!isValidSemver(input.minDraftworkApiVersion)) {
    errors.push('Minimum Draftwork API version must follow semantic versioning.');
  }
  if (!input.summary || input.summary.trim().length < 12 || input.summary.trim().length > 160) {
    errors.push('Summary must be between 12 and 160 characters.');
  }
  if (!input.description || input.description.trim().length < 24 || input.description.trim().length > 3000) {
    errors.push('Description must be between 24 and 3000 characters.');
  }
  if (!ALLOWED_SPDX_LICENSES.includes(input.license as (typeof ALLOWED_SPDX_LICENSES)[number])) {
    errors.push('License must be a recognized SPDX identifier.');
  }
  if (!isValidSafeHttpsUrl(input.repositoryUrl)) {
    errors.push('Repository URL must use http:// or https://.');
  }
  if (!isValidSafeHttpsUrl(input.documentationUrl)) {
    errors.push('Documentation URL must use http:// or https://.');
  }
  if (input.permissions.length > 7) {
    errors.push('Maximum 7 declared permission scopes per manifest.');
  }
  const uniquePerms = [...new Set(input.permissions)];
  const boundary =
    input.kind in EXTENSION_KIND_META
      ? checkPermissionBoundary(input.kind, uniquePerms)
      : { ok: false, violations: ['Invalid extension type.'] };
  errors.push(...boundary.violations);

  if (input.dependencies.length > 10) {
    errors.push('Maximum 10 declared dependencies per manifest.');
  }
  for (const dep of input.dependencies) {
    if (!isValidExtensionSlug(dep.slug)) {
      errors.push(`Invalid dependency slug "${dep.slug}".`);
    }
    if (dep.slug === input.slug) {
      errors.push('An extension cannot depend on itself.');
    }
    if (!DEP_RANGE_RE.test(dep.versionRange)) {
      errors.push(`Invalid dependency version range "${dep.versionRange}" for "${dep.slug}".`);
    }
  }

  const combinedText = [input.summary, input.description, input.changelog ?? ''].join('\n');
  if (EMBEDDED_SECRET_RE.test(combinedText)) {
    errors.push('Manifest text appears to contain an embedded API key or token. Remove credentials before publishing.');
  }

  return {
    ok: errors.length === 0,
    errors,
    highestRisk: computeHighestPermissionRisk(uniquePerms),
  };
}

export function isApiCompatible(
  minRequiredVersion: string,
  runtimeApiVersion = DRAFTWORK_EXTENSION_API_VERSION,
): boolean {
  if (!isValidSemver(minRequiredVersion) || !isValidSemver(runtimeApiVersion)) return false;
  return compareSemver(runtimeApiVersion, minRequiredVersion) >= 0;
}

export function canTransitionQualification(input: {
  from: ExtensionQualificationStatus;
  to: ExtensionQualificationStatus;
  actorRole: 'user' | 'moderator' | 'admin';
}): { ok: boolean; reason?: string } {
  const { from, to, actorRole } = input;
  if (from === to) {
    return { ok: false, reason: `Extension is already ${from}.` };
  }
  const isReviewer = actorRole === 'moderator' || actorRole === 'admin';

  // Creators may only request moving a draft from submitted -> listed (unverified)
  if (!isReviewer) {
    if (from === 'submitted' && to === 'listed') {
      return { ok: true };
    }
    return {
      ok: false,
      reason: 'Only platform moderators or administrators can verify, feature, or downgrade extensions.',
    };
  }

  const allowed: Record<ExtensionQualificationStatus, ExtensionQualificationStatus[]> = {
    submitted: ['listed'],
    listed: ['submitted', 'verified'],
    verified: ['listed', 'featured'],
    featured: ['verified', 'listed'],
  };
  if (!allowed[from].includes(to)) {
    return {
      ok: false,
      reason: `Cannot move extension directly from "${from}" to "${to}". Follow the qualification ladder sequentially.`,
    };
  }
  return { ok: true };
}
