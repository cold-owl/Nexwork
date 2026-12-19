-- database/seed.sql
-- Complete idempotent demonstration seed for Cloudflare D1.
-- Every record and dependent row is explicitly marked is_demo = 1.
-- Demo users have password_hash = NULL and email_verified_at = NULL so they cannot log in
-- or be mistaken for real verified accounts.
-- All demo contributions keep verification_status = 'self_reported' in D1 so no demo row
-- can ever be confused with a real verified contribution.
--
-- Run after applying migrations 0001 and 0002:
--   npx wrangler d1 execute draftwork-db --local --file=database/seed.sql
--   npx wrangler d1 execute draftwork-db --remote --file=database/seed.sql

-- 1. Demo users (6)
INSERT OR IGNORE INTO users (
  id, username, email, password_hash, display_name, bio, location, avatar_url,
  github_username, github_url, availability, platform_role, email_verified_at,
  skills_json, interests_json, is_demo, created_at, updated_at
) VALUES
  (
    'u-elena', 'elena-vance', 'elena@example.invalid', NULL, 'Elena Vance',
    'Systems and graphics engineer focused on deterministic simulations and WebGPU rendering pipelines.',
    'Zurich', NULL, NULL, NULL, 'open', 'user', NULL,
    '["Rust","WebGPU","TypeScript","C++"]',
    '["Game Engines","Spatial Computing","Compilers"]',
    1, '2026-09-12T10:00:00Z', '2026-12-10T14:20:00Z'
  ),
  (
    'u-marcus', 'marcus-chen', 'marcus@example.invalid', NULL, 'Marcus Chen',
    'Distributed systems engineer building fault-tolerant tooling and reproducible cluster benchmarks.',
    'Toronto', NULL, NULL, NULL, 'open', 'user', NULL,
    '["Go","Rust","Distributed Systems","SQLite"]',
    '["Consensus Protocols","Observability","Storage Engines"]',
    1, '2026-09-18T11:30:00Z', '2026-12-14T09:15:00Z'
  ),
  (
    'u-nadia', 'nadia-okafor', 'nadia@example.invalid', NULL, 'Nadia Okafor',
    'Embedded firmware engineer and PCB designer building low-power field telemetry hardware.',
    'Lagos', NULL, NULL, NULL, 'selective', 'user', NULL,
    '["C","Embedded Rust","KiCad","Signal Processing"]',
    '["Open Hardware","Robotics","Environmental Monitoring"]',
    1, '2026-10-02T08:00:00Z', '2026-12-12T16:40:00Z'
  ),
  (
    'u-tomas', 'tomas-lind', 'tomas@example.invalid', NULL, 'Tomas Lind',
    'Computational scientist visualizing fluid dynamics and geophysical elevation datasets on the web.',
    'Stockholm', NULL, NULL, NULL, 'open', 'user', NULL,
    '["Python","GLSL","Three.js","NumPy"]',
    '["Scientific Visualization","Geophysics","Cartography"]',
    1, '2026-10-14T15:00:00Z', '2026-12-16T11:05:00Z'
  ),
  (
    'u-priya', 'priya-raman', 'priya@example.invalid', NULL, 'Priya Raman',
    'ML evaluation engineer researching grounded citation retrieval and reproducible benchmark suites.',
    'Bengaluru', NULL, NULL, NULL, 'open', 'user', NULL,
    '["Python","PyTorch","TypeScript","Evaluation"]',
    '["Information Retrieval","Research Tools","Accessibility"]',
    1, '2026-10-25T13:00:00Z', '2026-12-15T12:00:00Z'
  ),
  (
    'u-jonas', 'jonas-beck', 'jonas@example.invalid', NULL, 'Jonas Beck',
    'Tooling engineer focused on fast terminal interfaces, schema migration workflows, and documentation DX.',
    'Berlin', NULL, NULL, NULL, 'selective', 'user', NULL,
    '["TypeScript","Node.js","CLI Design","Testing"]',
    '["Developer Tools","Databases","Static Analysis"]',
    1, '2026-11-01T09:00:00Z', '2026-12-18T06:30:00Z'
  );

