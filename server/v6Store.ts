import crypto from 'node:crypto';
import type express from 'express';
import {
  ALLOWED_SPDX_LICENSES,
  DRAFTWORK_EXTENSION_API_VERSION,
  EXTENSION_KIND_META,
  EXTENSION_PERMISSION_SCOPES,
  canTransitionQualification,
  compareSemver,
  isApiCompatible,
  validateExtensionManifest,
  type ExtensionDependency,
  type ExtensionKind,
  type ExtensionPermissionScope,
  type PermissionRisk,
} from '../src/lib/ecoExtensions.ts';
import {
  CREDIT_POLICY,
  computeBalanceFromLedger,
  getRewardForContributionType,
  validateNewLedgerEntry,
  type CreditEntryReason,
  type CreditLedgerRecord,
} from '../src/lib/ecoCredits.ts';
import { getCloudProviderRegistry, validateCloudGuardrails } from '../src/lib/ecoCloud.ts';
import {
  EXTENSION_QUALIFICATION_TIERS,
  validateRatingActor,
  type ExtensionQualificationStatus,
} from '../src/lib/ecosystem.ts';
import type { PublicUser } from '../src/types/domain.ts';
import type { PreviewStore } from './store.ts';
import type { Phase26Handle } from './phase26Store.ts';

