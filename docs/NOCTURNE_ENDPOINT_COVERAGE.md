# NOCTURNE — Endpoint, District, Building & Room Coverage

Generated from `src/lib/nocturneEndpointRegistry.ts` and `src/lib/nocturneBuildingSpecs.ts`.

## Summary

- **Districts**: 9
- **Enclosed Megabuildings**: 9
- **Total Floors**: 26 (0 orphan/empty floors)
- **Unique Dedicated Endpoint Rooms**: 79
- **Route Aliases**: 5
- **Legacy Sculpture Mounts**: 0 (live 3D world & Lite SVG atlas)

## Phase 2–4 Upgrades

- **Phase 2 (Unified Experience & UX)**: Added live `/roadmap` Observatory page (`/analytics` alias), persistent `Recent rooms` in Places Directory and Command Palette (`⌘K`), contextual bottom Room Dock with `[`/`]` sibling room stepping and `Enter` to open desk, layered `Esc`, unified in-building sibling tabs in Split/Focus views, and non-home route coverage in `getDistrictForRoute`.
- **Phase 3 (Visual Fidelity & Architectural Realism)**: Added exterior facade mullions, brise-soleil louvers, parapet coping caps, ribbed timber portico soffit baffles, rooftop HVAC mechanical penthouses with rotating fans, balanced emissive calibration, matte pedestrian figurine heads, and upgraded room interiors (contrasting slate floor zone rugs with accent borders, symmetrical acoustic timber ceiling baffles framing central linear light bars, wood-slat wall bays, tailored canvas wall displays, dual monitors, ergonomic task chairs, and indoor ficus plants).
- **Phase 4 (Living City & Environmental Audio)**: Replaced circular crowd walkers with a seeded, district-differentiated pedestrian simulation (`src/lib/nocturneLivingCity.ts`) visiting plazas, doorway portals, indoor atrium loops, benches, PRT pod stops, and Maglev platforms with soft player/peer avoidance and Simulation LOD (`full` / `reduced` / `dormant`). Added smooth PRT braking, live Maglev departure boards synced to real train ETAs, rotating HVAC fans, and an opt-in procedural Web Audio API soundscape (`src/lib/nocturneAudio.ts`) with edge-triggered door, elevator, and station cues.

## District & Building Directory

### Central Nexus Civic Hall (`central-nexus`)

- **Floors**: 3 (Ground · L1, Level 2, Level 3)
- **Dedicated Rooms**: 11

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `cn-arrival-atrium` | Grand Arrival Atrium | L1 | `/` | Orientation Desk |
| `cn-signin-booth` | Access Sign-In Chamber | L1 | `/login` | Sign-In Terminal |
| `cn-onboarding-desk` | Resident Registration Desk | L1 | `/register` | Registration Desk |
| `cn-verification-alcove` | Email Verification Alcove | L1 | `/verify-email` | Verification Console |
| `cn-recovery-bay` | Credential Recovery Bay | L1 | `/forgot-password` | Recovery Terminal |
| `cn-reset-vault` | Password Reset Vault | L1 | `/reset-password` | Reset Terminal |
| `cn-notifications-desk` | Notifications & Dispatch Desk | L1 | `/notifications` | Notification Console |
| `cn-settings-suite` | System Preferences Suite | L2 | `/settings` | Preferences Console |
| `cn-ecosystem-switchboard` | Ecosystem Switchboard | L2 | `/ecosystem` | Capability Switchboard |
| `cn-concierge-desk` | Civic Concierge Office | L2 | `/contact` | Concierge Counter |
| `cn-admin-ops` | Operations Control Deck | L3 | `/admin` | Operations Desk |

### Project District Pavilion (`project-district`)

- **Floors**: 3 (Ground · L1, Level 2, Level 3)
- **Dedicated Rooms**: 11

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `pd-discovery-gallery` | Project Discovery Gallery | L1 | `/discover` | Discovery Kiosk |
| `pd-creation-studio` | Project Creation Studio | L1 | `/projects/create` | Studio Drafting Table |
| `pd-extensions-atelier` | Extensions Atelier | L1 | `/extensions` | Atelier Workbench |
| `pd-project-command` | Project Command Room | L2 | `/projects/:slug` | Project Core Console |
| `pd-project-tasks` | Project Task Bay | L2 | `/projects/:slug?tab=tasks` | Task Board Wall |
| `pd-project-discussions` | Project Discussion Room | L2 | `/projects/:slug?tab=discussions` | Discussion Table |
| `pd-project-team` | Project Team Commons | L2 | `/projects/:slug?tab=team` | Team Roster Table |
| `pd-project-github` | Repository Sync Bay | L2 | `/projects/:slug?tab=github` | Sync Console |
| `pd-project-settings` | Project Control Office | L2 | `/projects/:slug?tab=settings` | Control Console |
| `pd-orgs-hall` | Organizations Directory Hall | L3 | `/organizations` | Organizations Directory |
| `pd-org-suite` | Organization Executive Suite | L3 | `/organizations/:slug` | Organization Table |