-- 2. Demo projects (6) — aligned IDs and banner paths with preview seedData.ts
INSERT OR IGNORE INTO projects (
  id, slug, owner_id, name, short_description, full_description, category, project_type,
  maturity_level, difficulty, visibility, license, accepting_contributors, beginners_welcome,
  collaborators_sought, repository_url, getting_started, goals_json, contribution_guidelines,
  code_of_conduct, banner_url, is_draft, is_demo, last_activity_at, created_at, updated_at
) VALUES
  (
    'p-kestrel-engine', 'kestrel-spatial-engine', 'u-elena', 'Kestrel Spatial Engine',
    'Modular, data-oriented 3D terrain and physics engine written in Rust with WebGPU bindings.',
    'Kestrel explores deterministic fixed-timestep simulation and zero-allocation scene graphs for engineering simulations and independent tooling. Our goal is a compact runtime with readable internals that contributors can learn from without wading through legacy abstractions.',
    'Game development', 'existing_repo', 'established', 'intermediate', 'public', 'Apache-2.0',
    1, 1, 4, NULL,
    'Review the architecture overview in Discussions, inspect the deterministic replay RFC, and pick up an open task labeled beginner or shader.',
    '["Stabilize WebGPU shader hot-reload pipeline across desktop browsers","Publish deterministic binary replay format specification v1","Expand terrain LOD streaming benchmarks and contributor docs"]',
    'Every change affecting simulation timing must include a deterministic regression test. Open a discussion before adding new crate dependencies.',
    'Critique code and architectural trade-offs directly while treating every contributor with respect and patience.',
    '/src/assets/images/project_game_engine_1797659979318.jpg',
    0, 1, '2026-12-18T17:40:00Z', '2026-09-20T12:00:00Z', '2026-12-18T17:40:00Z'
  ),
  (
    'p-quorum-lab', 'quorum-consensus-lab', 'u-marcus', 'Quorum Consensus Lab',
    'Interactive fault-injection workbench for experimenting with Raft, Paxos, and CRDT state replication.',
    'Quorum turns distributed consensus failure modes into repeatable experiments. Contributors build deterministic network partition schedules, trace viewers, and clear explanations so students and systems engineers can inspect every election timeout and log compaction step.',
    'Systems programming', 'existing_repo', 'active', 'advanced', 'public', 'MIT',
    1, 0, 3, NULL,
    'Read the simulator determinism invariants before editing packet scheduling. Post benchmark ideas in Technical Decisions.',
    '["Model asymmetric packet loss and clock skew schedules","Add step-through CRDT causal tree inspector","Export reproducible trace bundles for classroom demos"]',
    'Use deterministic PRNG seeds in all fault scenarios so failing schedules can always be replayed locally.',
    'Share reproducible evidence and keep review feedback constructive and concrete.',
    '/src/assets/images/project_distributed_lab_1797659980948.jpg',
    0, 1, '2026-12-17T21:15:00Z', '2026-10-08T10:00:00Z', '2026-12-17T21:15:00Z'
  ),
  (
    'p-open-field', 'open-field-telemetry', 'u-nadia', 'Open Field Telemetry',
    'CNC-enclosure sensor node and low-power firmware stack for solar air-quality and vibration logging.',
    'An open-hardware monitoring node designed to survive dust, heat, and intermittent connectivity without proprietary cloud lock-in. Includes KiCad schematics, machined aluminum enclosure CAD, and embedded Rust firmware with ring-buffer SD logging.',
    'Hardware', 'existing_repo', 'active', 'intermediate', 'public', 'CERN-OHL-P-2.0',
    1, 1, 3, NULL,
    'Check hardware revision 0.4 notes and pick a calibration script, enclosure tolerance review, or documentation task.',
    '["Lower deep-sleep current draw below 18 uA across sensor bus","Validate thermal drift correction against reference station logs","Publish step-by-step field assembly guide with bill of materials"]',
    'Hardware revisions require clear part substitutions for regionally available components.',
    'Credit prior schematics and document safety checks for lithium battery packs.',
    '/src/assets/images/project_robotics_telemetry_1797659979683.jpg',
    0, 1, '2026-12-16T14:25:00Z', '2026-10-21T09:00:00Z', '2026-12-16T14:25:00Z'
  ),
  (
    'p-contour-atlas', 'contour-fluid-atlas', 'u-tomas', 'Contour Fluid Atlas',
    'Browser-native layered elevation and streamline renderer for public geophysical and ocean datasets.',
    'Currently in the Idea stage with early shader prototypes and sample bathymetry notes. Looking for collaborators with numerical methods, geospatial data engineering, or accessible scientific visualization experience to form the founding team.',
    'Research', 'new_idea', 'idea', 'intermediate', 'public', 'MIT',
    1, 1, 5, NULL,
    'No repository required to join the initial design discussions. Introduce your background and which dataset or rendering layer interests you.',
    '["Specify progressive elevation tile format for low-bandwidth devices","Prototype Runge-Kutta streamline integration in WebGL2","Design colorblind-safe contour palettes for both light and dark modes"]',
    'Cite public dataset licenses and preserve attribution metadata.',
    'Welcome newcomers from scientific and engineering backgrounds alike.',
    '/src/assets/images/project_scientific_viz_1797659980894.jpg',
    0, 1, '2026-12-18T11:10:00Z', '2026-12-01T10:00:00Z', '2026-12-18T11:10:00Z'
  ),
  (
    'p-citebench', 'citebench-research-notebook', 'u-priya', 'CiteBench Research Notebook',
    'Local-first literature synthesis workbench that tracks exact page-level citations for ML research teams.',
    'Built to reduce unsupported claims in literature reviews. CiteBench links research notes directly to parsed PDF spans and offers reproducible evaluation harnesses for testing retrieval pipelines without vendor lock-in.',
    'AI and machine learning', 'research', 'idea', 'beginner', 'public', 'MIT',
    1, 1, 4, NULL,
    'Start with the evaluation schema discussion and suggest sample papers or citation edge cases.',
    '["Define open JSON schema for passage-level citation anchors","Build accessible side-by-side PDF excerpt comparator","Compare dense vs lexical baseline recall on public corpora"]',
    'Report dataset splits, seeds, and exact prompt templates for any benchmark run.',
    'Keep research discussions open, reproducible, and free from hype.',
    NULL,
    0, 1, '2026-12-15T19:05:00Z', '2026-11-22T15:00:00Z', '2026-12-15T19:05:00Z'
  ),
  (
    'p-patchwork-cli', 'patchwork-schema-toolkit', 'u-jonas', 'Patchwork Schema Toolkit',
    'Zero-config SQL migration linter and diff inspector tailored for SQLite and Cloudflare D1 workflows.',
    'Catches destructive column drops, missing foreign-key indexes, and unindexed LIKE scans before migrations reach staging. Runs locally in CI and formats actionable plain-language reports.',
    'Developer tools', 'experimental', 'active', 'beginner', 'public', 'Apache-2.0',
    1, 1, 2, NULL,
    'Run the fixture suite and propose a new SQLite safety rule via the Discussions tab.',
    '["Add D1-specific pragma and table-rebuild safety checks","Support machine-readable SARIF output for CI pipelines","Expand migration fixture coverage to 40 real-world cases"]',
    'Every new lint rule must include both passing and failing SQL fixture files.',
    'Direct, helpful code reviews welcoming first-time open-source contributors.',
    NULL,
    0, 1, '2026-12-18T07:50:00Z', '2026-11-10T08:00:00Z', '2026-12-18T07:50:00Z'
  );

