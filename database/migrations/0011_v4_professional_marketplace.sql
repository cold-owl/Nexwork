-- Draftwork Migration 0011: Professional Identity, Talent Marketplace & Freelance Economy
-- Strictly additive. Does NOT modify or drop any tables or rows from migrations 0001–0010.
-- Covers:
--   Workstream 1: Advanced Developer Portfolios & Case Studies
--   Workstream 2: External Achievement Connections & 4-Tier Verification
--   Workstream 3: Company Hiring Profiles, Shortlists & Private Recruiter Notes
--   Workstream 4: Freelance Services Marketplace, Packages, Orders & Verified Reviews
--   Workstream 5B: Distinct Project Contracts & Milestones
--   Workstream 6: Payment-Provider-Independent Ledger Metadata (ZERO card details, ZERO custom escrow)
--   Workstream 7 & 8: Eligibility Declarations, Marketplace Disputes & Attribution Disputes

-- --- WORKSTREAM 1: Portfolios & Case Studies ---
CREATE TABLE IF NOT EXISTS portfolio_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  headline TEXT NOT NULL DEFAULT '',
  introduction TEXT NOT NULL DEFAULT '',
  specialties_json TEXT NOT NULL DEFAULT '[]',
  featured_project_slugs_json TEXT NOT NULL DEFAULT '[]',
  pinned_contribution_ids_json TEXT NOT NULL DEFAULT '[]',
  section_order_json TEXT NOT NULL DEFAULT '["case_studies","projects","contributions","achievements","services","experience","education","awards","recommendations"]',
  hidden_sections_json TEXT NOT NULL DEFAULT '[]',
  contact_preferences TEXT NOT NULL DEFAULT 'on_platform_only'
    CHECK (contact_preferences IN ('on_platform_only', 'email_visible', 'paused')),
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_case_studies (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  project_slug TEXT,
  project_context TEXT NOT NULL DEFAULT '',
  problem_statement TEXT NOT NULL DEFAULT '',
  contribution_summary TEXT NOT NULL DEFAULT '',
  individual_responsibilities TEXT NOT NULL DEFAULT '',
  technologies_json TEXT NOT NULL DEFAULT '[]',
  technical_approach TEXT NOT NULL DEFAULT '',
  measurable_outcomes TEXT NOT NULL DEFAULT '',
  collaborators_json TEXT NOT NULL DEFAULT '[]',
  evidence_urls_json TEXT NOT NULL DEFAULT '[]',
  media_urls_json TEXT NOT NULL DEFAULT '[]',
  verification_status TEXT NOT NULL DEFAULT 'self_reported'
    CHECK (verification_status IN ('provider_verified', 'evidence_verified', 'publicly_linked', 'self_reported')),
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, slug)
);

CREATE TABLE IF NOT EXISTS portfolio_experience (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_title TEXT NOT NULL,
  organization_name TEXT NOT NULL,
  employment_type TEXT NOT NULL DEFAULT 'full_time',
  start_date TEXT NOT NULL,
  end_date TEXT,
  summary TEXT NOT NULL DEFAULT '',
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_education (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  institution TEXT NOT NULL,
  program TEXT NOT NULL,
  graduation_year TEXT,
  notes TEXT NOT NULL DEFAULT '',
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_awards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  issuer TEXT NOT NULL,
  issued_date TEXT,
  evidence_url TEXT,
  kind TEXT NOT NULL DEFAULT 'award' CHECK (kind IN ('award', 'certification')),
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_recommendations (
  id TEXT PRIMARY KEY,
  recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  relationship TEXT NOT NULL,
  body TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL,
  CHECK (recipient_user_id != author_user_id)
);

-- --- WORKSTREAM 2: External Achievements & Providers ---
-- Never store plaintext OAuth tokens here; only opaque server-side vault references if OAuth is configured.
CREATE TABLE IF NOT EXISTS external_provider_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  external_handle TEXT NOT NULL,
  profile_url TEXT NOT NULL,
  integration_mode TEXT NOT NULL
    CHECK (integration_mode IN ('oauth_supported', 'official_public_api', 'authorized_enterprise_only', 'profile_link_only')),
  connection_status TEXT NOT NULL DEFAULT 'connected'
    CHECK (connection_status IN ('connected', 'sync_error', 'disconnected')),
  granted_scopes_json TEXT NOT NULL DEFAULT '[]',
  token_ref TEXT,
  last_synced_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, provider_id)
);