### Task Court Operations Hall (`task-court`)

- **Floors**: 3 (Ground · L1, Level 2, Level 3)
- **Dedicated Rooms**: 7

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `tc-workflow-court` | Personal Workflow Court | L1 | `/dashboard` | Focus Command Desk |
| `tc-backlog-territory` | Backlog Territory | L1 | `/dashboard?status=open` | Backlog Intake Desk |
| `tc-progress-territory` | In Progress Territory | L1 | `/dashboard?status=in_progress` | Active Build Console |
| `tc-review-territory` | In Review Territory | L2 | `/dashboard?status=in_review` | Review Inspection Table |
| `tc-completed-territory` | Completed Territory | L2 | `/dashboard?status=completed` | Completion Ledger Desk |
| `tc-cloud-bay` | Cloud Compute Control Bay | L3 | `/cloud` | Compute Rack Console |
| `tc-assistant-study` | Authorized Assistant Studio | L3 | `/assistant` | Authorization Desk |

### Archive Knowledge Library (`archive`)

- **Floors**: 3 (Ground · L1, Level 2, Level 3)
- **Dedicated Rooms**: 7

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `ar-repo-stacks` | Repository Stacks Hall | L1 | `/repositories` | Stacks Index Desk |
| `ar-catalog-desk` | Index Search Atrium | L1 | `/search` | Master Catalog Terminal |
| `ar-about-gallery` | Platform Chronicle Gallery | L2 | `/about` | Chronicle Reading Desk |
| `ar-guidelines-room` | Community Guidelines Chamber | L2 | `/guidelines` | Standards Lectern |
| `ar-privacy-vault` | Privacy Charter Vault | L3 | `/privacy` | Charter Reading Table |
| `ar-terms-chamber` | Terms & License Chamber | L3 | `/terms` | License Desk |
| `ar-project-docs` | Project Docs Reading Room | L1 | `/projects/:slug?tab=knowledge` | Documentation Desk |

### Observatory Horizon Complex (`observatory`)

- **Floors**: 2 (Ground · L1, Level 2)
- **Dedicated Rooms**: 3

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `ob-horizon-overview` | Horizon Progress Hall | L1 | `/roadmap` | Horizon Progress Console |
| `ob-roadmap-hall` | Roadmap & Milestones Hall | L1 | `/projects/:slug?tab=roadmap` | Milestone Timeline Table |
| `ob-project-activity` | Project Activity Observatory | L2 | `/projects/:slug?tab=activity` | Activity & Progress Wall |

### Commons Civic House (`commons`)

- **Floors**: 3 (Ground · L1, Level 2, Level 3)
- **Dedicated Rooms**: 14

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `cm-community-hall` | Community Discussion Hall | L1 | `/community` | Town Hall Desk |
| `cm-network-lobby` | Network Discovery Lounge | L1 | `/network` | Matching Lounge Desk |
| `cm-messages-booth` | Private Messaging Suites | L1 | `/network?tab=messages` | Message Suite Terminal |
| `cm-spaces-cloister` | Topic Spaces Cloister | L1 | `/network?tab=spaces` | Channel Console |
| `cm-events-pavilion` | Events & Meetup Pavilion | L1 | `/network?tab=events` | Events Podium |
| `cm-connections-parlor` | Connections Parlor | L1 | `/network?tab=connections` | Contacts Table |
| `cm-network-prefs` | Matching Preferences Study | L1 | `/network?tab=preferences` | Tag Editor Desk |
| `cm-guilds-hall` | Guilds Hall | L2 | `/guilds` | Guild Banner Desk |
| `cm-guild-room` | Guild Chapter Room | L2 | `/guilds/:slug` | Chapter Table |
| `cm-collab-studio` | Collaboration Match Studio | L2 | `/collaboration` | Pairing Table |
| `cm-opportunities-board` | Opportunities Boardroom | L2 | `/opportunities` | Roles Board |
| `cm-talent-gallery` | Talent Discovery Gallery | L2 | `/talent` | Talent Index Desk |
| `cm-profile-studio` | Developer Profile Studio | L3 | `/u/:username` | Profile Showcase Desk |
| `cm-portfolio-gallery` | Verified Portfolio Gallery | L3 | `/u/:username/portfolio` | Portfolio Wall |