interface ExtensionRecord {
  id: string;
  slug: string;
  creatorUserId: string;
  name: string;
  kind: ExtensionKind;
  summary: string;
  description: string;
  license: string;
  repositoryUrl: string | null;
  documentationUrl: string | null;
  latestVersion: string;
  minDraftworkApiVersion: string;
  permissions: ExtensionPermissionScope[];
  dependencies: ExtensionDependency[];
  highestRisk: PermissionRisk;
  qualificationStatus: ExtensionQualificationStatus;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ExtensionVersionRecord {
  id: string;
  extensionId: string;
  version: string;
  changelog: string;
  minDraftworkApiVersion: string;
  permissions: ExtensionPermissionScope[];
  dependencies: ExtensionDependency[];
  publishedByUserId: string;
  createdAt: string;
}

interface ExtensionInstallationRecord {
  extensionId: string;
  userId: string;
  pinnedVersion: string;
  installedAt: string;
  updatedAt: string;
}

interface QualificationReviewRecord {
  id: string;
  extensionId: string;
  fromStatus: ExtensionQualificationStatus;
  toStatus: ExtensionQualificationStatus;
  reviewerUserId: string;
  reviewerUsername: string;
  note: string;
  createdAt: string;
}

interface ExtensionRatingRecord {
  id: string;
  extensionId: string;
  raterUserId: string;
  raterUsername: string;
  quality: number;
  maintenance: number;
  compatibility: number;
  security: number;
  comment: string;
  createdAt: string;
}

function isReviewer(user: ReturnType<PreviewStore['resolveSession']>): boolean {
  return Boolean(user && (user.platformRole === 'admin' || user.platformRole === 'moderator'));
}

export function registerV6Routes(
  app: express.Application,
  store: PreviewStore,
  requireAuth: (req: express.Request, res: express.Response) => ReturnType<PreviewStore['resolveSession']>,
  deps?: { logAudit?: Phase26Handle['logAudit'] },
) {
  const audit = (
    actor: ReturnType<PreviewStore['resolveSession']>,
    action: string,
    targetType: string,
    targetId: string,
  ) => {
    if (!deps?.logAudit || !actor) return;
    deps.logAudit(store.toPublicUser(actor) as PublicUser, null, action, targetType, targetId);
  };

  const extensions: ExtensionRecord[] = [];
  const versions: ExtensionVersionRecord[] = [];
  const installations: ExtensionInstallationRecord[] = [];
  const qualificationReviews: QualificationReviewRecord[] = [];
  const ratings: ExtensionRatingRecord[] = [];
  const creditLedger: CreditLedgerRecord[] = [];

  // Seed clearly labeled sample declarative extensions tied to existing demo builders
  const seedCreator = (username: string) => store.findUserByUsername(username);
  const elena = seedCreator('elena-vance');
  const marcus = seedCreator('marcus-chen');
  const priya = seedCreator('priya-nair');

  const addSampleExtension = (
    creator: ReturnType<PreviewStore['findUserByUsername']>,
    ext: Omit<ExtensionRecord, 'id' | 'creatorUserId' | 'isSample' | 'createdAt' | 'updatedAt'>,
    changelog: string,
    createdAt: string,
  ) => {
    if (!creator) return;
    const id = `ext-sample-${ext.slug}`;
    extensions.push({
      id,
      creatorUserId: creator.id,
      isSample: true,
      createdAt,
      updatedAt: createdAt,
      ...ext,
    });
    versions.push({
      id: `extv-sample-${ext.slug}-1`,
      extensionId: id,
      version: ext.latestVersion,
      changelog,
      minDraftworkApiVersion: ext.minDraftworkApiVersion,
      permissions: ext.permissions,
      dependencies: ext.dependencies,
      publishedByUserId: creator.id,
      createdAt,
    });
  };

  addSampleExtension(
    elena,
    {
      slug: 'architecture-rfc-templates',
      name: 'Architecture RFC Templates',
      kind: 'workflow_template',
      summary: 'Calm, structured milestone and RFC checklists for collaborative engineering teams.',
      description:
        'Reusable declarative milestone sequences covering problem framing, alternatives considered, rollout safety, and rollback verification. Contains zero executable scripts.',
      license: 'MIT',
      repositoryUrl: 'https://github.com/cold-owl/Nexwork',
      documentationUrl: null,
      latestVersion: '1.2.0',
      minDraftworkApiVersion: '1.0.0',
      permissions: ['read:public_projects'],
      dependencies: [],
      highestRisk: 'low',
      qualificationStatus: 'featured',
    },
    'Added rollback verification checklist section.',
    '2026-10-12T10:00:00Z',
  );

  addSampleExtension(
    marcus,
    {
      slug: 'hardware-bom-summary',
      name: 'Hardware BOM Summary Panel',
      kind: 'ui_widget',
      summary: 'Read-only workspace summary displaying parts cost, power budget, and sourcing notes.',
      description:
        'Declarative workspace panel for hardware and robotics teams tracking bill-of-materials completeness alongside Draftwork milestones. Runs strictly inside an isolated read-only boundary.',
      license: 'Apache-2.0',
      repositoryUrl: null,
      documentationUrl: null,
      latestVersion: '0.9.1',
      minDraftworkApiVersion: '1.0.0',
      permissions: ['read:public_projects', 'read:project_tasks'],
      dependencies: [],
      highestRisk: 'medium',
      qualificationStatus: 'verified',
    },
    'Clarified power-budget formatting for low-voltage rails.',
    '2026-11-04T14:30:00Z',
  );

  addSampleExtension(
    priya,
    {
      slug: 'editorial-changelog-theme',
      name: 'Editorial Changelog Theme',
      kind: 'documentation_theme',
      summary: 'High-contrast, distraction-free typography preset for release notes and case studies.',
      description:
        'Accessible CSS token preset tuned for warm-light and graphite-dark reading modes. Zero external font requests and zero script execution.',
      license: 'CC-BY-4.0',
      repositoryUrl: null,
      documentationUrl: null,
      latestVersion: '1.0.0',
      minDraftworkApiVersion: '1.0.0',
      permissions: ['read:profile'],
      dependencies: [],
      highestRisk: 'low',
      qualificationStatus: 'listed',
    },
    'Initial public listing (unverified community theme).',
    '2026-12-01T08:15:00Z',
  );

  addSampleExtension(
    elena,
    {
      slug: 'nysor-math-signal-pack',
      name: 'Nysor Signal & Math Blocks',
      kind: 'nysor_block_pack',
      summary: 'Declarative catalog of basic signal-processing blocks for standalone Nysor runtimes.',
      description:
        'Catalog manifest describing typed input/output ports and hardware constraint hints for optional standalone Nysor engines (cold-owl/project-nysor). Nothing executes inside Draftwork Core.',
      license: 'MIT',
      repositoryUrl: 'https://github.com/cold-owl/project-nysor',
      documentationUrl: null,
      latestVersion: '0.2.0',
      minDraftworkApiVersion: '1.0.0',
      permissions: ['compute:nysor_runtime'],
      dependencies: [],
      highestRisk: 'high',
      qualificationStatus: 'listed',
    },
    'Updated port schema metadata; awaiting standalone Nysor runtime binding.',
    '2026-12-10T11:45:00Z',
  );

  const enrichExtension = (ext: ExtensionRecord, viewerUserId?: string) => {
    const creator = store.findUserById(ext.creatorUserId);
    const extRatings = ratings.filter((r) => r.extensionId === ext.id);
    const installCount = installations.filter((i) => i.extensionId === ext.id).length;
    const viewerInstall = viewerUserId
      ? installations.find((i) => i.extensionId === ext.id && i.userId === viewerUserId) ?? null
      : null;
    const avg = (picker: (r: ExtensionRatingRecord) => number) =>
      extRatings.length === 0
        ? null
        : Number((extRatings.reduce((s, r) => s + picker(r), 0) / extRatings.length).toFixed(2));

    return {
      ...ext,
      creatorUsername: creator?.username ?? 'unknown',
      creatorDisplayName: creator?.displayName ?? 'Unknown creator',
      installCount,
      isInstalled: Boolean(viewerInstall),
      installedVersion: viewerInstall?.pinnedVersion ?? null,
      updateAvailable: Boolean(
        viewerInstall && compareSemver(ext.latestVersion, viewerInstall.pinnedVersion) > 0,
      ),
      apiCompatible: isApiCompatible(ext.minDraftworkApiVersion),
      ratingCount: extRatings.length,
      averageRatings: {
        quality: avg((r) => r.quality),
        maintenance: avg((r) => r.maintenance),
        compatibility: avg((r) => r.compatibility),
        security: avg((r) => r.security),
      },
    };
  };

  // --- EXTENSIONS & CREATORS REGISTRY ---
  app.get('/api/extensions/meta', (_req, res) => {
    res.json({
      apiVersion: DRAFTWORK_EXTENSION_API_VERSION,
      kinds: EXTENSION_KIND_META,
      permissions: EXTENSION_PERMISSION_SCOPES,
      licenses: ALLOWED_SPDX_LICENSES,
      qualificationTiers: EXTENSION_QUALIFICATION_TIERS,
      trustNote:
        'Declarative registry only. Draftwork never executes arbitrary uploaded extension code inside its core runtime or Workers.',
    });
  });

  app.get('/api/extensions', (req, res) => {
    const viewer = store.resolveSession(
      req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim(),
    );
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const kind = typeof req.query.kind === 'string' ? req.query.kind : 'all';
    const qualification = typeof req.query.qualification === 'string' ? req.query.qualification : 'all';
    const creator = typeof req.query.creator === 'string' ? req.query.creator.trim().toLowerCase() : '';

    const filtered = extensions.filter((ext) => {
      // Only show unapproved 'submitted' drafts to their creator or reviewers
      if (ext.qualificationStatus === 'submitted') {
        if (!viewer || (viewer.id !== ext.creatorUserId && !isReviewer(viewer))) return false;
      }
      if (kind !== 'all' && ext.kind !== kind) return false;
      if (qualification === 'verified_only' && ext.qualificationStatus !== 'verified' && ext.qualificationStatus !== 'featured') {
        return false;
      }
      if (qualification !== 'all' && qualification !== 'verified_only' && ext.qualificationStatus !== qualification) {
        return false;
      }
      if (creator) {
        const owner = store.findUserById(ext.creatorUserId);
        if (!owner || owner.username.toLowerCase() !== creator) return false;
      }
      if (q) {
        const hay = `${ext.name} ${ext.slug} ${ext.summary} ${ext.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    res.json({
      extensions: filtered
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((e) => enrichExtension(e, viewer?.id)),
    });
  });

  app.get('/api/extensions/me/installed', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const myInstalls = installations.filter((i) => i.userId === user.id);
    const list = myInstalls
      .map((inst) => {
        const ext = extensions.find((e) => e.id === inst.extensionId);
        return ext ? enrichExtension(ext, user.id) : null;
      })
      .filter(Boolean);
    res.json({ extensions: list });
  });

  app.get('/api/extensions/me/published', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const list = extensions
      .filter((e) => e.creatorUserId === user.id)
      .map((e) => enrichExtension(e, user.id));
    res.json({ extensions: list });
  });

  app.post('/api/extensions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = req.body ?? {};
    const slug = String(body.slug ?? '').trim().toLowerCase();
    const manifestInput = {
      slug,
      name: String(body.name ?? '').trim(),
      kind: String(body.kind ?? '') as ExtensionKind,
      version: String(body.version ?? '').trim(),
      summary: String(body.summary ?? '').trim(),
      description: String(body.description ?? '').trim(),
      license: String(body.license ?? '').trim(),
      repositoryUrl: body.repositoryUrl ? String(body.repositoryUrl).trim() : null,
      documentationUrl: body.documentationUrl ? String(body.documentationUrl).trim() : null,
      changelog: body.changelog ? String(body.changelog).trim() : 'Initial submission.',
      permissions: Array.isArray(body.permissions) ? [...new Set(body.permissions.map(String))] as ExtensionPermissionScope[] : [],
      dependencies: Array.isArray(body.dependencies)
        ? body.dependencies
            .filter((d: unknown) => d && typeof d === 'object')
            .map((d: Record<string, unknown>) => ({
              slug: String(d.slug ?? '').trim().toLowerCase(),
              versionRange: String(d.versionRange ?? '').trim(),
            }))
        : [],
      minDraftworkApiVersion: String(body.minDraftworkApiVersion ?? DRAFTWORK_EXTENSION_API_VERSION).trim(),
    };

    const validation = validateExtensionManifest(manifestInput);
    if (!validation.ok) {
      res.status(400).json({ error: validation.errors[0], errors: validation.errors });
      return;
    }
    if (extensions.some((e) => e.slug === slug)) {
      res.status(409).json({ error: `Extension slug "${slug}" is already taken.` });
      return;
    }

    const now = new Date().toISOString();
    const ext: ExtensionRecord = {
      id: `ext-${crypto.randomUUID()}`,
      slug: manifestInput.slug,
      creatorUserId: user.id,
      name: manifestInput.name,
      kind: manifestInput.kind,
      summary: manifestInput.summary,
      description: manifestInput.description,
      license: manifestInput.license,
      repositoryUrl: manifestInput.repositoryUrl,
      documentationUrl: manifestInput.documentationUrl,
      latestVersion: manifestInput.version,
      minDraftworkApiVersion: manifestInput.minDraftworkApiVersion,
      permissions: manifestInput.permissions,
      dependencies: manifestInput.dependencies,
      highestRisk: validation.highestRisk,
      // New creator submissions always start unverified as 'submitted'
      qualificationStatus: 'submitted',
      isSample: false,
      createdAt: now,
      updatedAt: now,
    };
    extensions.unshift(ext);
    versions.push({
      id: `extv-${crypto.randomUUID()}`,
      extensionId: ext.id,
      version: manifestInput.version,
      changelog: manifestInput.changelog,
      minDraftworkApiVersion: manifestInput.minDraftworkApiVersion,
      permissions: manifestInput.permissions,
      dependencies: manifestInput.dependencies,
      publishedByUserId: user.id,
      createdAt: now,
    });
    audit(user, 'extension.submitted', 'extension', ext.id);
    res.status(201).json({ extension: enrichExtension(ext, user.id) });
  });

  app.get('/api/extensions/:slug', (req, res) => {
    const viewer = store.resolveSession(
      req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim(),
    );
    const ext = extensions.find((e) => e.slug === req.params.slug);
    if (!ext) {
      res.status(404).json({ error: 'Extension not found.' });
      return;
    }
    if (
      ext.qualificationStatus === 'submitted' &&
      (!viewer || (viewer.id !== ext.creatorUserId && !isReviewer(viewer)))
    ) {
      res.status(404).json({ error: 'Extension not found.' });
      return;
    }
    const extVersions = versions
      .filter((v) => v.extensionId === ext.id)
      .sort((a, b) => compareSemver(b.version, a.version));
    const extReviews = qualificationReviews
      .filter((r) => r.extensionId === ext.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const extRatings = ratings
      .filter((r) => r.extensionId === ext.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      extension: enrichExtension(ext, viewer?.id),
      versions: extVersions,
      qualificationReviews: extReviews,
      ratings: extRatings,
    });
  });

  app.post('/api/extensions/:slug/versions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ext = extensions.find((e) => e.slug === req.params.slug);
    if (!ext) {
      res.status(404).json({ error: 'Extension not found.' });
      return;
    }
    if (ext.creatorUserId !== user.id) {
      res.status(403).json({ error: 'Only the extension creator can publish a new version.' });
      return;
    }
    const nextVersion = String(req.body?.version ?? '').trim();
    const changelog = String(req.body?.changelog ?? '').trim().slice(0, 1200);
    const minApi = String(req.body?.minDraftworkApiVersion ?? ext.minDraftworkApiVersion).trim();
    const perms = Array.isArray(req.body?.permissions)
      ? ([...new Set(req.body.permissions.map(String))] as ExtensionPermissionScope[])
      : ext.permissions;
    const depsList = Array.isArray(req.body?.dependencies)
      ? req.body.dependencies.map((d: Record<string, unknown>) => ({
          slug: String(d.slug ?? '').trim().toLowerCase(),
          versionRange: String(d.versionRange ?? '').trim(),
        }))
      : ext.dependencies;

    const validation = validateExtensionManifest({
      slug: ext.slug,
      name: ext.name,
      kind: ext.kind,
      version: nextVersion,
      summary: ext.summary,
      description: ext.description,
      license: ext.license,
      repositoryUrl: ext.repositoryUrl,
      documentationUrl: ext.documentationUrl,
      changelog,
      permissions: perms,
      dependencies: depsList,
      minDraftworkApiVersion: minApi,
    });
    if (!validation.ok) {
      res.status(400).json({ error: validation.errors[0], errors: validation.errors });
      return;
    }
    if (compareSemver(nextVersion, ext.latestVersion) <= 0) {
      res.status(409).json({
        error: `New version (${nextVersion}) must be strictly higher than latest version (${ext.latestVersion}).`,
      });
      return;
    }

    const now = new Date().toISOString();
    const versionRec: ExtensionVersionRecord = {
      id: `extv-${crypto.randomUUID()}`,
      extensionId: ext.id,
      version: nextVersion,
      changelog: changelog || 'Maintenance update.',
      minDraftworkApiVersion: minApi,
      permissions: perms,
      dependencies: depsList,
      publishedByUserId: user.id,
      createdAt: now,
    };
    versions.push(versionRec);
    ext.latestVersion = nextVersion;
    ext.minDraftworkApiVersion = minApi;
    ext.permissions = perms;
    ext.dependencies = depsList;
    ext.highestRisk = validation.highestRisk;
    ext.updatedAt = now;
    audit(user, 'extension.version_published', 'extension', ext.id);
    res.status(201).json({ version: versionRec, extension: enrichExtension(ext, user.id) });
  });

  app.post('/api/extensions/:slug/install', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ext = extensions.find((e) => e.slug === req.params.slug);
    if (!ext) {
      res.status(404).json({ error: 'Extension not found.' });
      return;
    }
    if (ext.qualificationStatus === 'submitted' && ext.creatorUserId !== user.id && !isReviewer(user)) {
      res.status(403).json({ error: 'Submitted draft extensions must be listed before public installation.' });
      return;
    }
    const requestedVersion =
      typeof req.body?.version === 'string' && req.body.version.trim()
        ? req.body.version.trim()
        : ext.latestVersion;
    const exists = versions.some((v) => v.extensionId === ext.id && v.version === requestedVersion);
    if (!exists) {
      res.status(404).json({ error: `Version ${requestedVersion} does not exist for this extension.` });
      return;
    }
    const now = new Date().toISOString();
    const existing = installations.find((i) => i.extensionId === ext.id && i.userId === user.id);
    if (existing) {
      existing.pinnedVersion = requestedVersion;
      existing.updatedAt = now;
    } else {
      installations.push({
        extensionId: ext.id,
        userId: user.id,
        pinnedVersion: requestedVersion,
        installedAt: now,
        updatedAt: now,
      });
    }
    res.json({ extension: enrichExtension(ext, user.id) });
  });

  app.delete('/api/extensions/:slug/install', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ext = extensions.find((e) => e.slug === req.params.slug);
    if (!ext) {
      res.status(404).json({ error: 'Extension not found.' });
      return;
    }
    const idx = installations.findIndex((i) => i.extensionId === ext.id && i.userId === user.id);
    if (idx >= 0) installations.splice(idx, 1);
    res.json({ extension: enrichExtension(ext, user.id) });
  });

  app.post('/api/extensions/:slug/qualify', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ext = extensions.find((e) => e.slug === req.params.slug);
    if (!ext) {
      res.status(404).json({ error: 'Extension not found.' });
      return;
    }
    const toStatus = String(req.body?.status ?? '') as ExtensionQualificationStatus;
    if (!['submitted', 'listed', 'verified', 'featured'].includes(toStatus)) {
      res.status(400).json({ error: 'Invalid qualification status.' });
      return;
    }
    const isCreator = ext.creatorUserId === user.id;
    const actorRole = user.platformRole === 'admin' || user.platformRole === 'moderator' ? user.platformRole : 'user';
    if (actorRole === 'user' && !isCreator) {
      res.status(403).json({ error: 'Only the creator or a moderator can update extension qualification.' });
      return;
    }
    const transition = canTransitionQualification({
      from: ext.qualificationStatus,
      to: toStatus,
      actorRole,
    });
    if (!transition.ok) {
      res.status(403).json({ error: transition.reason });
      return;
    }
    const note = String(req.body?.note ?? '').trim().slice(0, 600);
    if (actorRole !== 'user' && note.length < 8) {
      res.status(400).json({ error: 'Reviewers must record a brief note (min 8 characters) explaining the decision.' });
      return;
    }
    const now = new Date().toISOString();
    const review: QualificationReviewRecord = {
      id: `extq-${crypto.randomUUID()}`,
      extensionId: ext.id,
      fromStatus: ext.qualificationStatus,
      toStatus,
      reviewerUserId: user.id,
      reviewerUsername: user.username,
      note: note || 'Creator requested public unverified listing.',
      createdAt: now,
    };
    qualificationReviews.unshift(review);
    ext.qualificationStatus = toStatus;
    ext.updatedAt = now;
    audit(user, `extension.qualify_${toStatus}`, 'extension', ext.id);
    res.json({ extension: enrichExtension(ext, user.id), review });
  });

  app.post('/api/extensions/:slug/rate', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ext = extensions.find((e) => e.slug === req.params.slug);
    if (!ext) {
      res.status(404).json({ error: 'Extension not found.' });
      return;
    }
    const installed = installations.some((i) => i.extensionId === ext.id && i.userId === user.id);
    const check = validateRatingActor({
      actorKind: 'human',
      hasMeaningfulInteraction: installed,
      isSelfRating: ext.creatorUserId === user.id,
    });
    if (!check.ok) {
      res.status(403).json({ error: check.reason });
      return;
    }
    const parseScore = (val: unknown) => {
      const n = Math.round(Number(val));
      return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
    };
    const quality = parseScore(req.body?.quality);
    const maintenance = parseScore(req.body?.maintenance);
    const compatibility = parseScore(req.body?.compatibility);
    const security = parseScore(req.body?.security);
    if (!quality || !maintenance || !compatibility || !security) {
      res.status(400).json({ error: 'Rate all four dimensions (quality, maintenance, compatibility, security) from 1 to 5.' });
      return;
    }
    const comment = String(req.body?.comment ?? '').trim().slice(0, 800);
    const existing = ratings.find((r) => r.extensionId === ext.id && r.raterUserId === user.id);
    const now = new Date().toISOString();
    if (existing) {
      existing.quality = quality;
      existing.maintenance = maintenance;
      existing.compatibility = compatibility;
      existing.security = security;
      existing.comment = comment;
      existing.createdAt = now;
      res.json({ rating: existing, extension: enrichExtension(ext, user.id) });
      return;
    }
    const rec: ExtensionRatingRecord = {
      id: `extr-${crypto.randomUUID()}`,
      extensionId: ext.id,
      raterUserId: user.id,
      raterUsername: user.username,
      quality,
      maintenance,
      compatibility,
      security,
      comment,
      createdAt: now,
    };
    ratings.unshift(rec);
    res.status(201).json({ rating: rec, extension: enrichExtension(ext, user.id) });
  });

  // --- APPEND-ONLY DRAFTWORK CREDITS LEDGER ---
  const appendLedgerEntry = (entry: Omit<CreditLedgerRecord, 'id' | 'createdAt'>) => {
    const existingForUser = creditLedger.filter((e) => e.userId === entry.userId);
    const nowIso = new Date().toISOString();
    const check = validateNewLedgerEntry({
      existingEntries: existingForUser,
      candidate: entry,
      nowIso,
    });
    if (!check.ok) return check;
    const saved: CreditLedgerRecord = {
      ...entry,
      id: `cred-${crypto.randomUUID()}`,
      createdAt: nowIso,
    };
    creditLedger.push(saved);
    return { ok: true as const, entry: saved };
  };

  app.get('/api/credits/policy', (_req, res) => {
    res.json({
      policy: CREDIT_POLICY,
      separationNote:
        'Draftwork Credits are a non-cash internal contribution economy. They never purchase developer reputation or qualification status and are completely separate from real-money freelance orders.',
    });
  });

  app.get('/api/credits/ledger', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const userEntries = creditLedger
      .filter((e) => e.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const balance = computeBalanceFromLedger(creditLedger.filter((e) => e.userId === user.id));

    // Also compute real claimable approved contributions straight from PreviewStore
    const dash = store.getDashboardData(user.id);
    const claimedRefs = new Set(
      userEntries.filter((e) => e.referenceType === 'contribution').map((e) => e.referenceId),
    );
    const eligibleContributions = (dash?.contributions ?? [])
      .filter(
        (c) =>
          (c.verificationStatus === 'maintainer_approved' || c.verificationStatus === 'automatically_verified') &&
          !claimedRefs.has(c.id),
      )
      .map((c) => ({
        id: c.id,
        projectName: c.projectName,
        projectSlug: c.projectSlug,
        contributionType: c.contributionType,
        verificationStatus: c.verificationStatus,
        description: c.description,
        isDemo: c.isDemo,
        rewardCredits: getRewardForContributionType(c.contributionType),
      }));

    res.json({
      balance,
      entries: userEntries,
      eligibleContributions,
      policy: CREDIT_POLICY,
    });
  });

  app.get('/api/credits/verify', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const userEntries = creditLedger.filter((e) => e.userId === user.id);
    const verification = computeBalanceFromLedger(userEntries);
    res.json({
      verifiedAt: new Date().toISOString(),
      appendOnly: true,
      ...verification,
    });
  });

  app.post('/api/credits/claim-contribution', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const contributionId = String(req.body?.contributionId ?? '').trim();
    if (!contributionId) {
      res.status(400).json({ error: 'contributionId is required.' });
      return;
    }
    const dash = store.getDashboardData(user.id);
    const contrib = dash?.contributions.find((c) => c.id === contributionId);
    if (!contrib) {
      res.status(404).json({ error: 'Contribution record not found for your account.' });
      return;
    }
    if (contrib.verificationStatus !== 'maintainer_approved' && contrib.verificationStatus !== 'automatically_verified') {
      res.status(403).json({
        error: 'Only maintainer-approved or automatically verified contributions can earn Draftwork Credits.',
      });
      return;
    }
    const reward = getRewardForContributionType(contrib.contributionType);
    const result = appendLedgerEntry({
      userId: user.id,
      kind: 'earn',
      delta: reward,
      reason: 'verified_contribution',
      referenceType: 'contribution',
      referenceId: contrib.id,
      note: `Verified ${contrib.contributionType} contribution on ${contrib.projectName}`,
      idempotencyKey: `contrib:${contrib.id}`,
      reversesEntryId: null,
      createdByUserId: user.id,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const balance = computeBalanceFromLedger(creditLedger.filter((e) => e.userId === user.id));
    res.status(201).json({ entry: result.entry, balance });
  });

  app.post('/api/credits/spend', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const itemId = String(req.body?.itemId ?? '').trim();
    const idempotencyKey = String(req.body?.idempotencyKey ?? '').trim();
    const item = CREDIT_POLICY.spendCatalog.find((s) => s.id === itemId);
    if (!item) {
      res.status(404).json({ error: 'Requested credit spend item was not found.' });
      return;
    }
    if (item.availableOnRuntime === 'requires_cloud_provider') {
      res.status(501).json({
        error: 'Cloud compute reservations require an external Linux compute provider (Coder / Guacamole), which is not configured yet. No credits were deducted.',
        status: 'provider_unconfigured',
      });
      return;
    }
    const result = appendLedgerEntry({
      userId: user.id,
      kind: 'spend',
      delta: -item.costCredits,
      reason: item.reason,
      referenceType: 'tool',
      referenceId: item.id,
      note: item.label,
      idempotencyKey: idempotencyKey || `spend:${user.id}:${item.id}:${crypto.randomUUID()}`,
      reversesEntryId: null,
      createdByUserId: user.id,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const balance = computeBalanceFromLedger(creditLedger.filter((e) => e.userId === user.id));
    res.status(201).json({ entry: result.entry, balance });
  });

  app.post('/api/credits/admin/grant', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Administrator role required to issue credit grants or reversals.' });
      return;
    }
    const targetUsername = String(req.body?.username ?? '').trim();
    const target = store.findUserByUsername(targetUsername);
    if (!target) {
      res.status(404).json({ error: 'Target user not found.' });
      return;
    }
    const kind = req.body?.kind === 'reversal' ? 'reversal' : 'earn';
    const delta = Math.round(Number(req.body?.delta));
    const note = String(req.body?.note ?? '').trim().slice(0, 400);
    const idempotencyKey = String(req.body?.idempotencyKey ?? '').trim();
    const reversesEntryId = req.body?.reversesEntryId ? String(req.body.reversesEntryId).trim() : null;
    if (note.length < 8) {
      res.status(400).json({ error: 'Provide an explicit audit note (min 8 characters).' });
      return;
    }

    const result = appendLedgerEntry({
      userId: target.id,
      kind,
      delta,
      reason: kind === 'reversal' ? 'admin_correction' : 'admin_grant',
      referenceType: kind === 'reversal' ? 'reversal' : 'admin',
      referenceId: reversesEntryId ?? target.id,
      note,
      idempotencyKey,
      reversesEntryId,
      createdByUserId: user.id,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    audit(user, kind === 'reversal' ? 'credits.admin_reversal' : 'credits.admin_grant', 'credit_ledger_entry', result.entry.id);
    const balance = computeBalanceFromLedger(creditLedger.filter((e) => e.userId === target.id));
    res.status(201).json({ entry: result.entry, balance });
  });

  // --- DRAFTWORK CLOUD CONTROL-PLANE STATUS (No fake compute!) ---
  app.get('/api/cloud/providers', (_req, res) => {
    res.json({
      providers: getCloudProviderRegistry(process.env as Record<string, string | undefined>),
      controlPlaneOnly: true,
      note: 'Draftwork Cloud control-plane metadata stays separate from compute infrastructure. Real containers and desktops require external providers.',
    });
  });

  app.post('/api/cloud/workspaces', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const guardrails = validateCloudGuardrails({
      maxSessionMinutes: Number(req.body?.maxSessionMinutes ?? 120),
      idleAutoShutdownMinutes: Number(req.body?.idleAutoShutdownMinutes ?? 20),
      storageQuotaGb: Number(req.body?.storageQuotaGb ?? 10),
      hardCreditCap: Number(req.body?.hardCreditCap ?? 200),
      unlimitedPlan: req.body?.unlimitedPlan === true ? (true as never) : false,
    });
    if (!guardrails.ok) {
      res.status(400).json({ error: guardrails.errors[0], errors: guardrails.errors });
      return;
    }
    res.status(501).json({
      error: 'No external Linux compute provider (Coder or Apache Guacamole) is configured on this environment yet. Workspace provisioning is disabled.',
      status: 'provider_unconfigured',
    });
  });
}