-- 3. Normalized project skills (technologies & required roles)
INSERT OR IGNORE INTO project_skills (id, project_id, skill_name, kind, is_demo) VALUES
  ('ps-k1', 'p-kestrel-engine', 'Rust', 'technology', 1),
  ('ps-k2', 'p-kestrel-engine', 'WebGPU', 'technology', 1),
  ('ps-k3', 'p-kestrel-engine', 'TypeScript', 'technology', 1),
  ('ps-k4', 'p-kestrel-engine', 'WGSL', 'technology', 1),
  ('ps-k5', 'p-kestrel-engine', 'Graphics Engineer', 'role', 1),
  ('ps-k6', 'p-kestrel-engine', 'Technical Writer', 'role', 1),
  ('ps-k7', 'p-kestrel-engine', 'QA Contributor', 'role', 1),

  ('ps-q1', 'p-quorum-lab', 'Go', 'technology', 1),
  ('ps-q2', 'p-quorum-lab', 'Rust', 'technology', 1),
  ('ps-q3', 'p-quorum-lab', 'TypeScript', 'technology', 1),
  ('ps-q4', 'p-quorum-lab', 'SQLite', 'technology', 1),
  ('ps-q5', 'p-quorum-lab', 'Systems Engineer', 'role', 1),
  ('ps-q6', 'p-quorum-lab', 'UI Engineer', 'role', 1),

  ('ps-o1', 'p-open-field', 'Embedded Rust', 'technology', 1),
  ('ps-o2', 'p-open-field', 'C', 'technology', 1),
  ('ps-o3', 'p-open-field', 'KiCad', 'technology', 1),
  ('ps-o4', 'p-open-field', 'Python', 'technology', 1),
  ('ps-o5', 'p-open-field', 'Firmware Engineer', 'role', 1),
  ('ps-o6', 'p-open-field', 'Mechanical Designer', 'role', 1),
  ('ps-o7', 'p-open-field', 'Documentation Lead', 'role', 1),

  ('ps-c1', 'p-contour-atlas', 'Three.js', 'technology', 1),
  ('ps-c2', 'p-contour-atlas', 'GLSL', 'technology', 1),
  ('ps-c3', 'p-contour-atlas', 'TypeScript', 'technology', 1),
  ('ps-c4', 'p-contour-atlas', 'Python', 'technology', 1),
  ('ps-c5', 'p-contour-atlas', 'Data Engineer', 'role', 1),
  ('ps-c6', 'p-contour-atlas', 'Visualization Designer', 'role', 1),
  ('ps-c7', 'p-contour-atlas', 'Frontend Engineer', 'role', 1),

  ('ps-b1', 'p-citebench', 'Python', 'technology', 1),
  ('ps-b2', 'p-citebench', 'PyTorch', 'technology', 1),
  ('ps-b3', 'p-citebench', 'TypeScript', 'technology', 1),
  ('ps-b4', 'p-citebench', 'SQLite', 'technology', 1),
  ('ps-b5', 'p-citebench', 'ML Researcher', 'role', 1),
  ('ps-b6', 'p-citebench', 'Frontend Engineer', 'role', 1),
  ('ps-b7', 'p-citebench', 'Accessibility Reviewer', 'role', 1),

  ('ps-p1', 'p-patchwork-cli', 'TypeScript', 'technology', 1),
  ('ps-p2', 'p-patchwork-cli', 'Node.js', 'technology', 1),
  ('ps-p3', 'p-patchwork-cli', 'SQLite', 'technology', 1),
  ('ps-p4', 'p-patchwork-cli', 'Cloudflare D1', 'technology', 1),
  ('ps-p5', 'p-patchwork-cli', 'CLI Engineer', 'role', 1),
  ('ps-p6', 'p-patchwork-cli', 'SQLite Specialist', 'role', 1);