CREATE TABLE IF NOT EXISTS external_achievements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  connection_id TEXT REFERENCES external_provider_connections(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  external_id TEXT,
  external_handle TEXT NOT NULL,
  title TEXT NOT NULL,
  metric_label TEXT NOT NULL DEFAULT '',
  metric_value TEXT NOT NULL DEFAULT '',
  award_or_rank TEXT,
  evidence_url TEXT,
  verification_status TEXT NOT NULL DEFAULT 'self_reported'
    CHECK (verification_status IN ('provider_verified', 'evidence_verified', 'publicly_linked', 'self_reported')),
  verification_method TEXT NOT NULL DEFAULT 'user_submitted',
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  last_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, provider_id, external_id)
);

-- --- WORKSTREAM 3: Company Talent Discovery & Hiring ---
CREATE TABLE IF NOT EXISTS hiring_profiles (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  hiring_headline TEXT NOT NULL DEFAULT '',
  company_stage TEXT NOT NULL DEFAULT '',
  remote_policy TEXT NOT NULL DEFAULT 'remote_friendly',
  locations_json TEXT NOT NULL DEFAULT '[]',
  is_verified_employer INTEGER NOT NULL DEFAULT 0 CHECK (is_verified_employer IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hiring_recruiters (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_level TEXT NOT NULL DEFAULT 'recruiter'
    CHECK (permission_level IN ('hiring_admin', 'recruiter', 'interviewer')),
  added_at TEXT NOT NULL,
  UNIQUE (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS hiring_shortlists (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  candidate_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  list_name TEXT NOT NULL DEFAULT 'General',
  added_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (organization_id, candidate_user_id, list_name)
);

CREATE TABLE IF NOT EXISTS hiring_pipeline_notes (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  application_id TEXT NOT NULL,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note_body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recruiter_blocks (
  id TEXT PRIMARY KEY,
  developer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  blocked_org_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recruiter_access_controls (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  discoverable_to_recruiters INTEGER NOT NULL DEFAULT 0 CHECK (discoverable_to_recruiters IN (0, 1)),
  allow_contact_requests INTEGER NOT NULL DEFAULT 1 CHECK (allow_contact_requests IN (0, 1)),
  allowed_sections_json TEXT NOT NULL DEFAULT '["portfolio","projects","contributions","achievements","services"]',
  preferred_opportunity_types_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

-- --- WORKSTREAM 5B: Distinct Project Contracts ---
CREATE TABLE IF NOT EXISTS project_contracts (
  id TEXT PRIMARY KEY,
  client_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  project_slug TEXT,
  title TEXT NOT NULL,
  scope_summary TEXT NOT NULL,
  deliverables_json TEXT NOT NULL DEFAULT '[]',
  required_skills_json TEXT NOT NULL DEFAULT '[]',
  budget_cents INTEGER NOT NULL CHECK (budget_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  duration_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('draft', 'open', 'awarded', 'in_progress', 'completed', 'cancelled')),
  awarded_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contract_milestones (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES project_contracts(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  deliverable_note TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'in_progress', 'submitted', 'approved')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contract_applications (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES project_contracts(id) ON DELETE CASCADE,
  applicant_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  proposal TEXT NOT NULL,
  proposed_budget_cents INTEGER NOT NULL CHECK (proposed_budget_cents >= 0),
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted', 'shortlisted', 'accepted', 'rejected', 'withdrawn')),
  created_at TEXT NOT NULL,
  UNIQUE (contract_id, applicant_user_id)
);

-- --- WORKSTREAM 4: Freelance Services Marketplace ---
CREATE TABLE IF NOT EXISTS freelance_seller_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  headline TEXT NOT NULL DEFAULT '',
  specializations_json TEXT NOT NULL DEFAULT '[]',
  availability_status TEXT NOT NULL DEFAULT 'available'
    CHECK (availability_status IN ('available', 'limited', 'unavailable')),
  typical_response_hours INTEGER NOT NULL DEFAULT 24 CHECK (typical_response_hours >= 1),
  delivery_preferences TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS service_listings (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  seller_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  deliverables_json TEXT NOT NULL DEFAULT '[]',
  technologies_json TEXT NOT NULL DEFAULT '[]',
  tags_json TEXT NOT NULL DEFAULT '[]',
  portfolio_project_slugs_json TEXT NOT NULL DEFAULT '[]',
  buyer_requirements TEXT NOT NULL DEFAULT '',
  starting_price_cents INTEGER NOT NULL CHECK (starting_price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  delivery_days INTEGER NOT NULL CHECK (delivery_days >= 1 AND delivery_days <= 365),
  revisions_included INTEGER NOT NULL DEFAULT 1 CHECK (revisions_included >= 0 AND revisions_included <= 20),
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'paused', 'archived')),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS service_packages (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES service_listings(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('basic', 'standard', 'premium')),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  deliverables_json TEXT NOT NULL DEFAULT '[]',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  delivery_days INTEGER NOT NULL CHECK (delivery_days >= 1 AND delivery_days <= 365),
  revisions_included INTEGER NOT NULL DEFAULT 1 CHECK (revisions_included >= 0),
  UNIQUE (service_id, tier)
);

CREATE TABLE IF NOT EXISTS service_faqs (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES service_listings(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS service_saved (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES service_listings(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, service_id)
);

CREATE TABLE IF NOT EXISTS service_custom_offers (
  id TEXT PRIMARY KEY,
  service_id TEXT REFERENCES service_listings(id) ON DELETE SET NULL,
  seller_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  deliverables_json TEXT NOT NULL DEFAULT '[]',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  delivery_days INTEGER NOT NULL CHECK (delivery_days >= 1),
  revisions_included INTEGER NOT NULL DEFAULT 1 CHECK (revisions_included >= 0),
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'accepted', 'declined', 'expired')),
  created_at TEXT NOT NULL,
  CHECK (seller_user_id != buyer_user_id)
);

CREATE TABLE IF NOT EXISTS service_orders (
  id TEXT PRIMARY KEY,
  service_id TEXT REFERENCES service_listings(id) ON DELETE SET NULL,
  package_tier TEXT CHECK (package_tier IN ('basic', 'standard', 'premium', 'custom')),
  buyer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  scope_summary TEXT NOT NULL,
  buyer_requirements TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  delivery_days INTEGER NOT NULL CHECK (delivery_days >= 1),
  revisions_allowed INTEGER NOT NULL DEFAULT 1 CHECK (revisions_allowed >= 0),
  revisions_used INTEGER NOT NULL DEFAULT 0 CHECK (revisions_used >= 0),
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'offer_sent', 'confirmed', 'requirements_submitted', 'in_progress', 'delivered', 'revision_requested', 'completed', 'cancelled', 'disputed')),
  delivery_note TEXT NOT NULL DEFAULT '',
  delivery_evidence_url TEXT,
  due_date TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (buyer_user_id != seller_user_id)
);

CREATE TABLE IF NOT EXISTS service_order_messages (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  sender_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS service_deliveries (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  seller_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  evidence_url TEXT,
  round_number INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS service_reviews (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  service_id TEXT REFERENCES service_listings(id) ON DELETE SET NULL,
  reviewer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (order_id, reviewer_user_id),
  CHECK (reviewer_user_id != subject_user_id)
);

-- --- WORKSTREAM 6: Provider-Independent Payment Metadata (NO cards, NO custom escrow) ---
CREATE TABLE IF NOT EXISTS marketplace_payment_records (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  provider_name TEXT NOT NULL DEFAULT 'unconfigured',
  provider_reference TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  subtotal_cents INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  platform_fee_cents INTEGER NOT NULL CHECK (platform_fee_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  seller_net_cents INTEGER NOT NULL CHECK (seller_net_cents >= 0),
  payment_status TEXT NOT NULL DEFAULT 'not_collected'
    CHECK (payment_status IN ('not_collected', 'sandbox_pending', 'authorized', 'captured', 'refunded', 'failed')),
  payout_status TEXT NOT NULL DEFAULT 'not_applicable'
    CHECK (payout_status IN ('not_applicable', 'pending_onboarding', 'scheduled', 'paid', 'held')),
  is_test_transaction INTEGER NOT NULL DEFAULT 1 CHECK (is_test_transaction IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS marketplace_invoices (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL UNIQUE,
  currency TEXT NOT NULL DEFAULT 'USD',
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  issued_at TEXT NOT NULL
);

-- --- WORKSTREAM 7 & 8: Safety, Eligibility & Disputes ---
CREATE TABLE IF NOT EXISTS user_eligibility_declarations (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  is_adult_18_plus INTEGER NOT NULL DEFAULT 0 CHECK (is_adult_18_plus IN (0, 1)),
  jurisdiction_country TEXT NOT NULL DEFAULT '',
  accepted_marketplace_terms INTEGER NOT NULL DEFAULT 0 CHECK (accepted_marketplace_terms IN (0, 1)),
  declared_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS marketplace_disputes (
  id TEXT PRIMARY KEY,
  order_id TEXT REFERENCES service_orders(id) ON DELETE SET NULL,
  service_id TEXT REFERENCES service_listings(id) ON DELETE SET NULL,
  reporter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL
    CHECK (target_type IN ('order', 'service', 'buyer', 'seller', 'opportunity', 'achievement', 'impersonation')),
  reason TEXT NOT NULL,
  evidence_url TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  resolution_note TEXT NOT NULL DEFAULT '',
  resolved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS attribution_disputes (
  id TEXT PRIMARY KEY,
  requester_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('contribution', 'case_study', 'external_achievement', 'project_role')),
  subject_id TEXT NOT NULL,
  explanation TEXT NOT NULL,
  evidence_url TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  created_at TEXT NOT NULL
);

-- Integrity triggers
CREATE TRIGGER IF NOT EXISTS trg_service_reviews_require_completed_order
BEFORE INSERT ON service_reviews
WHEN (SELECT status FROM service_orders WHERE id = NEW.order_id) != 'completed'
BEGIN
  SELECT RAISE(ABORT, 'Reviews require a completed service order.');
END;

CREATE TRIGGER IF NOT EXISTS trg_service_reviews_participants_only
BEFORE INSERT ON service_reviews
WHEN NOT EXISTS (
  SELECT 1 FROM service_orders o
  WHERE o.id = NEW.order_id
    AND (o.buyer_user_id = NEW.reviewer_user_id OR o.seller_user_id = NEW.reviewer_user_id)
)
BEGIN
  SELECT RAISE(ABORT, 'Only order participants may submit a review.');
END;

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_case_studies_user ON portfolio_case_studies(user_id, is_public);
CREATE INDEX IF NOT EXISTS idx_ext_ach_user ON external_achievements(user_id, is_public);
CREATE INDEX IF NOT EXISTS idx_ext_ach_provider ON external_achievements(provider_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_service_listings_cat_status ON service_listings(category, status);
CREATE INDEX IF NOT EXISTS idx_service_listings_seller ON service_listings(seller_user_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_buyer ON service_orders(buyer_user_id, status);
CREATE INDEX IF NOT EXISTS idx_service_orders_seller ON service_orders(seller_user_id, status);
CREATE INDEX IF NOT EXISTS idx_project_contracts_status ON project_contracts(status);
CREATE INDEX IF NOT EXISTS idx_hiring_notes_org_app ON hiring_pipeline_notes(organization_id, application_id);
CREATE INDEX IF NOT EXISTS idx_disputes_status ON marketplace_disputes(status);
