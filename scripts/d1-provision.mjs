#!/usr/bin/env node
/**
 * Safe, gated, one-time remote Cloudflare D1 provisioning script for Draftwork.
 *
 * Modes (--mode=<mode>):
 *   inspect      (default, read-only)  List migrations + inspect remote tables & row counts.
 *   verify       (read-only)           Verify all 19 tables, 32 FKs, 59 indexes, 23 triggers & FK integrity.
 *   verify-v3    (read-only)           Verify full additive 0001-0010 Draftwork 3.x schema & FK integrity.
 *   plan-upgrade (read-only)           Pre-flight check for contiguous additive upgrade (blocks gaps/out-of-order).
 *   verify-full  (read-only)           Verify full schema (0001-0035), contiguous ledger, append-only triggers & FK integrity.
 *   verify-seed  (read-only)           Verify demo row counts, is_demo safety invariants & FK integrity.
 *   migrate      (requires approval)   Pre-flight inspect -> 0023 cleanup gate (if pending) -> apply pending migrations -> verify schema.
 *   seed         (requires approval)   Verify schema -> skip if already seeded -> run seed.sql -> verify-seed.
 *
 * Safety guarantees:
 *   - Never prints API tokens, secrets, or environment variable values.
 *   - Never executes automatically on push/deploy; requires explicit approval strings for writes.
 *   - Applying 0023 requires a SEPARATE destructive phrase (APPROVE_CLEANUP_LEGACY_CURRENCIES)
 *     plus verified zero rows and zero incoming FKs across all 5 retired tables.
 *   - Refuses to proceed if unexpected tables, inconsistent migrations, or FK violations exist.
 *   - Verifies wrangler.toml matches draftwork-db / 9cc4c558-81e7-4e24-bd7c-67262d55850f before running.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  APPEND_ONLY_TABLES,
  LEGACY_CLEANUP_APPROVAL_PHRASE,
  RETIRED_TABLES_IN_0023,
} from './schema-invariants.mjs';

export const DATABASE_NAME = 'draftwork-db';
export const DATABASE_ID = '9cc4c558-81e7-4e24-bd7c-67262d55850f';
export const WORKER_NAME = 'draftwork-api';
export const MIGRATIONS_DIR = 'database/migrations';
export const SEED_FILE = 'database/seed.sql';

export const APPROVAL_PHRASES = Object.freeze({
  migrate: 'APPROVE_MIGRATE_DRAFTWORK_DB',
  seed: 'APPROVE_SEED_DRAFTWORK_DB',
  cleanupLegacyCurrencies: LEGACY_CLEANUP_APPROVAL_PHRASE,
});

export const EXPECTED_MIGRATIONS = Object.freeze([
  '0001_initial_schema.sql',
  '0002_schema_parity.sql',
  '0003_schema_hardening.sql',
  '0004_v1_completion.sql',
]);

export const PRE_0004_TABLES = Object.freeze([
  'bookmarks',
  'community_post_comments',
  'community_post_reactions',
  'community_posts',
  'contributions',
  'discussion_comments',
  'notifications',
  'password_reset_tokens',
  'project_activity',
  'project_discussions',
  'project_members',
  'project_milestones',
  'project_skills',
  'project_tasks',
  'projects',
  'reports',
  'sessions',
  'users',
]);

export const EXPECTED_TABLES = Object.freeze([
  'bookmarks',
  'community_post_comments',
  'community_post_reactions',
  'community_posts',
  'contributions',
  'discussion_comments',
  'notifications',
  'password_reset_tokens',
  'project_activity',
  'project_discussions',
  'project_members',
  'project_milestones',
  'project_skills',
  'project_tasks',
  'projects',
  'reports',
  'sessions',
  'task_comments',
  'users',
]);

export const EXPECTED_INDEXES = Object.freeze([
  // 0001_initial_schema.sql (23)
  'idx_sessions_user',
  'idx_sessions_expires',
  'idx_projects_category',
  'idx_projects_maturity',
  'idx_projects_owner',
  'idx_projects_activity',
  'idx_project_skills_project',
  'idx_project_skills_name',
  'idx_project_members_project',
  'idx_project_members_user',
  'idx_project_tasks_project',
  'idx_project_tasks_assignee',
  'idx_project_tasks_status',
  'idx_project_milestones_project',
  'idx_project_discussions_project',
  'idx_discussion_comments_discussion',
  'idx_community_posts_category',
  'idx_community_posts_created',
  'idx_contributions_project',
  'idx_contributions_user',
  'idx_notifications_user',
  'idx_bookmarks_user',
  'idx_reports_status',
  // 0002_schema_parity.sql (14)
  'idx_project_activity_project_created',
  'idx_community_post_reactions_post',
  'idx_community_post_reactions_user',
  'idx_community_post_comments_post_created',
  'idx_password_reset_tokens_user',
  'idx_password_reset_tokens_expires',
  'idx_projects_public_activity',
  'idx_project_members_project_status',
  'idx_project_members_user_status',
  'idx_project_tasks_project_status',
  'idx_contributions_demo',
  'idx_community_posts_demo',
  'idx_project_discussions_project_updated',
  'idx_discussion_comments_discussion_created',
  // 0003_schema_hardening.sql (16)
  'idx_project_tasks_creator',
  'idx_project_discussions_user',
  'idx_discussion_comments_user',
  'idx_community_posts_user',
  'idx_community_posts_project',
  'idx_community_post_comments_user',
  'idx_contributions_reviewer',
  'idx_bookmarks_project',
  'idx_project_activity_actor',
  'idx_reports_reporter',
  'idx_notifications_user_read',
  'idx_projects_public_category_activity',
  'idx_contributions_project_created',
  'idx_contributions_user_created',
  'idx_project_tasks_project_updated',
  'idx_project_tasks_assignee_updated',
  // 0004_v1_completion.sql (6)
  'idx_task_comments_task_created',
  'idx_task_comments_user',
  'idx_project_tasks_milestone',
  'idx_projects_archived',
  'idx_users_deactivated',
  'idx_reports_reporter_target',
]);

export const EXPECTED_TRIGGERS = Object.freeze([
  // 0002_schema_parity.sql (10)
  'trg_contributions_no_self_approve_insert',
  'trg_contributions_no_self_approve_update',
  'trg_users_demo_no_flip',
  'trg_projects_demo_no_flip',
  'trg_contributions_demo_no_flip',
  'trg_users_demo_no_email_verify_insert',
  'trg_users_demo_no_email_verify_update',
  'trg_contributions_demo_no_real_verify_update',
  'trg_users_demo_no_password_insert',
  'trg_users_demo_no_password_update',
  // 0003_schema_hardening.sql (11)
  'trg_contributions_demo_no_real_verify_insert',
  'trg_community_posts_demo_no_flip',
  'trg_project_skills_demo_no_flip',
  'trg_project_members_demo_no_flip',
  'trg_project_tasks_demo_no_flip',
  'trg_project_milestones_demo_no_flip',
  'trg_project_discussions_demo_no_flip',
  'trg_discussion_comments_demo_no_flip',
  'trg_project_activity_demo_no_flip',
  'trg_community_post_reactions_demo_no_flip',
  'trg_community_post_comments_demo_no_flip',
  // 0004_v1_completion.sql (2)
  'trg_task_comments_demo_no_flip',
  'trg_contributions_demo_no_review_update',
]);

export const EXPECTED_FK_COUNT = 32;

export const EXPECTED_DEMO_COUNTS = Object.freeze({
  users: 6,
  projects: 6,
  project_skills: 40,
  project_members: 11,
  project_tasks: 9,
  project_milestones: 6,
  project_discussions: 3,
  discussion_comments: 3,
  contributions: 4,
  community_posts: 3,
  community_post_reactions: 6,
  community_post_comments: 1,
  project_activity: 5,
});

export const ALL_MIGRATIONS_V3 = Object.freeze([
  ...EXPECTED_MIGRATIONS,
  '0005_phase2_collaboration.sql',
  '0006_phase3_knowledge.sql',
  '0007_phase4_5_6_platform.sql',
  '0008_v3_community_mentorship.sql',
  '0009_v3_orgs_opportunities.sql',
  '0010_v3_ai_automation_admin.sql',
]);

export const EXPECTED_V3_TABLES = Object.freeze([
  ...EXPECTED_TABLES,
  // 0005_phase2_collaboration.sql (8)
  'project_invitations',
  'task_dependencies',
  'task_watchers',
  'task_assignment_history',
  'discussion_reactions',
  'onboarding_items',
  'onboarding_progress',
  'contribution_review_history',
  // 0006_phase3_knowledge.sql (6)
  'project_documents',
  'project_adrs',
  'project_rfcs',
  'project_changelog',
  'task_templates',
  'project_attachments',
  // 0007_phase4_5_6_platform.sql (11)
  'oauth_states',
  'oauth_identities',
  'github_repositories',
  'github_links',
  'github_webhook_deliveries',
  'email_verification_tokens',
  'audit_logs',
  'notification_preferences',
  'user_coordination_preferences',
  'async_team_updates',
  'external_webhooks',
  // 0008_v3_community_mentorship.sql (11)
  'community_post_revisions',
  'community_bookmarks',
  'community_topic_subscriptions',
  'community_accepted_answers',
  'community_post_tags',
  'mentorship_profiles',
  'mentorship_requests',
  'mentorship_goals',
  'mentorship_sessions',
  'learning_plans',
  'learning_resources',
  // 0009_v3_orgs_opportunities.sql (8)
  'organizations',
  'organization_members',
  'organization_teams',
  'organization_announcements',
  'organization_projects',
  'opportunities',
  'opportunity_applications',
  'talent_discovery_opt_in',
  // 0010_v3_ai_automation_admin.sql (7)
  'ai_usage_logs',
  'project_automations',
  'automation_executions',
  'api_keys',
  'platform_notices',
  'account_restrictions',
  'search_analytics_events',
]);

export const ALL_MIGRATIONS_FULL = Object.freeze([
  ...ALL_MIGRATIONS_V3,
  '0011_v4_professional_marketplace.sql',
  '0012_v5_draftwork_network.sql',
  '0013_v6_extensions_credits.sql',
  '0014_v7_draftwork_gaming.sql',
  '0015_v8_nysor_lobby.sql',
  '0016_v9_nysor_engineering_sync.sql',
  '0017_github_account_linking.sql',
  '0018_gmail_oauth_launch_tickets.sql',
  '0019_github_oauth_connections.sql',
  '0020_github_ecosystem_integration.sql',
  '0021_draftwork_ecosystem.sql',
  '0022_unified_draftwork_economy.sql',
  '0023_remove_legacy_currencies.sql',
  '0024_economy_hardening.sql',
  '0025_atomic_review_outbox.sql',
  '0026_the_academy.sql',
  '0027_ai_authored_academy_plans.sql',
  '0028_academy_integrity_and_quotas.sql',
  '0029_distributed_rate_limits.sql',
  '0030_academy_session_lifecycle.sql',
  '0031_realtime_tickets.sql',
  '0032_sliding_rate_limit_events.sql',
  '0033_user_personalization.sql',
  '0034_academy_plan_profile_snapshot.sql',
  '0035_world_multiplayer_servers.sql',
]);

export const MIGRATION_RANGE_LABEL = `0001-${String(ALL_MIGRATIONS_FULL.length).padStart(4, '0')}`;
export const EXPECTED_FULL_INDEX_COUNT = 237;
export const EXPECTED_FULL_TRIGGER_COUNT = 35;

export const EXPECTED_FULL_TABLES = Object.freeze([
  'academy_ai_usage_reservations', 'academy_concept_mastery', 'academy_forum_posts', 'academy_forum_replies',
  'academy_forum_reports', 'academy_lesson_progress', 'academy_lesson_sessions', 'academy_learner_profiles',
  'academy_mentor_messages', 'academy_session_heartbeats', 'academy_submissions', 'academy_generated_plans',
  'academy_video_metadata', 'rate_limit_buckets', 'rate_limit_events', 'realtime_ws_tickets',
  'account_restrictions', 'ai_usage_logs', 'api_keys', 'async_team_updates',
  'attribution_disputes', 'audit_logs', 'automation_executions', 'bookmarks',
  'cloud_workspace_records', 'community_accepted_answers', 'community_bookmarks',
  'community_post_comments', 'community_post_reactions', 'community_post_revisions',
  'community_post_tags', 'community_posts', 'community_topic_subscriptions',
  'contract_applications', 'contract_milestones', 'contribution_review_history',
  'contributions', 'discussion_comments',
  'discussion_reactions', 'dm_conversations', 'dm_messages', 'dm_participants',
  'dm_reactions', 'email_verification_tokens', 'extension_installations',
  'extension_qualification_reviews', 'extension_ratings', 'extension_versions',
  'extensions', 'external_achievements', 'external_provider_connections',
  'external_webhooks', 'freelance_seller_profiles', 'gaming_mission_team_members',
  'gaming_mission_teams', 'gaming_missions',
  'gaming_submissions', 'github_api_cache', 'github_identities', 'github_links',
  'github_oauth_credentials', 'github_oauth_states', 'github_oauth_transactions',
  'github_project_links', 'github_repo_cache', 'github_repositories',
  'github_sync_logs', 'github_task_links', 'github_webhook_deliveries',
  'gmail_oauth_launch_tickets',
  'hiring_pipeline_notes', 'hiring_profiles', 'hiring_recruiters',
  'hiring_shortlists', 'learning_plans', 'learning_resources',
  'marketplace_disputes', 'marketplace_invoices', 'marketplace_payment_records',
  'mentorship_goals', 'mentorship_profiles', 'mentorship_requests',
  'mentorship_sessions', 'network_blocks', 'network_channel_messages',
  'network_channel_reactions', 'network_channels', 'network_connections',
  'network_event_registrations', 'network_events', 'network_follows',
  'network_hidden_recommendations', 'network_match_feedback', 'network_profiles',
  'network_reports', 'network_space_invites', 'network_space_members',
  'network_spaces', 'notification_preferences', 'notifications',
  'nysor_contributor_ranks', 'nysor_discussion_posts', 'nysor_discussion_replies',
  'nysor_lobby_audit_events', 'nysor_quest_claims',
  'nysor_quest_submissions', 'nysor_quests', 'oauth_identities', 'oauth_states',
  'onboarding_items', 'onboarding_progress', 'opportunities',
  'opportunity_applications', 'organization_announcements', 'organization_members',
  'organization_projects', 'organization_teams', 'organizations',
  'password_reset_tokens', 'platform_notices', 'portfolio_awards',
  'portfolio_case_studies', 'portfolio_education', 'portfolio_experience',
  'portfolio_profiles', 'portfolio_recommendations', 'project_activity',
  'project_adrs', 'project_attachments', 'project_automations',
  'project_changelog', 'project_contracts', 'project_discussions',
  'project_documents', 'project_invitations', 'project_members',
  'project_milestones', 'project_rfcs', 'project_skills', 'project_tasks',
  'projects', 'recruiter_access_controls', 'recruiter_blocks', 'reports',
  'search_analytics_events', 'service_custom_offers', 'service_deliveries',
  'service_faqs', 'service_listings', 'service_order_messages', 'service_orders',
  'service_packages', 'service_reviews', 'service_saved', 'sessions',
  'talent_discovery_opt_in', 'task_assignment_history', 'task_comments',
  'challenge_awards', 'challenge_reviews', 'challenge_stars', 'challenge_submissions',
  'challenges', 'collaboration_applications', 'collaboration_roles',
  'ecosystem_achievements', 'ecosystem_reports', 'ecosystem_user_achievements',
  'guild_challenge_entries', 'guild_invitations', 'guild_members',
  'guild_membership_events', 'guilds', 'reputation_ledger',
  'squad_members', 'squads',
  'dp_fraud_signals',
  'dp_pending_rewards', 'dp_reward_events', 'dp_reward_policies', 'dp_spend_catalog',
  'dp_user_entitlements', 'draftwork_points_balances', 'draftwork_points_ledger',
  'economy_audit_log',
  'task_dependencies', 'task_templates', 'task_watchers',
  'user_coordination_preferences', 'user_eligibility_declarations', 'user_personalization', 'users',
  'world_server_assignments', 'world_server_invitations', 'world_server_reservations', 'world_servers',
]);

export const MIGRATION_CREATED_TABLES = Object.freeze({
  '0026_the_academy.sql': [
    'academy_learner_profiles', 'academy_lesson_progress', 'academy_concept_mastery',
    'academy_submissions', 'academy_mentor_messages', 'academy_forum_posts',
    'academy_forum_replies', 'academy_forum_reports',
  ],
  '0027_ai_authored_academy_plans.sql': ['academy_generated_plans'],
  '0028_academy_integrity_and_quotas.sql': ['academy_lesson_sessions', 'academy_ai_usage_reservations'],
  '0029_distributed_rate_limits.sql': ['rate_limit_buckets'],
  '0030_academy_session_lifecycle.sql': ['academy_session_heartbeats', 'academy_video_metadata'],
  '0031_realtime_tickets.sql': ['realtime_ws_tickets'],
  '0032_sliding_rate_limit_events.sql': ['rate_limit_events'],
  '0033_user_personalization.sql': ['user_personalization'],
  '0035_world_multiplayer_servers.sql': [
    'world_servers',
    'world_server_assignments',
    'world_server_reservations',
    'world_server_invitations',
  ],
});

/**
 * Expected table inventory for a contiguous migration prefix. Tables created by
 * migrations that are still pending are excluded; the 0001-0025 base inventory
 * therefore resolves to 175 tables, and 0035 resolves to all 196 tables.
 */