-- 4. Project members (11)
INSERT OR IGNORE INTO project_members (id, project_id, user_id, role, membership_status, is_demo, joined_at) VALUES
  ('m-1', 'p-kestrel-engine', 'u-elena', 'owner', 'active', 1, '2026-09-20T12:00:00Z'),
  ('m-2', 'p-kestrel-engine', 'u-tomas', 'maintainer', 'active', 1, '2026-10-01T10:00:00Z'),
  ('m-3', 'p-kestrel-engine', 'u-marcus', 'reviewer', 'active', 1, '2026-10-18T14:00:00Z'),
  ('m-4', 'p-quorum-lab', 'u-marcus', 'owner', 'active', 1, '2026-10-08T10:00:00Z'),
  ('m-5', 'p-quorum-lab', 'u-jonas', 'contributor', 'active', 1, '2026-10-29T16:00:00Z'),
  ('m-6', 'p-open-field', 'u-nadia', 'owner', 'active', 1, '2026-10-21T09:00:00Z'),
  ('m-7', 'p-open-field', 'u-elena', 'contributor', 'active', 1, '2026-11-05T11:00:00Z'),
  ('m-8', 'p-contour-atlas', 'u-tomas', 'owner', 'active', 1, '2026-12-01T10:00:00Z'),
  ('m-9', 'p-citebench', 'u-priya', 'owner', 'active', 1, '2026-11-22T15:00:00Z'),
  ('m-10', 'p-patchwork-cli', 'u-jonas', 'owner', 'active', 1, '2026-11-10T08:00:00Z'),
  ('m-11', 'p-patchwork-cli', 'u-marcus', 'reviewer', 'active', 1, '2026-11-28T13:00:00Z');