### Frontier Competition Arena (`frontier`)

- **Floors**: 3 (Ground · L1, Level 2, Level 3)
- **Dedicated Rooms**: 7

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `fr-arena-hub` | Gaming Arena Floor | L1 | `/gaming` | Arena Mission Console |
| `fr-nysor-missions` | Nysor Missions Bay | L1 | `/gaming?track=nysor` | Nysor Mission Terminal |
| `fr-nysor-lobby` | Nysor Ranked Lobby | L1 | `/nysor` | Rank Terminal |
| `fr-challenges-floor` | Challenges Briefing Floor | L2 | `/challenges` | Briefing Console |
| `fr-challenge-bay` | Challenge Execution Bay | L2 | `/challenges/:slug` | Execution Terminal |
| `fr-leaderboards-hall` | Leaderboards Terrace | L2 | `/leaderboards` | Rankings Display Wall |
| `fr-trophy-gallery` | Achievements Trophy Gallery | L3 | `/achievements` | Milestone Pedestal |

### Exchange Reserve Hall (`exchange`)

- **Floors**: 3 (Ground · L1, Level 2, Level 3)
- **Dedicated Rooms**: 8

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `ex-wallet-overview` | Exchange Reserve Overview | L1 | `/wallet` | Reserve Directory Desk |
| `ex-dp-ledger` | Draft Points Ledger Vault | L1 | `/wallet?section=dp` | DP Ledger Terminal |
| `ex-pr-chamber` | Reputation Credential Chamber | L1 | `/wallet?section=reputation` | Credential Lectern |
| `ex-commerce-counter` | Commerce Advisory Desk | L1 | `/wallet?section=commerce` | Commerce Advisory Counter |
| `ex-gaming-ledger` | Gaming XP Ledger Room | L2 | `/wallet?section=gaming` | Gaming XP Console |
| `ex-nysor-ledger` | Nysor Rank Ledger Room | L2 | `/wallet?section=nysor` | Nysor Rank Console |
| `ex-activity-archive` | Unified Economy Activity Room | L2 | `/wallet?section=timeline` | Timeline Archive Desk |
| `ex-services-exchange` | Services & Orders Exchange | L3 | `/services` | Orders Desk |

### Academy University Complex (`the-academy`)

- **Floors**: 3 (Ground · L1, Level 2, Level 3)
- **Dedicated Rooms**: 11

| Room ID | Room Name | Floor | Route | Workstation |
| --- | --- | --- | --- | --- |
| `ac-entrance` | Grand Academy Entrance | L1 | `/academy` | Study Plan Kiosk |
| `ac-languages` | Language Atrium | L1 | `/academy/languages` | Curriculum Table |
| `ac-architecture` | Architecture Design Hall | L1 | `/academy/architecture` | Blueprint Drafting Table |
| `ac-labs` | Development Laboratories | L1 | `/academy/labs` | Lab Coding Bench |
| `ac-library` | Knowledge Library | L2 | `/academy/library` | Reading Study Desk |
| `ac-theatre` | Lecture Theatre | L2 | `/academy/theatre` | Lecture Podium |
| `ac-assignments` | Assignment Chambers | L2 | `/academy/assignments` | Assessment Desk |
| `ac-forum` | Academy Discussion Forum | L2 | `/academy/forum` | Seminar Table |
| `ac-mentor` | AI Mentor Sanctum | L3 | `/academy/mentor` | Mentor Dialogue Desk |
| `ac-achievements` | Mastery Gallery | L3 | `/academy/achievements` | Mastery Wall |
| `ac-mentorship-suite` | Mentorship Commons Suite | L3 | `/mentorship` | Mentorship Table |

## Route Aliases

| Alias Route | Canonical Room |
| --- | --- |
| `/analytics` | `ob-horizon-overview` |
| `/network?tab=discover` | `cm-network-lobby` |
| `/portfolio/:username` | `cm-portfolio-gallery` |
| `/credits` | `ex-wallet-overview` |
| `/orders` | `ex-services-exchange` |