export function expectedTablesForMigrationPrefix(migrationNames = []) {
  const applied = new Set(migrationNames);
  const notYetCreated = new Set(
    Object.entries(MIGRATION_CREATED_TABLES)
      .filter(([migration]) => !applied.has(migration))
      .flatMap(([, tables]) => tables),
  );
  return EXPECTED_FULL_TABLES.filter((name) => !notYetCreated.has(name));
}

const TABLE_MANIFEST_START_MIGRATION_COUNT = 25;

/**
 * Strictly validates that applied migrations in d1_migrations form a duplicate-free,
 * gap-free, in-order contiguous prefix of the expected migration sequence.
 */
export function validateMigrationLedgerOrder(appliedMigrations = [], expectedSequence = ALL_MIGRATIONS_FULL) {
  const seen = new Set();
  const duplicates = [];
  const unexpected = [];
  const expectedIndex = new Map(expectedSequence.map((name, idx) => [name, idx]));

  for (const name of appliedMigrations) {
    if (seen.has(name)) duplicates.push(name);
    seen.add(name);
    if (!expectedIndex.has(name)) unexpected.push(name);
  }

  let outOfOrder = false;
  let lastIdx = -1;
  let maxIdx = -1;
  for (const name of appliedMigrations) {
    const idx = expectedIndex.get(name);
    if (idx === undefined) continue;
    if (idx < lastIdx) outOfOrder = true;
    lastIdx = idx;
    if (idx > maxIdx) maxIdx = idx;
  }

  const gaps = [];
  for (let i = 0; i <= maxIdx; i += 1) {
    if (!seen.has(expectedSequence[i])) {
      gaps.push(expectedSequence[i]);
    }
  }

  const isContiguousPrefix =
    duplicates.length === 0 &&
    unexpected.length === 0 &&
    !outOfOrder &&
    gaps.length === 0;

  const pending = isContiguousPrefix
    ? expectedSequence.slice(appliedMigrations.length)
    : expectedSequence.filter((name) => !seen.has(name));

  return {
    ok: isContiguousPrefix,
    isContiguousPrefix,
    outOfOrder,
    gaps,
    duplicates,
    unexpected,
    pending,
  };
}