-- 5. Project tasks (9)
INSERT OR IGNORE INTO project_tasks (
  id, project_id, creator_id, assigned_user_id, title, description,
  difficulty, status, priority, labels_json, is_demo, created_at, updated_at
) VALUES
  ('t-1', 'p-kestrel-engine', 'u-elena', 'u-tomas', 'Profile terrain chunk remesh latency under software WebGL', 'Record frame times across 4x4 and 8x8 tile grids and propose budget caps for low-end laptops.', 'intermediate', 'in_progress', 'high', '["rendering","performance"]', 1, '2026-12-08T10:00:00Z', '2026-12-16T09:00:00Z'),
  ('t-2', 'p-kestrel-engine', 'u-elena', NULL, 'Document deterministic fixed-timestep accumulator loop', 'Write a concise onboarding guide explaining interpolation alpha and replay checkpoints.', 'beginner', 'open', 'medium', '["docs","good-first-task"]', 1, '2026-12-11T12:00:00Z', '2026-12-11T12:00:00Z'),
  ('t-3', 'p-kestrel-engine', 'u-tomas', 'u-marcus', 'Review binary replay checksum verification edge cases', 'Ensure truncated replay files return structured error diagnostics rather than panicking.', 'intermediate', 'in_review', 'high', '["reliability","testing"]', 1, '2026-12-13T14:00:00Z', '2026-12-17T18:00:00Z'),
  ('t-4', 'p-quorum-lab', 'u-marcus', 'u-jonas', 'Export fault-injection timeline as JSON trace bundle', 'Allow instructors to save and share exact packet drop sequences with students.', 'intermediate', 'in_progress', 'medium', '["tooling","traces"]', 1, '2026-12-10T09:00:00Z', '2026-12-15T16:00:00Z'),
  ('t-5', 'p-quorum-lab', 'u-marcus', NULL, 'Add asymmetric partition preset for 5-node Raft cluster', 'Simulate one follower isolated from leader while still exchanging votes with two peers.', 'advanced', 'open', 'high', '["raft","simulation"]', 1, '2026-12-14T11:30:00Z', '2026-12-14T11:30:00Z'),
  ('t-6', 'p-open-field', 'u-nadia', NULL, 'Draft enclosure gasket tolerance notes for rev 0.4', 'Compare EPDM vs silicone compression ratios for outdoor dust ingress testing.', 'beginner', 'open', 'medium', '["mechanical","docs"]', 1, '2026-12-09T15:00:00Z', '2026-12-09T15:00:00Z'),
  ('t-7', 'p-contour-atlas', 'u-tomas', NULL, 'Evaluate compact binary format for bathymetry slices', 'Benchmark quantized int16 elevation tiles against PNG heightmaps in browser memory.', 'intermediate', 'open', 'high', '["research","data-format"]', 1, '2026-12-15T10:00:00Z', '2026-12-15T10:00:00Z'),
  ('t-8', 'p-patchwork-cli', 'u-jonas', NULL, 'Add lint rule detecting missing foreign-key indexes', 'Flag CREATE TABLE statements declaring FOREIGN KEY columns without a supporting index.', 'beginner', 'open', 'medium', '["sqlite","good-first-task"]', 1, '2026-12-16T08:00:00Z', '2026-12-16T08:00:00Z'),
  ('t-9', 'p-citebench', 'u-priya', NULL, 'Propose accessible keyboard shortcuts for excerpt review', 'Support j/k stepping through citation anchors with clear focus indicator states.', 'beginner', 'open', 'low', '["accessibility","ui"]', 1, '2026-12-12T17:00:00Z', '2026-12-12T17:00:00Z');

-- 6. Project milestones (6)
INSERT OR IGNORE INTO project_milestones (id, project_id, title, description, due_date, status, is_demo) VALUES
  ('ms-1', 'p-kestrel-engine', 'Deterministic replay v1', 'Binary snapshot format with checksum validation and playback CLI.', '2026-11-30', 'completed', 1),
  ('ms-2', 'p-kestrel-engine', 'WebGPU shader pipeline', 'Stable terrain and lighting shader hot-reload across desktop engines.', '2027-02-15', 'in_progress', 1),
  ('ms-3', 'p-quorum-lab', 'Reproducible trace format', 'Portable JSON format capturing node events, ticks, and partition changes.', '2027-01-20', 'in_progress', 1),
  ('ms-4', 'p-open-field', 'Hardware revision 0.4 field trial', 'Six-week rooftop enclosure test under solar charge cycling.', '2027-03-01', 'planned', 1),
  ('ms-5', 'p-contour-atlas', 'Founding team & technical RFC', 'Assemble 3–4 core collaborators and finalize tile streaming approach.', '2027-01-31', 'in_progress', 1),
  ('ms-6', 'p-patchwork-cli', 'D1 rule pack v0.2', 'Complete SQLite foreign-key and unsafe table-rebuild lint rules.', '2027-01-28', 'in_progress', 1);

-- 7. Project discussions (3) and comments (3)
INSERT OR IGNORE INTO project_discussions (id, project_id, user_id, title, content, kind, is_demo, created_at, updated_at) VALUES
  ('d-1', 'p-kestrel-engine', 'u-elena', 'Should terrain chunk meshes use 16-bit or 32-bit indices?', 'At 65x65 vertices per chunk, uint16 fits comfortably and cuts index buffer bandwidth in half. Before locking the format for replay v1, are there any edge cases where contributors expect denser chunks?', 'decision', 1, '2026-12-14T10:00:00Z', '2026-12-16T12:30:00Z'),
  ('d-2', 'p-contour-atlas', 'u-tomas', 'Founding collaborator call: data engineering and cartography', 'I have early GLSL streamline prototypes running locally, no public repository yet. Looking for people interested in defining clean bathymetry data loaders and accessible contour ramps together.', 'announcement', 1, '2026-12-03T14:00:00Z', '2026-12-10T09:20:00Z'),
  ('d-3', 'p-quorum-lab', 'u-marcus', 'Deterministic virtual clock API feedback', 'We want student-authored protocol adapters to be testable without sleep timers. Does exposing a single step(deltaMs) callback cover both Raft and gossip protocols cleanly?', 'question', 1, '2026-12-15T16:10:00Z', '2026-12-17T08:45:00Z');

INSERT OR IGNORE INTO discussion_comments (id, discussion_id, user_id, content, is_demo, created_at) VALUES
  ('c-1', 'd-1', 'u-tomas', 'uint16 keeps tile streaming light on integrated GPUs. We can allow chunk subdivision if any future dataset needs higher density.', 1, '2026-12-15T09:00:00Z'),
  ('c-2', 'd-1', 'u-marcus', 'Agreed — keeping the wire format simple and adding a magic version byte gives us room to extend later without premature complexity.', 1, '2026-12-16T12:30:00Z'),
  ('c-3', 'd-3', 'u-jonas', 'Yes, returning pending outbound messages from step() also lets the trace exporter record exact causal order automatically.', 1, '2026-12-17T08:45:00Z');

-- 8. Demo contributions (4) — strictly marked is_demo = 1 and self_reported so they cannot be mistaken for real verified work
INSERT OR IGNORE INTO contributions (
  id, project_id, user_id, contribution_type, description, evidence_url,
  verification_status, reviewed_by_user_id, is_demo, created_at
) VALUES
  ('con-1', 'p-kestrel-engine', 'u-tomas', 'testing', 'Sample record: cross-browser software-WebGL terrain frame timing benchmark harness and summary notes.', NULL, 'self_reported', NULL, 1, '2026-12-12T15:00:00Z'),
  ('con-2', 'p-kestrel-engine', 'u-marcus', 'code_review', 'Sample record: deterministic replay framing parser review flagging integer overflow on malformed header lengths.', NULL, 'self_reported', NULL, 1, '2026-12-16T17:20:00Z'),
  ('con-3', 'p-open-field', 'u-elena', 'documentation', 'Sample record: reorganized firmware flashing guide with reproducible checksum verification instructions.', NULL, 'self_reported', NULL, 1, '2026-12-14T11:10:00Z'),
  ('con-4', 'p-quorum-lab', 'u-jonas', 'task_completion', 'Sample record: structured JSON trace schema validation for Raft election replay bundles.', NULL, 'self_reported', NULL, 1, '2026-12-15T20:00:00Z');