export function validateMigrationFileSequence(dirPath = path.resolve(process.cwd(), MIGRATIONS_DIR)) {
  const files = fs
    .readdirSync(dirPath)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const seenPrefixes = new Set();
  const duplicatePrefixes = [];
  const destructiveHits = [];
  const sequenceGaps = [];
  const missingFromDir = ALL_MIGRATIONS_FULL.filter((name) => !files.includes(name));

  let expectedNum = 1;
  for (const file of files) {
    const match = file.match(/^(\d{4})_/);
    if (match) {
      const prefix = match[1];
      const num = Number(prefix);
      if (seenPrefixes.has(prefix)) {
        duplicatePrefixes.push(prefix);
      } else {
        if (num !== expectedNum) {
          sequenceGaps.push(`expected ${String(expectedNum).padStart(4, '0')}, found ${prefix}`);
        }
        expectedNum = num + 1;
      }
      seenPrefixes.add(prefix);
      if (num >= 5) {
        const content = fs.readFileSync(path.join(dirPath, file), 'utf8');
        const stripped = content
          .replace(/--.*$/gm, '')
          .replace(/\/\*[\s\S]*?\*\//g, '');
        if (file === '0023_remove_legacy_currencies.sql') {
          const allowedDrops = new Set(RETIRED_TABLES_IN_0023);
          const dropped = [...stripped.matchAll(/\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
          if (
            dropped.some((t) => !allowedDrops.has(t)) ||
            /\bDROP\s+COLUMN\b/i.test(stripped) ||
            /\bTRUNCATE\b/i.test(stripped)
          ) {
            destructiveHits.push(file);
          }
        } else if (file === '0030_academy_session_lifecycle.sql') {
          const dropped = [...stripped.matchAll(/\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
          const hasRename = /ALTER\s+TABLE\s+academy_lesson_sessions_v2\s+RENAME\s+TO\s+academy_lesson_sessions\b/i.test(stripped);
          if (
            dropped.length !== 1 ||
            dropped[0] !== 'academy_lesson_sessions' ||
            !hasRename ||
            /\bDROP\s+COLUMN\b/i.test(stripped) ||
            /\bTRUNCATE\b/i.test(stripped)
          ) {
            destructiveHits.push(file);
          }
        } else if (
          /\bDROP\s+TABLE\b/i.test(stripped) ||
          /\bDROP\s+COLUMN\b/i.test(stripped) ||
          /\bTRUNCATE\b/i.test(stripped)
        ) {
          destructiveHits.push(file);
        }
      }
    }
  }

  return {
    ok:
      missingFromDir.length === 0 &&
      duplicatePrefixes.length === 0 &&
      sequenceGaps.length === 0 &&
      destructiveHits.length === 0,
    files,
    missingFromDir,
    duplicatePrefixes,
    sequenceGaps,
    destructiveHits,
  };
}

export function evaluateFullSchemaVerification(objects, fkViolations = [], migrationNames = null) {
  const tableNames = objects
    .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
    .map((o) => String(o.name))
    .sort();
  const indexNames = new Set(
    objects
      .filter((o) => o.type === 'index' && !String(o.name).startsWith('sqlite_'))
      .map((o) => String(o.name)),
  );
  const triggerNames = new Set(
    objects.filter((o) => o.type === 'trigger').map((o) => String(o.name)),
  );

  const expectedSet = new Set(EXPECTED_FULL_TABLES);
  const missingTables = EXPECTED_FULL_TABLES.filter((name) => !tableNames.includes(name));
  const unexpectedTables = tableNames.filter((name) => !expectedSet.has(name));

  const ledger =
    migrationNames === null
      ? { ok: true, gaps: [], duplicates: [], unexpected: [], outOfOrder: false, pending: [] }
      : validateMigrationLedgerOrder(migrationNames, ALL_MIGRATIONS_FULL);

  const missingMigrations =
    migrationNames === null
      ? []
      : ALL_MIGRATIONS_FULL.filter((name) => !migrationNames.includes(name));
  const unexpectedMigrations =
    migrationNames === null
      ? []
      : migrationNames.filter((name) => !ALL_MIGRATIONS_FULL.includes(name));

  const missingAppendOnlyTriggers = [];
  for (const item of APPEND_ONLY_TABLES) {
    if (!triggerNames.has(item.updateTrigger)) {
      missingAppendOnlyTriggers.push(`${item.table}:${item.updateTrigger}`);
    }
    if (!triggerNames.has(item.deleteTrigger)) {
      missingAppendOnlyTriggers.push(`${item.table}:${item.deleteTrigger}`);
    }
  }

  const ok =
    missingTables.length === 0 &&
    unexpectedTables.length === 0 &&
    indexNames.size >= EXPECTED_FULL_INDEX_COUNT &&
    triggerNames.size >= EXPECTED_FULL_TRIGGER_COUNT &&
    missingAppendOnlyTriggers.length === 0 &&
    ledger.ok &&
    missingMigrations.length === 0 &&
    unexpectedMigrations.length === 0 &&
    fkViolations.length === 0;

  return {
    ok,
    tableCount: tableNames.length,
    expectedTableCount: EXPECTED_FULL_TABLES.length,
    missingTables,
    unexpectedTables,
    indexCount: indexNames.size,
    expectedIndexCount: EXPECTED_FULL_INDEX_COUNT,
    triggerCount: triggerNames.size,
    expectedTriggerCount: EXPECTED_FULL_TRIGGER_COUNT,
    missingAppendOnlyTriggers,
    migrationsChecked: migrationNames !== null,
    migrationCount: migrationNames === null ? null : migrationNames.length,
    expectedMigrationCount: ALL_MIGRATIONS_FULL.length,
    missingMigrations,
    unexpectedMigrations,
    ledger,
    fkViolations,
  };
}

/**
 * Mandatory preflight gate before executing destructive legacy table removal in
 * `0023_remove_legacy_currencies.sql`. Cannot be bypassed by generic migrate approval
 * or `--force`.
 */
export function evaluate0023CleanupPreconditions({
  objects = [],
  migrationNames = [],
  legacyRowCounts = {},
  incomingFkRefs = [],
  cleanupApproval = '',
}) {
  const ledger = validateMigrationLedgerOrder(migrationNames, ALL_MIGRATIONS_FULL);
  const targetMigration = '0023_remove_legacy_currencies.sql';
  const alreadyApplied = migrationNames.includes(targetMigration);
  if (alreadyApplied) {
    return {
      ok: true,
      required: false,
      alreadyApplied: true,
      blockers: [],
      legacyRowCounts,
      incomingFkRefs,
    };
  }

  const blockers = [];
  if (!ledger.isContiguousPrefix) {
    blockers.push('Migration ledger is not a contiguous valid prefix.');
  }

  const tableSet = new Set(
    objects.filter((o) => o.type === 'table' && isUserTable(String(o.name))).map((o) => String(o.name)),
  );
  const creationMigrationByRetiredTable = {
    credit_ledger_entries: '0013_v6_extensions_credits.sql',
    gaming_points_ledger: '0014_v7_draftwork_gaming.sql',
    nysor_progression_ledger: '0015_v8_nysor_lobby.sql',
    dp_legacy_migration_batches: '0022_unified_draftwork_economy.sql',
    dp_legacy_migration_snapshots: '0022_unified_draftwork_economy.sql',
  };

  for (const tbl of RETIRED_TABLES_IN_0023) {
    if (!tableSet.has(tbl)) {
      // A retired table may be absent only while its creating migration is still
      // pending. Once that migration is recorded, absence is schema drift.
      const creatingMigration = creationMigrationByRetiredTable[tbl];
      if (!ledger.pending.includes(creatingMigration)) {
        blockers.push(`Expected legacy table "${tbl}" is missing after its creating migration was applied.`);
      }
      continue;
    }
    const count = legacyRowCounts[tbl];
    if (count === undefined || count === null || !Number.isFinite(Number(count))) {
      blockers.push(`Row count for legacy table "${tbl}" was not verified.`);
    } else if (Number(count) !== 0) {
      blockers.push(`Legacy table "${tbl}" is NOT empty (${Number(count)} row(s)). Archive/resolve before 0023.`);
    }
  }

  const retiredSet = new Set(RETIRED_TABLES_IN_0023);
  const externalFkRefs = (incomingFkRefs ?? []).filter(
    (ref) => ref && retiredSet.has(String(ref.toTable)) && !retiredSet.has(String(ref.fromTable)),
  );
  if (externalFkRefs.length > 0) {
    blockers.push(
      `External foreign key reference(s) target retired tables: ${externalFkRefs.map((r) => `${r.fromTable}.${r.fromColumn}->${r.toTable}`).join(', ')}`,
    );
  }

  if (cleanupApproval !== LEGACY_CLEANUP_APPROVAL_PHRASE) {
    blockers.push(
      `Separate destructive cleanup approval required: "${LEGACY_CLEANUP_APPROVAL_PHRASE}".`,
    );
  }

  return {
    ok: blockers.length === 0,
    required: true,
    alreadyApplied: false,
    blockers,
    legacyRowCounts,
    incomingFkRefs: externalFkRefs,
  };
}

/**
 * Evaluates whether a production D1 database can safely run the remaining migration sequence.
 * Blocks skipped/out-of-order ledgers, schema drift, and pre-existing foreign-key violations.
 */
export function evaluateAdditiveUpgradeState(objects, migrationNames = [], tableRowCounts = {}, incomingFkRefs = [], fkViolations = []) {
  const tableNames = objects
    .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
    .map((o) => String(o.name))
    .sort();
  const hasMigrationsTable = objects.some(
    (o) => o.type === 'table' && String(o.name) === 'd1_migrations',
  );
  const fullTableSet = new Set(EXPECTED_FULL_TABLES);
  const ledger = validateMigrationLedgerOrder(migrationNames, ALL_MIGRATIONS_FULL);
  const expectedPrefixTables =
    ledger.isContiguousPrefix && migrationNames.length >= TABLE_MANIFEST_START_MIGRATION_COUNT
      ? expectedTablesForMigrationPrefix(migrationNames)
      : null;
  const missingExpectedTables = expectedPrefixTables
    ? expectedPrefixTables.filter((name) => !tableNames.includes(name))
    : [];
  // The three legacy ledgers exist on the live 0021 schema and are intentionally
  // removed by 0023. Permit only this explicit set while 0023 is still pending.
  const cleanupPending = ledger.pending.includes('0023_remove_legacy_currencies.sql');
  const preCleanupAllowed = new Set(cleanupPending ? RETIRED_TABLES_IN_0023 : []);
  const unexpectedTables = tableNames.filter(
    (name) => !fullTableSet.has(name) && !preCleanupAllowed.has(name),
  );
  const nonEmptyTables = Object.entries(tableRowCounts)
    .filter(([, count]) => Number(count) > 0)
    .map(([name, count]) => ({ table: name, count: Number(count) }));

  const reasons = [];

  if (unexpectedTables.length > 0) {
    reasons.push(`Unexpected table(s) found: ${unexpectedTables.join(', ')}`);
    return {
      status: 'UNEXPECTED_TABLES',
      safeToMigrate: false,
      reasons,
      tableNames,
      unexpectedTables,
      appliedMigrations: migrationNames,
      pendingMigrations: ledger.pending,
      ledger,
      nonEmptyTables,
    };
  }

  if (tableNames.length === 0 && hasMigrationsTable && migrationNames.length > 0) {
    reasons.push(`d1_migrations records ${migrationNames.length} migration(s), but 0 application tables exist.`);
    return {
      status: 'INCONSISTENT_STATE',
      safeToMigrate: false,
      reasons,
      tableNames,
      unexpectedTables,
      appliedMigrations: migrationNames,
      pendingMigrations: ledger.pending,
      ledger,
      nonEmptyTables,
    };
  }

  if (!ledger.isContiguousPrefix) {
    if (ledger.gaps.length > 0) {
      reasons.push(`Skipped migration gap(s) detected in d1_migrations: ${ledger.gaps.join(', ')}`);
    }
    if (ledger.outOfOrder) {
      reasons.push('Migrations in d1_migrations are recorded out of chronological sequence.');
    }
    if (ledger.duplicates.length > 0) {
      reasons.push(`Duplicate migration entry(s) in d1_migrations: ${ledger.duplicates.join(', ')}`);
    }
    if (ledger.unexpected.length > 0) {
      reasons.push(`Unexpected migration entry(s) in d1_migrations: ${ledger.unexpected.join(', ')}`);
    }
    return {
      status: 'OUT_OF_ORDER_MIGRATIONS',
      safeToMigrate: false,
      reasons,
      tableNames,
      unexpectedTables,
      appliedMigrations: migrationNames,
      pendingMigrations: ledger.pending,
      ledger,
      nonEmptyTables,
    };
  }

  if (expectedPrefixTables && missingExpectedTables.length > 0) {
    reasons.push(
      `The contiguous migration ledger is through ${migrationNames.at(-1)}, but ${missingExpectedTables.length} expected table(s) are missing: ${missingExpectedTables.join(', ')}`,
    );
    return {
      status: 'INCONSISTENT_STATE',
      safeToMigrate: false,
      reasons,
      tableNames,
      unexpectedTables,
      appliedMigrations: migrationNames,
      pendingMigrations: ledger.pending,
      ledger,
      expectedTableCount: expectedPrefixTables.length,
      missingExpectedTables,
      nonEmptyTables,
    };
  }

  if (fkViolations.length > 0) {
    reasons.push(`Existing foreign-key violations detected (${fkViolations.length}); resolve them before applying any migration.`);
    return {
      status: 'FOREIGN_KEY_VIOLATIONS',
      safeToMigrate: false,
      reasons,
      tableNames,
      unexpectedTables,
      appliedMigrations: migrationNames,
      pendingMigrations: ledger.pending,
      ledger,
      expectedTableCount: expectedPrefixTables?.length ?? null,
      missingExpectedTables,
      fkViolations,
      nonEmptyTables,
    };
  }

  // Read-only 0023 preflight: prove every currently required retired table is
  // empty and has no inbound FK from an active table before declaring the plan ready.
  // The separate destructive approval is still required by migrate mode.
  let cleanupPreflight = null;
  if (cleanupPending) {
    const cleanup = evaluate0023CleanupPreconditions({
      objects,
      migrationNames,
      legacyRowCounts: tableRowCounts,
      incomingFkRefs,
      cleanupApproval: LEGACY_CLEANUP_APPROVAL_PHRASE,
    });
    cleanupPreflight = cleanup;
    if (!cleanup.ok) {
      reasons.push(...cleanup.blockers);
      return {
        status: 'LEGACY_CLEANUP_BLOCKED',
        safeToMigrate: false,
        reasons,
        tableNames,
        unexpectedTables,
        appliedMigrations: migrationNames,
        pendingMigrations: ledger.pending,
        ledger,
        nonEmptyTables,
        cleanupPreflight: cleanup,
      };
    }
  }

  if (ledger.pending.length === 0) {
    const missingFull = EXPECTED_FULL_TABLES.filter((t) => !tableNames.includes(t));
    if (missingFull.length > 0) {
      reasons.push(`All ${ALL_MIGRATIONS_FULL.length} migrations are recorded, but ${missingFull.length} table(s) are missing: ${missingFull.join(', ')}`);
      return {
        status: 'INCONSISTENT_STATE',
        safeToMigrate: false,
        reasons,
        tableNames,
        unexpectedTables,
        appliedMigrations: migrationNames,
        pendingMigrations: [],
        ledger,
        nonEmptyTables,
      };
    }
    return {
      status: 'FULL_SCHEMA_UP_TO_DATE',
      safeToMigrate: false,
      reasons: [`All ${ALL_MIGRATIONS_FULL.length} contiguous migrations (${MIGRATION_RANGE_LABEL}) and ${EXPECTED_FULL_TABLES.length} expected tables are already present.`],
      tableNames,
      expectedTableCount: expectedPrefixTables?.length ?? EXPECTED_FULL_TABLES.length,
      missingExpectedTables,
      unexpectedTables,
      appliedMigrations: migrationNames,
      pendingMigrations: [],
      ledger,
      nonEmptyTables,
    };
  }

  // Known baseline safety check: if on 0001-0004, confirm all 19 baseline tables exist
  if (
    migrationNames.length === EXPECTED_MIGRATIONS.length &&
    EXPECTED_MIGRATIONS.every((m, idx) => migrationNames[idx] === m)
  ) {
    const missingBaseline = EXPECTED_TABLES.filter((t) => !tableNames.includes(t));
    if (missingBaseline.length > 0) {
      reasons.push(`Baseline 0001-0004 recorded, but missing table(s): ${missingBaseline.join(', ')}`);
      return {
        status: 'ALREADY_PARTIAL_SCHEMA',
        safeToMigrate: false,
        reasons,
        tableNames,
        unexpectedTables,
        appliedMigrations: migrationNames,
        pendingMigrations: ledger.pending,
        ledger,
        nonEmptyTables,
      };
    }
  }

  return {
    status: 'READY_FULL_UPGRADE',
    safeToMigrate: true,
    reasons: [
      `Contiguous prefix (${migrationNames.length}/${ALL_MIGRATIONS_FULL.length}) and current foreign-key integrity verified; ${ledger.pending.length} migration(s) pending in order.`,
    ],
    tableNames,
    unexpectedTables,
    appliedMigrations: migrationNames,
    pendingMigrations: ledger.pending,
    ledger,
    expectedTableCount: expectedPrefixTables?.length ?? null,
    missingExpectedTables,
    nonEmptyTables,
    ...(cleanupPreflight ? { cleanupPreflight } : {}),
  };
}

export function evaluateV3SchemaVerification(objects, fkViolations = [], migrationNames = null) {
  const tableNames = objects
    .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
    .map((o) => String(o.name))
    .sort();
  const expectedSet = new Set(EXPECTED_V3_TABLES);
  const missingTables = EXPECTED_V3_TABLES.filter((name) => !tableNames.includes(name));
  const unexpectedTables = tableNames.filter((name) => !expectedSet.has(name));

  const missingMigrations =
    migrationNames === null
      ? []
      : ALL_MIGRATIONS_V3.filter((name) => !migrationNames.includes(name));
  const unexpectedMigrations =
    migrationNames === null
      ? []
      : migrationNames.filter((name) => !ALL_MIGRATIONS_V3.includes(name));
  const migrationsOk =
    migrationNames === null ||
    (missingMigrations.length === 0 && unexpectedMigrations.length === 0);

  return {
    ok:
      missingTables.length === 0 &&
      unexpectedTables.length === 0 &&
      migrationsOk &&
      fkViolations.length === 0,
    tableCount: tableNames.length,
    expectedTableCount: EXPECTED_V3_TABLES.length,
    missingTables,
    unexpectedTables,
    migrationsChecked: migrationNames !== null,
    migrationCount: migrationNames === null ? null : migrationNames.length,
    expectedMigrationCount: ALL_MIGRATIONS_V3.length,
    missingMigrations,
    unexpectedMigrations,
    fkViolations,
  };
}

const INTERNAL_TABLE_PREFIXES = ['sqlite_', '_cf_'];
const SYSTEM_TABLE_NAMES = new Set(['d1_migrations']);

function isUserTable(name) {
  return (
    !INTERNAL_TABLE_PREFIXES.some((prefix) => name.startsWith(prefix)) &&
    !SYSTEM_TABLE_NAMES.has(name)
  );
}

export function checkApprovalGate(mode, approvalValue) {
  if (!(mode in APPROVAL_PHRASES)) {
    return { ok: true, required: null };
  }
  const required = APPROVAL_PHRASES[mode];
  if (approvalValue !== required) {
    return {
      ok: false,
      required,
      error: `Refusing to run "${mode}" without explicit approval phrase "${required}".`,
    };
  }
  return { ok: true, required };
}

export function verifyWranglerConfigText(tomlText) {
  const errors = [];
  if (!new RegExp(`^name\\s*=\\s*"${WORKER_NAME}"\\s*$`, 'm').test(tomlText)) {
    errors.push(`wrangler.toml Worker name must be "${WORKER_NAME}".`);
  }
  if (!new RegExp(`^database_name\\s*=\\s*"${DATABASE_NAME}"\\s*$`, 'm').test(tomlText)) {
    errors.push(`wrangler.toml database_name must be "${DATABASE_NAME}".`);
  }
  if (!new RegExp(`^database_id\\s*=\\s*"${DATABASE_ID}"\\s*$`, 'm').test(tomlText)) {
    errors.push(`wrangler.toml database_id must be "${DATABASE_ID}".`);
  }
  if (!new RegExp(`^migrations_dir\\s*=\\s*"${MIGRATIONS_DIR}"\\s*$`, 'm').test(tomlText)) {
    errors.push(`wrangler.toml migrations_dir must be "${MIGRATIONS_DIR}".`);
  }
  return { ok: errors.length === 0, errors };
}

export const SAFE_IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function formatWranglerFailure(args, err) {
  const cmd = `npx --yes wrangler ${args.join(' ')}`;
  const status = err?.status ?? 'unknown';
  const signal = err?.signal ? ` (signal: ${err.signal})` : '';
  const stdout = err?.stdout ? String(err.stdout).trim() : '';
  const stderr = err?.stderr ? String(err.stderr).trim() : '';
  const parts = [`Wrangler command failed (exit ${status}${signal}): ${cmd}`];
  if (stderr) {
    parts.push(`--- stderr ---\n${stderr}`);
  }
  if (stdout) {
    parts.push(`--- stdout ---\n${stdout}`);
  }
  if (!stderr && !stdout && err?.message) {
    parts.push(`Details: ${err.message}`);
  }
  return parts.join('\n');
}

export function buildTableCountQuery(tableName) {
  if (!SAFE_IDENTIFIER_RE.test(tableName)) {
    throw new Error(`Unsafe SQL table identifier rejected: "${tableName}"`);
  }
  return `SELECT COUNT(*) AS cnt FROM "${tableName}";`;
}

export function buildDemoCountQuery(tableName, isDemo) {
  if (!Object.hasOwn(EXPECTED_DEMO_COUNTS, tableName)) {
    throw new Error(`Unexpected demo table rejected: "${tableName}"`);
  }
  if (isDemo !== 0 && isDemo !== 1) {
    throw new Error(`Invalid is_demo flag: ${String(isDemo)}`);
  }
  return `SELECT COUNT(*) AS cnt FROM "${tableName}" WHERE is_demo = ${isDemo};`;
}

export function parseWranglerJson(stdout) {
  const trimmed = stdout.trim();
  const startIdx = trimmed.indexOf('[');
  if (startIdx === -1) {
    throw new Error(`Could not locate JSON output from Wrangler.\n--- raw output ---\n${trimmed}`);
  }
  const parsed = JSON.parse(trimmed.slice(startIdx));
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected Wrangler JSON shape (expected array).');
  }
  const d1Error = parsed.find((entry) => entry && entry.success === false);
  if (d1Error) {
    throw new Error(`D1 query returned failure: ${JSON.stringify(d1Error)}`);
  }
  return parsed.flatMap((entry) => (Array.isArray(entry?.results) ? entry.results : []));
}

/**
 * Evaluate remote DB state strictly before allowing any migration.
 * - `READY_EMPTY`: no app tables and no applied migrations.
 * - `READY_MIGRATIONS_ONLY`: only `d1_migrations` exists with 0 recorded migrations and 0 app tables.
 * - `FULL_SCHEMA_PRESENT`: all 18 expected tables exist (stop-and-review before touching).
 * - `ALREADY_PARTIAL_SCHEMA`: subset of expected tables or mismatched migration ledger -> BLOCK.
 * - `UNEXPECTED_TABLES`: any non-Draftwork table exists -> BLOCK.
 */
export function evaluateRemoteState(objects, migrationNames = [], tableRowCounts = {}) {
  const tableNames = objects
    .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
    .map((o) => String(o.name))
    .sort();
  const hasMigrationsTable = objects.some(
    (o) => o.type === 'table' && String(o.name) === 'd1_migrations',
  );

  const expectedSet = new Set(EXPECTED_TABLES);
  const unexpectedTables = tableNames.filter((name) => !expectedSet.has(name));
  const matchedTables = tableNames.filter((name) => expectedSet.has(name));
  const missingTables = EXPECTED_TABLES.filter((name) => !tableNames.includes(name));
  const unexpectedMigrations = migrationNames.filter(
    (name) => !EXPECTED_MIGRATIONS.includes(name),
  );
  const nonEmptyTables = Object.entries(tableRowCounts)
    .filter(([, count]) => Number(count) > 0)
    .map(([name, count]) => ({ table: name, count: Number(count) }));

  const reasons = [];

  if (unexpectedTables.length > 0) {
    reasons.push(`Unexpected table(s) found: ${unexpectedTables.join(', ')}`);
  }
  if (unexpectedMigrations.length > 0) {
    reasons.push(`Unexpected migration entry(s) in d1_migrations: ${unexpectedMigrations.join(', ')}`);
  }

  if (unexpectedTables.length > 0) {
    return {
      status: 'UNEXPECTED_TABLES',
      safeToMigrate: false,
      reasons,
      tableNames,
      matchedTables,
      missingTables,
      unexpectedTables,
      hasMigrationsTable,
      appliedMigrations: migrationNames,
      nonEmptyTables,
    };
  }

  if (tableNames.length === 0) {
    if (hasMigrationsTable && migrationNames.length > 0) {
      reasons.push(
        `d1_migrations records ${migrationNames.length} migration(s), but 0 application tables exist.`,
      );
      return {
        status: 'INCONSISTENT_STATE',
        safeToMigrate: false,
        reasons,
        tableNames,
        matchedTables,
        missingTables,
        unexpectedTables,
        hasMigrationsTable,
        appliedMigrations: migrationNames,
        nonEmptyTables,
      };
    }
    return {
      status: hasMigrationsTable ? 'READY_MIGRATIONS_ONLY' : 'READY_EMPTY',
      safeToMigrate: true,
      reasons: [],
      tableNames,
      matchedTables,
      missingTables,
      unexpectedTables,
      hasMigrationsTable,
      appliedMigrations: migrationNames,
      nonEmptyTables,
    };
  }

  const pre0004Applied =
    migrationNames.length === 3 &&
    migrationNames[0] === '0001_initial_schema.sql' &&
    migrationNames[1] === '0002_schema_parity.sql' &&
    migrationNames[2] === '0003_schema_hardening.sql';
  const hasExactPre0004Tables =
    tableNames.length === PRE_0004_TABLES.length &&
    PRE_0004_TABLES.every((name) => tableNames.includes(name));

  if (pre0004Applied && hasExactPre0004Tables && unexpectedMigrations.length === 0) {
    return {
      status: 'READY_INCREMENTAL_MIGRATION',
      safeToMigrate: true,
      reasons: ['Migrations 0001-0003 are applied cleanly; 0004_v1_completion.sql is pending.'],
      tableNames,
      matchedTables,
      missingTables,
      unexpectedTables,
      hasMigrationsTable,
      appliedMigrations: migrationNames,
      nonEmptyTables,
    };
  }

  if (missingTables.length > 0 || unexpectedMigrations.length > 0) {
    if (missingTables.length > 0) {
      reasons.push(`Partial schema detected; missing ${missingTables.length} expected table(s): ${missingTables.join(', ')}`);
    }
    return {
      status: 'ALREADY_PARTIAL_SCHEMA',
      safeToMigrate: false,
      reasons,
      tableNames,
      matchedTables,
      missingTables,
      unexpectedTables,
      hasMigrationsTable,
      appliedMigrations: migrationNames,
      nonEmptyTables,
    };
  }

  return {
    status: 'FULL_SCHEMA_PRESENT',
    safeToMigrate: false,
    reasons: [
      `All ${EXPECTED_TABLES.length} Draftwork tables already exist. Review migration ledger and row counts before making changes.`,
    ],
    tableNames,
    matchedTables,
    missingTables,
    unexpectedTables,
    hasMigrationsTable,
    appliedMigrations: migrationNames,
    nonEmptyTables,
  };
}

export function evaluateSchemaVerification(
  objects,
  fkCount,
  fkViolations,
  migrationNames = null,
) {
  const tableNames = objects
    .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
    .map((o) => String(o.name));
  const indexNames = new Set(
    objects
      .filter((o) => o.type === 'index' && !String(o.name).startsWith('sqlite_'))
      .map((o) => String(o.name)),
  );
  const triggerNames = new Set(
    objects.filter((o) => o.type === 'trigger').map((o) => String(o.name)),
  );

  const expectedSet = new Set(EXPECTED_TABLES);
  const missingTables = EXPECTED_TABLES.filter((name) => !tableNames.includes(name));
  const unexpectedTables = tableNames.filter((name) => !expectedSet.has(name));
  const missingIndexes = EXPECTED_INDEXES.filter((name) => !indexNames.has(name));
  const missingTriggers = EXPECTED_TRIGGERS.filter((name) => !triggerNames.has(name));

  const missingMigrations =
    migrationNames === null
      ? []
      : EXPECTED_MIGRATIONS.filter((name) => !migrationNames.includes(name));
  const unexpectedMigrations =
    migrationNames === null
      ? []
      : migrationNames.filter((name) => !EXPECTED_MIGRATIONS.includes(name));
  const migrationsOk =
    migrationNames === null ||
    (missingMigrations.length === 0 && unexpectedMigrations.length === 0);

  const ok =
    missingTables.length === 0 &&
    unexpectedTables.length === 0 &&
    missingIndexes.length === 0 &&
    missingTriggers.length === 0 &&
    migrationsOk &&
    fkCount === EXPECTED_FK_COUNT &&
    fkViolations.length === 0;

  return {
    ok,
    tableCount: tableNames.length,
    missingTables,
    unexpectedTables,
    indexCount: EXPECTED_INDEXES.length - missingIndexes.length,
    missingIndexes,
    triggerCount: EXPECTED_TRIGGERS.length - missingTriggers.length,
    missingTriggers,
    migrationsChecked: migrationNames !== null,
    migrationCount: migrationNames === null ? null : migrationNames.length,
    missingMigrations,
    unexpectedMigrations,
    fkCount,
    expectedFkCount: EXPECTED_FK_COUNT,
    fkViolations,
  };
}

export function evaluateSeedVerification(demoCounts, realCounts, safetyChecks, fkViolations) {
  const mismatches = [];
  for (const [table, expected] of Object.entries(EXPECTED_DEMO_COUNTS)) {
    const actual = Number(demoCounts[table] ?? 0);
    if (actual !== expected) {
      mismatches.push({ table, expected, actual });
    }
  }

  const safetyFailures = [];
  if (Number(safetyChecks.demoUsersWithPassword ?? 0) > 0) {
    safetyFailures.push(`${safetyChecks.demoUsersWithPassword} demo user(s) unexpectedly have password_hash set.`);
  }
  if (Number(safetyChecks.demoUsersVerified ?? 0) > 0) {
    safetyFailures.push(`${safetyChecks.demoUsersVerified} demo user(s) unexpectedly have email_verified_at set.`);
  }
  if (Number(safetyChecks.demoContributionsVerified ?? 0) > 0) {
    safetyFailures.push(
      `${safetyChecks.demoContributionsVerified} demo contribution(s) are not self_reported or have a reviewer set.`,
    );
  }

  const realRowTables = Object.entries(realCounts)
    .filter(([, count]) => Number(count) > 0)
    .map(([table, count]) => ({ table, count: Number(count) }));

  const ok = mismatches.length === 0 && safetyFailures.length === 0 && fkViolations.length === 0;

  return {
    ok,
    mismatches,
    safetyFailures,
    realRowTables,
    fkViolations,
  };
}

function runWrangler(args, { parseJson = false, inheritOutput = false } = {}) {
  let output = '';
  try {
    output = execFileSync('npx', ['--yes', 'wrangler', ...args], {
      encoding: 'utf8',
      stdio: inheritOutput ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    throw new Error(formatWranglerFailure(args, err));
  }
  if (parseJson) {
    return parseWranglerJson(output);
  }
  return output;
}

function executeSqlJson(sql, targetFlag) {
  return runWrangler(
    ['d1', 'execute', DATABASE_NAME, targetFlag, '--json', '--command', sql],
    { parseJson: true },
  );
}

function collectRemoteObjects(targetFlag) {
  return executeSqlJson(
    "SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type, name;",
    targetFlag,
  );
}

function collectMigrationNames(objects, targetFlag) {
  const hasMigrationsTable = objects.some(
    (o) => o.type === 'table' && String(o.name) === 'd1_migrations',
  );
  if (!hasMigrationsTable) return [];
  const rows = executeSqlJson('SELECT name FROM d1_migrations ORDER BY id ASC;', targetFlag);
  return rows.map((r) => String(r.name));
}

export function collectRowCounts(tableNames, targetFlag, executeSqlFn = executeSqlJson) {
  if (tableNames.length === 0) return {};
  const counts = {};
  for (const tableName of tableNames) {
    const sql = buildTableCountQuery(tableName);
    try {
      const rows = executeSqlFn(sql, targetFlag);
      counts[tableName] = Number(rows[0]?.cnt ?? 0);
    } catch (err) {
      throw new Error(
        `Failed counting rows in table "${tableName}" (${sql}):\n${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return counts;
}

export function collectDemoAndRealCounts(targetFlag, executeSqlFn = executeSqlJson) {
  const demoCounts = {};
  const realCounts = {};
  for (const tableName of Object.keys(EXPECTED_DEMO_COUNTS)) {
    const demoSql = buildDemoCountQuery(tableName, 1);
    const realSql = buildDemoCountQuery(tableName, 0);
    try {
      const demoRows = executeSqlFn(demoSql, targetFlag);
      demoCounts[tableName] = Number(demoRows[0]?.cnt ?? 0);
      const realRows = executeSqlFn(realSql, targetFlag);
      realCounts[tableName] = Number(realRows[0]?.cnt ?? 0);
    } catch (err) {
      throw new Error(
        `Failed counting demo/real rows in table "${tableName}":\n${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { demoCounts, realCounts };
}

function collectDemoSafetyChecks(targetFlag) {
  const rows = executeSqlJson(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE is_demo = 1 AND password_hash IS NOT NULL) AS demoUsersWithPassword,
       (SELECT COUNT(*) FROM users WHERE is_demo = 1 AND email_verified_at IS NOT NULL) AS demoUsersVerified,
       (SELECT COUNT(*) FROM contributions WHERE is_demo = 1 AND (verification_status != 'self_reported' OR reviewed_by_user_id IS NOT NULL)) AS demoContributionsVerified;`,
    targetFlag,
  );
  return rows[0] ?? {};
}

function collectFkSummary(targetFlag) {
  let fkCount = 0;
  for (const table of EXPECTED_TABLES) {
    const fks = executeSqlJson(`PRAGMA foreign_key_list("${table}");`, targetFlag);
    fkCount += fks.length;
  }
  const violations = executeSqlJson('PRAGMA foreign_key_check;', targetFlag);
  return { fkCount, violations };
}

function runInspect(targetFlag) {
  console.log(`\n=== Draftwork D1 Inspection (${DATABASE_NAME} / ${targetFlag}) ===`);
  console.log('\n1. Running wrangler d1 migrations list...');
  runWrangler(['d1', 'migrations', 'list', DATABASE_NAME, targetFlag], { inheritOutput: true });
  console.log(`\n2. Inspecting all current user tables and validating the contiguous ${MIGRATION_RANGE_LABEL} schema prefix...`);
  const plan = runPlanUpgrade(targetFlag);
  console.log(`Migrations table:    ${plan.hasMigrationsTable ? 'present' : 'not yet created'}`);
  return plan;
}
function runVerify(targetFlag) {
  console.log(`\n=== Draftwork D1 Schema Verification (${DATABASE_NAME} / ${targetFlag}) ===`);
  const objects = collectRemoteObjects(targetFlag);
  const migrationNames = collectMigrationNames(objects, targetFlag);
  const presentUserTables = objects
    .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
    .map((o) => String(o.name));
  const missingTablesBeforeFk = EXPECTED_TABLES.filter((name) => !presentUserTables.includes(name));
  const { fkCount, violations } =
    missingTablesBeforeFk.length === 0 ? collectFkSummary(targetFlag) : { fkCount: 0, violations: [] };
  const report = evaluateSchemaVerification(objects, fkCount, violations, migrationNames);

  console.log(`Tables:         ${report.tableCount}/${EXPECTED_TABLES.length}`);
  console.log(`Migrations:     ${report.migrationCount ?? 0}/${EXPECTED_MIGRATIONS.length}`);
  console.log(`Foreign keys:   ${report.fkCount}/${report.expectedFkCount}`);
  console.log(`Named indexes:  ${report.indexCount}/${EXPECTED_INDEXES.length}`);
  console.log(`Triggers:       ${report.triggerCount}/${EXPECTED_TRIGGERS.length}`);
  console.log(`FK violations:  ${report.fkViolations.length}`);

  if (report.missingTables.length > 0) console.error(`Missing tables: ${report.missingTables.join(', ')}`);
  if (report.unexpectedTables.length > 0) console.error(`Unexpected tables: ${report.unexpectedTables.join(', ')}`);
  if (report.missingMigrations.length > 0) {
    console.error(`Missing migrations in d1_migrations: ${report.missingMigrations.join(', ')}`);
  }
  if (report.unexpectedMigrations.length > 0) {
    console.error(`Unexpected migrations in d1_migrations: ${report.unexpectedMigrations.join(', ')}`);
  }
  if (report.missingIndexes.length > 0) console.error(`Missing indexes: ${report.missingIndexes.join(', ')}`);
  if (report.missingTriggers.length > 0) console.error(`Missing triggers: ${report.missingTriggers.join(', ')}`);
  if (report.fkViolations.length > 0) console.error(`FK violations detected: ${JSON.stringify(report.fkViolations)}`);

  return report;
}

function runVerifySeed(targetFlag) {
  console.log(`\n=== Draftwork D1 Seed Verification (${DATABASE_NAME} / ${targetFlag}) ===`);
  const objects = collectRemoteObjects(targetFlag);
  const presentUserTables = objects
    .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
    .map((o) => String(o.name));
  const missingTables = EXPECTED_TABLES.filter((name) => !presentUserTables.includes(name));
  if (missingTables.length > 0) {
    throw new Error(
      `Cannot verify seed because expected table(s) are missing: ${missingTables.join(', ')}`,
    );
  }
  const { demoCounts, realCounts } = collectDemoAndRealCounts(targetFlag);
  const safetyChecks = collectDemoSafetyChecks(targetFlag);
  const violations = executeSqlJson('PRAGMA foreign_key_check;', targetFlag);
  const report = evaluateSeedVerification(demoCounts, realCounts, safetyChecks, violations);

  console.log('Demo row counts (is_demo = 1):');
  for (const [table, expected] of Object.entries(EXPECTED_DEMO_COUNTS)) {
    const actual = Number(demoCounts[table] ?? 0);
    const mark = actual === expected ? 'OK' : 'MISMATCH';
    console.log(`  - ${table}: ${actual}/${expected} [${mark}]`);
  }
  if (report.realRowTables.length > 0) {
    console.log('Existing non-demo rows (is_demo = 0):');
    for (const entry of report.realRowTables) {
      console.log(`  - ${entry.table}: ${entry.count}`);
    }
  } else {
    console.log('Existing non-demo rows: (none)');
  }
  console.log(`FK violations: ${report.fkViolations.length}`);
  if (report.safetyFailures.length > 0) {
    for (const failure of report.safetyFailures) console.error(`SAFETY FAILURE: ${failure}`);
  }

  return report;
}

function parseCliArgs(argv) {
  const args = { mode: 'inspect', target: 'remote', approve: '', approveCleanup: '' };
  for (const raw of argv) {
    if (raw.startsWith('--mode=')) args.mode = raw.slice('--mode='.length);
    else if (raw === '--local') args.target = 'local';
    else if (raw === '--remote') args.target = 'remote';
    else if (raw.startsWith('--approve=')) args.approve = raw.slice('--approve='.length);
    else if (raw.startsWith('--approve-cleanup=')) args.approveCleanup = raw.slice('--approve-cleanup='.length);
    else throw new Error(`Unknown argument: ${raw}`);
  }
  return args;
}

function runVerifyV3(targetFlag) {
  console.log(`\n=== Draftwork D1 Full V3 Schema Verification (${DATABASE_NAME} / ${targetFlag}) ===`);
  const seq = validateMigrationFileSequence();
  if (!seq.ok) {
    console.error('Migration sequence check FAILED:', JSON.stringify(seq));
  }
  const objects = collectRemoteObjects(targetFlag);
  const migrationNames = collectMigrationNames(objects, targetFlag);
  const violations = executeSqlJson('PRAGMA foreign_key_check;', targetFlag);
  const report = evaluateV3SchemaVerification(objects, violations, migrationNames);

  console.log(`Tables:         ${report.tableCount}/${report.expectedTableCount}`);
  console.log(`Migrations:     ${report.migrationCount ?? 0}/${report.expectedMigrationCount}`);
  console.log(`FK violations:  ${report.fkViolations.length}`);
  if (report.missingTables.length > 0) console.error(`Missing V3 tables: ${report.missingTables.join(', ')}`);
  if (report.unexpectedTables.length > 0) console.error(`Unexpected tables: ${report.unexpectedTables.join(', ')}`);
  if (report.missingMigrations.length > 0) console.error(`Pending migrations: ${report.missingMigrations.join(', ')}`);
  if (report.unexpectedMigrations.length > 0) console.error(`Unexpected migrations: ${report.unexpectedMigrations.join(', ')}`);
  if (report.fkViolations.length > 0) console.error(`FK violations detected: ${JSON.stringify(report.fkViolations)}`);
  return { ...report, ok: report.ok && seq.ok };
}

function runPlanUpgrade(targetFlag) {
  console.log(`\n=== Draftwork D1 Contiguous Upgrade Plan (${DATABASE_NAME} / ${targetFlag}) ===`);
  const seq = validateMigrationFileSequence();
  if (!seq.ok) {
    console.error('Migration file sequence check FAILED:', JSON.stringify(seq));
  }
  const objects = collectRemoteObjects(targetFlag);
  const migrationNames = collectMigrationNames(objects, targetFlag);
  const userTables = objects
    .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
    .map((o) => String(o.name));
  const rowCounts = collectRowCounts(userTables, targetFlag);
  const incomingFkRefs = collectLegacyIncomingFkRefs(userTables, targetFlag);
  const fkViolations = executeSqlJson('PRAGMA foreign_key_check;', targetFlag);
  const plan = evaluateAdditiveUpgradeState(objects, migrationNames, rowCounts, incomingFkRefs, fkViolations);
  console.log(`Status:              ${plan.status}`);
  console.log(`Safe to upgrade:     ${plan.safeToMigrate && seq.ok ? 'YES (contiguous migration sequence + schema/FK checks)' : 'NO'}`);
  console.log(`Applied migrations:  ${plan.appliedMigrations.length}/${ALL_MIGRATIONS_FULL.length}`);
  console.log(`Pending migrations:  ${plan.pendingMigrations.length}`);
  console.log(`User tables:         ${plan.tableNames.length}/${plan.expectedTableCount ?? 'manifest not asserted for this prefix'}`);
  console.log(`Table row counts:    ${userTables.length}/${userTables.length} inspected`);
  console.log(`FK violations:       ${plan.fkViolations?.length ?? 0}`);
  if (plan.fkViolations?.length > 0) {
    console.error(`FK violations detected: ${JSON.stringify(plan.fkViolations)}`);
  }
  if (plan.nonEmptyTables.length > 0) {
    console.log('Non-empty tables:');
    for (const entry of plan.nonEmptyTables) console.log(`  - ${entry.table}: ${entry.count} row(s)`);
  } else {
    console.log('Non-empty tables:    (none; all current user tables were counted)');
  }
  if (plan.pendingMigrations.length > 0) {
    for (const name of plan.pendingMigrations) console.log(`  - ${name}`);
  }
  for (const r of plan.reasons) console.log(`Note: ${r}`);
  if (plan.cleanupPreflight) {
    console.log('0023 cleanup read-only preflight:');
    for (const [table, count] of Object.entries(plan.cleanupPreflight.legacyRowCounts ?? {})) {
      console.log(`  - ${table}: ${Number(count)} row(s)`);
    }
    console.log(`  - Incoming active-table FK references: ${plan.cleanupPreflight.incomingFkRefs.length}`);
    console.log('  - Separate destructive approval is still required when running migrate mode.');
  }
  const hasMigrationsTable = objects.some((o) => o.type === 'table' && String(o.name) === 'd1_migrations');
  return { ...plan, seqOk: seq.ok, hasMigrationsTable };
}

function collectLegacyIncomingFkRefs(userTables, targetFlag) {
  const retiredSet = new Set(RETIRED_TABLES_IN_0023);
  const refs = [];
  for (const tbl of userTables) {
    if (!SAFE_IDENTIFIER_RE.test(tbl) || retiredSet.has(tbl)) continue;
    const fks = executeSqlJson(`PRAGMA foreign_key_list("${tbl}");`, targetFlag);
    for (const fk of fks) {
      if (retiredSet.has(String(fk.table))) {
        refs.push({ fromTable: tbl, fromColumn: String(fk.from), toTable: String(fk.table) });
      }
    }
  }
  return refs;
}

function runVerifyFull(targetFlag) {
  console.log(`\n=== Draftwork D1 Full ${MIGRATION_RANGE_LABEL} Schema Verification (${DATABASE_NAME} / ${targetFlag}) ===`);
  const seq = validateMigrationFileSequence();
  if (!seq.ok) {
    console.error('Migration file sequence check FAILED:', JSON.stringify(seq));
  }
  const objects = collectRemoteObjects(targetFlag);
  const migrationNames = collectMigrationNames(objects, targetFlag);
  const violations = executeSqlJson('PRAGMA foreign_key_check;', targetFlag);
  const report = evaluateFullSchemaVerification(objects, violations, migrationNames);
  console.log(`Tables:         ${report.tableCount}/${report.expectedTableCount}`);
  console.log(`Indexes:        ${report.indexCount}/${report.expectedIndexCount}`);
  console.log(`Triggers:       ${report.triggerCount}/${report.expectedTriggerCount}`);
  console.log(`Migrations:     ${report.migrationCount ?? 0}/${report.expectedMigrationCount}`);
  console.log(`Ledger OK:      ${report.ledger.ok}`);
  console.log(`FK violations:  ${report.fkViolations.length}`);
  if (report.missingAppendOnlyTriggers.length > 0) {
    console.error(`Missing append-only triggers: ${report.missingAppendOnlyTriggers.join(', ')}`);
  }
  if (report.missingTables.length > 0) console.error(`Missing tables: ${report.missingTables.join(', ')}`);
  if (report.unexpectedTables.length > 0) console.error(`Unexpected tables: ${report.unexpectedTables.join(', ')}`);
  if (report.missingMigrations.length > 0) console.error(`Missing migrations: ${report.missingMigrations.join(', ')}`);
  if (report.unexpectedMigrations.length > 0) console.error(`Unexpected migrations: ${report.unexpectedMigrations.join(', ')}`);
  if (report.ledger.gaps.length > 0) console.error(`Migration gaps: ${report.ledger.gaps.join(', ')}`);
  if (report.fkViolations.length > 0) console.error(`FK violations detected: ${JSON.stringify(report.fkViolations)}`);
  return { ...report, ok: report.ok && seq.ok };
}

function main() {
  const { mode, target, approve, approveCleanup } = parseCliArgs(process.argv.slice(2));
  const validModes = new Set([
    'inspect',
    'verify',
    'verify-v3',
    'plan-upgrade',
    'verify-full',
    'verify-seed',
    'migrate',
    'seed',
  ]);
  if (!validModes.has(mode)) {
    throw new Error(`Unsupported mode "${mode}". Allowed: ${[...validModes].join(', ')}`);
  }

  const wranglerPath = path.resolve(process.cwd(), 'wrangler.toml');
  const configCheck = verifyWranglerConfigText(fs.readFileSync(wranglerPath, 'utf8'));
  if (!configCheck.ok) {
    for (const err of configCheck.errors) console.error(`CONFIG ERROR: ${err}`);
    process.exit(1);
  }

  const gate = checkApprovalGate(mode, approve || process.env.D1_APPROVAL_PHRASE || '');
  if (!gate.ok) {
    console.error(`APPROVAL REQUIRED: ${gate.error}`);
    process.exit(1);
  }

  const targetFlag = target === 'local' ? '--local' : '--remote';

  if (mode === 'inspect') {
    const state = runInspect(targetFlag);
    if (
      !state.seqOk || (!state.safeToMigrate && state.status !== 'FULL_SCHEMA_UP_TO_DATE')
    ) {
      console.error('\nSTOPPED: Remote database state requires manual review before applying migrations.');
      process.exit(1);
    }
    return;
  }

  if (mode === 'verify') {
    const report = runVerify(targetFlag);
    if (!report.ok) process.exit(1);
    console.log('\nSchema verification PASSED.');
    return;
  }

  if (mode === 'verify-v3') {
    const report = runVerifyV3(targetFlag);
    if (!report.ok) process.exit(1);
    console.log('\nFull Draftwork V3 schema verification PASSED.');
    return;
  }

  if (mode === 'plan-upgrade') {
    const plan = runPlanUpgrade(targetFlag);
    if (!plan.seqOk || (!plan.safeToMigrate && plan.status !== 'FULL_SCHEMA_UP_TO_DATE')) {
      process.exit(1);
    }
    return;
  }

  if (mode === 'verify-full') {
    const report = runVerifyFull(targetFlag);
    if (!report.ok) process.exit(1);
    console.log(`\nFull Draftwork ${MIGRATION_RANGE_LABEL} schema verification PASSED.`);
    return;
  }

  if (mode === 'verify-seed') {
    const report = runVerifySeed(targetFlag);
    if (!report.ok) process.exit(1);
    console.log('\nDemo seed verification PASSED.');
    return;
  }

  if (mode === 'migrate') {
    // The production upgrade target is the complete contiguous sequence (0001-0035).
    const plan = runPlanUpgrade(targetFlag);
    if (!plan.seqOk) {
      console.error('\nSTOPPED: Migration files are not a valid contiguous sequence.');
      process.exit(1);
    }
    if (plan.status === 'FULL_SCHEMA_UP_TO_DATE') {
      const alreadyComplete = runVerifyFull(targetFlag);
      if (!alreadyComplete.ok) {
        console.error('\nSTOPPED: Full schema verification FAILED for an already-migrated database.');
        process.exit(1);
      }
      console.log(`\nAll ${MIGRATION_RANGE_LABEL} migrations are already applied and verified; nothing to do.`);
      return;
    }
    if (!plan.safeToMigrate) {
      console.error(
        `\nSTOPPED: Refusing to apply migrations while remote status is "${plan.status}". Review the upgrade plan above.`,
      );
      process.exit(1);
    }

    // Mandatory destructive cleanup gate before 0023_remove_legacy_currencies.sql can ever execute
    if (plan.pendingMigrations.includes('0023_remove_legacy_currencies.sql')) {
      const objects = collectRemoteObjects(targetFlag);
      const userTables = objects
        .filter((o) => o.type === 'table' && isUserTable(String(o.name)))
        .map((o) => String(o.name));
      const existingRetired = RETIRED_TABLES_IN_0023.filter((t) => userTables.includes(t));
      const legacyRowCounts = collectRowCounts(existingRetired, targetFlag);
      const incomingFkRefs = collectLegacyIncomingFkRefs(userTables, targetFlag);
      const preflight = evaluate0023CleanupPreconditions({
        objects,
        migrationNames: plan.appliedMigrations,
        legacyRowCounts,
        incomingFkRefs,
        cleanupApproval: approveCleanup || process.env.D1_LEGACY_CLEANUP_APPROVAL || '',
      });
      if (!preflight.ok) {
        console.error('\nSTOPPED: 0023 legacy currency cleanup precondition check FAILED:');
        for (const blocker of preflight.blockers) console.error(`  - ${blocker}`);
        process.exit(1);
      }
      console.log('\n0023 legacy cleanup preconditions PASSED (all retired tables empty, 0 external FKs, separate approval verified).');
    }

    console.log(`\nApplying pending migrations to ${DATABASE_NAME} (${targetFlag})...`);
    runWrangler(['d1', 'migrations', 'apply', DATABASE_NAME, targetFlag, '--force'], { inheritOutput: true });
    const verifyReport = runVerifyFull(targetFlag);
    if (!verifyReport.ok) {
      console.error(`\nSTOPPED: Post-migration full ${MIGRATION_RANGE_LABEL} verification FAILED.`);
      process.exit(1);
    }
    console.log(`\nAll pending migrations applied and full ${MIGRATION_RANGE_LABEL} schema verification PASSED.`);
    return;
  }

  if (mode === 'seed') {
    const schemaReport = runVerify(targetFlag);
    if (!schemaReport.ok) {
      console.error('\nSTOPPED: Schema verification failed. Refusing to execute seed.');
      process.exit(1);
    }

    const preSeed = collectDemoAndRealCounts(targetFlag);
    const allSeeded = Object.entries(EXPECTED_DEMO_COUNTS).every(
      ([table, expected]) => Number(preSeed.demoCounts[table] ?? 0) === expected,
    );
    if (allSeeded) {
      console.log('\nSKIP_ALREADY_SEEDED: All expected is_demo = 1 rows are already present. Seed was not re-run.');
      const verifySeedReport = runVerifySeed(targetFlag);
      if (!verifySeedReport.ok) process.exit(1);
      return;
    }

    const partialDemoTables = Object.entries(preSeed.demoCounts).filter(([, c]) => Number(c) > 0);
    if (partialDemoTables.length > 0) {
      console.error(
        `\nSTOPPED: Partial demo data detected (${partialDemoTables.map(([t, c]) => `${t}=${c}`).join(', ')}). Inspect manually before re-running seed.`,
      );
      process.exit(1);
    }

    console.log(`\nExecuting one-time demo seed (${SEED_FILE}) on ${DATABASE_NAME} (${targetFlag})...`);
    runWrangler(['d1', 'execute', DATABASE_NAME, targetFlag, `--file=${SEED_FILE}`], {
      inheritOutput: true,
    });
    const seedReport = runVerifySeed(targetFlag);
    if (!seedReport.ok) {
      console.error('\nSTOPPED: Demo seed verification FAILED.');
      process.exit(1);
    }
    console.log('\nOne-time demo seed applied and verified.');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (err) {
    console.error(`\nERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