-- 9. Community posts (3), reactions (6), comments (1)
INSERT OR IGNORE INTO community_posts (
  id, user_id, project_id, category, title, content, reactions_count, is_demo, created_at, updated_at
) VALUES
  ('cp-1', 'u-elena', 'p-kestrel-engine', 'technical', 'Why we moved from arbitrary scores to evidence-backed contribution logs', 'Single-number developer scores reward volume over engineering judgment. On Kestrel we have had far better onboarding since labeling reviews, benchmarks, documentation, and code changes distinctly — and requiring maintainer confirmation before marking work verified.', 3, 1, '2026-12-17T12:00:00Z', '2026-12-17T12:00:00Z'),
  ('cp-2', 'u-tomas', 'p-contour-atlas', 'ideas', 'Starting a browser-based fluid and elevation atlas — looking for two co-builders', 'I want to build an open teaching atlas for ocean currents and bathymetry that degrades gracefully on modest laptops. No repo yet — just a design note and early shader experiments. Happy to pair with someone interested in data tiling or accessible palette design.', 2, 1, '2026-12-16T09:40:00Z', '2026-12-16T09:40:00Z'),
  ('cp-3', 'u-jonas', 'p-patchwork-cli', 'show_and_tell', 'First draft of our SQLite / D1 migration safety checklist', 'Sharing the rule set we are encoding in Patchwork: check foreign-key index coverage, prevent unguarded table rebuilds, and flag missing uniqueness constraints on join tables. Feedback on edge cases welcome.', 1, 1, '2026-12-15T16:15:00Z', '2026-12-15T16:15:00Z');

INSERT OR IGNORE INTO community_post_reactions (id, post_id, user_id, is_demo, created_at) VALUES
  ('cpr-1', 'cp-1', 'u-marcus', 1, '2026-12-17T13:00:00Z'),
  ('cpr-2', 'cp-1', 'u-tomas', 1, '2026-12-17T13:20:00Z'),
  ('cpr-3', 'cp-1', 'u-priya', 1, '2026-12-17T14:00:00Z'),
  ('cpr-4', 'cp-2', 'u-elena', 1, '2026-12-16T10:15:00Z'),
  ('cpr-5', 'cp-2', 'u-nadia', 1, '2026-12-16T11:30:00Z'),
  ('cpr-6', 'cp-3', 'u-marcus', 1, '2026-12-15T17:00:00Z');

INSERT OR IGNORE INTO community_post_comments (id, post_id, user_id, content, is_demo, created_at) VALUES
  ('cpc-1', 'cp-1', 'u-priya', 'Separating self-reported notes from maintainer-approved work makes it much easier for reviewers and newcomers alike to see what actually shipped.', 1, '2026-12-17T14:20:00Z');

-- 10. Project activity feed (5)
INSERT OR IGNORE INTO project_activity (id, project_id, actor_id, action, summary, is_demo, created_at) VALUES
  ('act-1', 'p-kestrel-engine', 'u-marcus', 'reviewed', 'Reviewed replay checksum verification edge cases', 1, '2026-12-17T18:00:00Z'),
  ('act-2', 'p-kestrel-engine', 'u-elena', 'submitted', 'Logged sample testing benchmark contribution by Tomas Lind', 1, '2026-12-16T17:20:00Z'),
  ('act-3', 'p-quorum-lab', 'u-jonas', 'commented', 'Replied to deterministic virtual clock API discussion', 1, '2026-12-17T08:45:00Z'),
  ('act-4', 'p-open-field', 'u-elena', 'submitted', 'Logged self-reported documentation contribution', 1, '2026-12-14T11:10:00Z'),
  ('act-5', 'p-contour-atlas', 'u-tomas', 'created', 'Published idea project looking for founding collaborators', 1, '2026-12-01T10:00:00Z');
