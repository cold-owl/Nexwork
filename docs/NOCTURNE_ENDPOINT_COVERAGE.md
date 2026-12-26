# NOCTURNE — Complete Endpoint Coverage Report

Generated directly from `src/lib/nocturneEndpointRegistry.ts` and `src/lib/nocturneBuildingSpecs.ts`.

## Architecture Hierarchy

```text
CITY -> DISTRICT (9) -> BUILDING / COMPLEX (9) -> FLOOR (26, 0 orphan) -> DEDICATED ROOM (78) -> WORKSTATION -> APPLICATION ENDPOINT
```

## Summary Metrics

| Metric | Verified Value |
| --- | ---: |
| Districts | 9 |
| Enclosed Megabuildings | 9 |
| Total Floors | 26 |
| Orphan / Empty Floors | 0 |
| Physical Staircase Flights (L1->L2 & L2->L3) | 17 |
| Working Elevator Shafts | 9 |
| Unique Dedicated Endpoint Rooms | 78 |
| Aliased Routes Mapped to Canonical Rooms | 4 |
| Legacy Sculpture Mounts in Live 3D World | 0 |
| Legacy Sculpture Nodes in Lite SVG Atlas | 0 |
| Unit Tests Passing (`src/lib/*.test.ts`) | 163 / 163 |

## District & Building Directory

| # | District | Building | Footprint | Floors | Stairs | Dedicated Rooms |
| ---: | --- | --- | --- | ---: | ---: | ---: |
| 1 | `central-nexus` | Central Nexus Civic Hall | 92×76m | 3 | 2 | 11 |
| 2 | `project-district` | Project District Pavilion | 108×82m | 3 | 2 | 11 |
| 3 | `task-court` | Task Court Operations Hall | 98×84m | 3 | 2 | 7 |
| 4 | `archive` | Archive Knowledge Library | 90×74m | 3 | 2 | 7 |
| 5 | `observatory` | Observatory Horizon Complex | 80×72m | 2 | 1 | 2 |
| 6 | `commons` | Commons Civic House | 108×82m | 3 | 2 | 14 |
| 7 | `frontier` | Frontier Competition Arena | 106×84m | 3 | 2 | 7 |
| 8 | `exchange` | Exchange Reserve Hall | 84×68m | 3 | 2 | 8 |
| 9 | `the-academy` | Academy University Complex | 112×86m | 3 | 2 | 11 |

## Complete Endpoint -> Dedicated Room Mapping (78 Rooms)

| Endpoint / Route | Aliases | District | Building | Floor | `roomId` | Room Name | Archetype | Workstation | Economy Boundary | Local Camera Pose (m) | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | — | `central-nexus` | Central Nexus Civic Hall | Ground · L1 | `cn-arrival-atrium` | Grand Arrival Atrium | `command-atrium` | Orientation Desk | none | (0.0, 1.7, -10.5) -> (-9.5, 1.3, -10.0) | Live (dedicated room) |
| `/login` | — | `central-nexus` | Central Nexus Civic Hall | Ground · L1 | `cn-signin-booth` | Access Sign-In Chamber | `auth-kiosk` | Sign-In Terminal | none | (-28.8, 1.7, -17.5) -> (-28.8, 1.4, -31.0) | Live (dedicated room) |
| `/register` | — | `central-nexus` | Central Nexus Civic Hall | Ground · L1 | `cn-onboarding-desk` | Resident Registration Desk | `auth-kiosk` | Registration Desk | none | (0.0, 1.7, -17.5) -> (0.0, 1.4, -31.0) | Live (dedicated room) |
| `/verify-email` | — | `central-nexus` | Central Nexus Civic Hall | Ground · L1 | `cn-verification-alcove` | Email Verification Alcove | `auth-kiosk` | Verification Console | none | (28.8, 1.7, -17.5) -> (28.8, 1.4, -31.0) | Live (dedicated room) |
| `/forgot-password` | — | `central-nexus` | Central Nexus Civic Hall | Ground · L1 | `cn-recovery-bay` | Credential Recovery Bay | `auth-kiosk` | Recovery Terminal | none | (-28.8, 1.7, 17.5) -> (-28.8, 1.4, 31.0) | Live (dedicated room) |
| `/reset-password` | — | `central-nexus` | Central Nexus Civic Hall | Ground · L1 | `cn-reset-vault` | Password Reset Vault | `auth-kiosk` | Reset Terminal | none | (0.0, 1.7, 17.5) -> (0.0, 1.4, 31.0) | Live (dedicated room) |
| `/notifications` | — | `central-nexus` | Central Nexus Civic Hall | Ground · L1 | `cn-notifications-desk` | Notifications & Dispatch Desk | `analytics-observatory` | Notification Console | none | (28.8, 1.7, 17.5) -> (28.8, 1.4, 31.0) | Live (dedicated room) |
| `/settings` | — | `central-nexus` | Central Nexus Civic Hall | Level 2 · L2 | `cn-settings-suite` | System Preferences Suite | `settings-control` | Preferences Console | none | (-21.6, 7.1, -17.5) -> (-21.6, 6.8, -31.0) | Live (dedicated room) |
| `/ecosystem` | — | `central-nexus` | Central Nexus Civic Hall | Level 2 · L2 | `cn-ecosystem-switchboard` | Ecosystem Switchboard | `settings-control` | Capability Switchboard | none | (21.6, 7.1, -17.5) -> (21.6, 6.8, -31.0) | Live (dedicated room) |
| `/contact` | — | `central-nexus` | Central Nexus Civic Hall | Level 2 · L2 | `cn-concierge-desk` | Civic Concierge Office | `reception-desk` | Concierge Counter | none | (0.0, 7.1, 17.5) -> (0.0, 6.8, 31.0) | Live (dedicated room) |
| `/admin` | — | `central-nexus` | Central Nexus Civic Hall | Level 3 · L3 | `cn-admin-ops` | Operations Control Deck | `admin-ops` | Operations Desk | none | (0.0, 12.5, -17.5) -> (0.0, 12.2, -31.0) | Live (dedicated room) |
| `/discover` | — | `project-district` | Project District Pavilion | Ground · L1 | `pd-discovery-gallery` | Project Discovery Gallery | `exhibition-gallery` | Discovery Kiosk | none | (-25.6, 1.7, -17.5) -> (-25.6, 1.4, -34.0) | Live (dedicated room) |
| `/projects/create` | — | `project-district` | Project District Pavilion | Ground · L1 | `pd-creation-studio` | Project Creation Studio | `planning-table` | Studio Drafting Table | none | (25.6, 1.7, -17.5) -> (25.6, 1.4, -34.0) | Live (dedicated room) |
| `/extensions` | — | `project-district` | Project District Pavilion | Ground · L1 | `pd-extensions-atelier` | Extensions Atelier | `tool-workshop` | Atelier Workbench | none | (0.0, 1.7, 17.5) -> (0.0, 1.4, 34.0) | Live (dedicated room) |
| `/projects/:slug` | — | `project-district` | Project District Pavilion | Level 2 · L2 | `pd-project-command` | Project Command Room | `project-studio` | Project Core Console | none | (-34.1, 6.9, -17.5) -> (-34.1, 6.6, -34.0) | Live (dedicated room) |
| `/projects/:slug?tab=tasks` | — | `project-district` | Project District Pavilion | Level 2 · L2 | `pd-project-tasks` | Project Task Bay | `kanban-court` | Task Board Wall | none | (0.0, 6.9, -17.5) -> (0.0, 6.6, -34.0) | Live (dedicated room) |
| `/projects/:slug?tab=discussions` | — | `project-district` | Project District Pavilion | Level 2 · L2 | `pd-project-discussions` | Project Discussion Room | `forum-lounge` | Discussion Table | none | (34.1, 6.9, -17.5) -> (34.1, 6.6, -34.0) | Live (dedicated room) |
| `/projects/:slug?tab=team` | — | `project-district` | Project District Pavilion | Level 2 · L2 | `pd-project-team` | Project Team Commons | `meeting-room` | Team Roster Table | none | (-34.1, 6.9, 17.5) -> (-34.1, 6.6, 34.0) | Live (dedicated room) |
| `/projects/:slug?tab=github` | — | `project-district` | Project District Pavilion | Level 2 · L2 | `pd-project-github` | Repository Sync Bay | `coding-lab` | Sync Console | none | (0.0, 6.9, 17.5) -> (0.0, 6.6, 34.0) | Live (dedicated room) |
| `/projects/:slug?tab=settings` | — | `project-district` | Project District Pavilion | Level 2 · L2 | `pd-project-settings` | Project Control Office | `settings-control` | Control Console | none | (34.1, 6.9, 17.5) -> (34.1, 6.6, 34.0) | Live (dedicated room) |
| `/organizations` | — | `project-district` | Project District Pavilion | Level 3 · L3 | `pd-orgs-hall` | Organizations Directory Hall | `exhibition-gallery` | Organizations Directory | none | (0.0, 12.1, -17.5) -> (0.0, 11.8, -34.0) | Live (dedicated room) |
| `/organizations/:slug` | — | `project-district` | Project District Pavilion | Level 3 · L3 | `pd-org-suite` | Organization Executive Suite | `meeting-room` | Organization Table | none | (0.0, 12.1, 17.5) -> (0.0, 11.8, 34.0) | Live (dedicated room) |
| `/dashboard` | — | `task-court` | Task Court Operations Hall | Ground · L1 | `tc-workflow-court` | Personal Workflow Court | `kanban-court` | Focus Command Desk | none | (-23.1, 1.7, -17.5) -> (-23.1, 1.4, -35.0) | Live (dedicated room) |
| `/dashboard?status=open` | — | `task-court` | Task Court Operations Hall | Ground · L1 | `tc-backlog-territory` | Backlog Territory | `kanban-court` | Backlog Intake Desk | none | (23.1, 1.7, -17.5) -> (23.1, 1.4, -35.0) | Live (dedicated room) |
| `/dashboard?status=in_progress` | — | `task-court` | Task Court Operations Hall | Ground · L1 | `tc-progress-territory` | In Progress Territory | `kanban-court` | Active Build Console | none | (0.0, 1.7, 17.5) -> (0.0, 1.4, 35.0) | Live (dedicated room) |
| `/dashboard?status=in_review` | — | `task-court` | Task Court Operations Hall | Level 2 · L2 | `tc-review-territory` | In Review Territory | `planning-table` | Review Inspection Table | none | (0.0, 6.7, -17.5) -> (0.0, 6.3, -35.0) | Live (dedicated room) |
| `/dashboard?status=completed` | — | `task-court` | Task Court Operations Hall | Level 2 · L2 | `tc-completed-territory` | Completed Territory | `trophy-gallery` | Completion Ledger Desk | none | (0.0, 6.7, 17.5) -> (0.0, 6.3, 35.0) | Live (dedicated room) |
| `/cloud` | — | `task-court` | Task Court Operations Hall | Level 3 · L3 | `tc-cloud-bay` | Cloud Compute Control Bay | `server-bay` | Compute Rack Console | none | (0.0, 11.7, -17.5) -> (0.0, 11.3, -35.0) | Live (dedicated room) |
| `/assistant` | — | `task-court` | Task Court Operations Hall | Level 3 · L3 | `tc-assistant-study` | Authorized Assistant Studio | `mentor-study` | Authorization Desk | none | (0.0, 11.7, 17.5) -> (0.0, 11.3, 35.0) | Live (dedicated room) |
| `/repositories` | — | `archive` | Archive Knowledge Library | Ground · L1 | `ar-repo-stacks` | Repository Stacks Hall | `archive-stacks` | Stacks Index Desk | none | (-21.1, 1.7, -17.5) -> (-21.1, 1.4, -30.0) | Live (dedicated room) |
| `/search` | — | `archive` | Archive Knowledge Library | Ground · L1 | `ar-catalog-desk` | Index Search Atrium | `catalog-desk` | Master Catalog Terminal | none | (21.1, 1.7, -17.5) -> (21.1, 1.4, -30.0) | Live (dedicated room) |
| `/about` | — | `archive` | Archive Knowledge Library | Level 2 · L2 | `ar-about-gallery` | Platform Chronicle Gallery | `exhibition-gallery` | Chronicle Reading Desk | none | (0.0, 7.3, -17.5) -> (0.0, 6.9, -30.0) | Live (dedicated room) |
| `/guidelines` | — | `archive` | Archive Knowledge Library | Level 2 · L2 | `ar-guidelines-room` | Community Guidelines Chamber | `reading-room` | Standards Lectern | none | (0.0, 7.3, 17.5) -> (0.0, 6.9, 30.0) | Live (dedicated room) |
| `/privacy` | — | `archive` | Archive Knowledge Library | Level 3 · L3 | `ar-privacy-vault` | Privacy Charter Vault | `vault-room` | Charter Reading Table | none | (0.0, 12.9, -17.5) -> (0.0, 12.5, -30.0) | Live (dedicated room) |
| `/terms` | — | `archive` | Archive Knowledge Library | Level 3 · L3 | `ar-terms-chamber` | Terms & License Chamber | `vault-room` | License Desk | none | (0.0, 12.9, 17.5) -> (0.0, 12.5, 30.0) | Live (dedicated room) |
| `/projects/:slug?tab=knowledge` | — | `archive` | Archive Knowledge Library | Ground · L1 | `ar-project-docs` | Project Docs Reading Room | `reading-room` | Documentation Desk | none | (0.0, 1.7, 17.5) -> (0.0, 1.4, 30.0) | Live (dedicated room) |
| `/projects/:slug?tab=roadmap` | — | `observatory` | Observatory Horizon Complex | Ground · L1 | `ob-roadmap-hall` | Roadmap & Milestones Hall | `timeline-gallery` | Milestone Timeline Table | none | (0.0, 1.7, -17.5) -> (0.0, 1.4, -29.0) | Live (project-scoped) |
| `/projects/:slug?tab=activity` | — | `observatory` | Observatory Horizon Complex | Level 2 · L2 | `ob-project-activity` | Project Activity Observatory | `analytics-observatory` | Activity & Progress Wall | none | (0.0, 7.1, -17.5) -> (0.0, 6.8, -29.0) | Live (project-scoped) |
| `/community` | — | `commons` | Commons Civic House | Ground · L1 | `cm-community-hall` | Community Discussion Hall | `forum-lounge` | Town Hall Desk | none | (-38.4, 1.7, -17.5) -> (-38.4, 1.4, -34.0) | Live (dedicated room) |
| `/network` | `/network?tab=discover` | `commons` | Commons Civic House | Ground · L1 | `cm-network-lobby` | Network Discovery Lounge | `forum-lounge` | Matching Lounge Desk | none | (-12.8, 1.7, -17.5) -> (-12.8, 1.4, -34.0) | Live (dedicated room) |
| `/network?tab=messages` | — | `commons` | Commons Civic House | Ground · L1 | `cm-messages-booth` | Private Messaging Suites | `private-booth` | Message Suite Terminal | none | (12.8, 1.7, -17.5) -> (12.8, 1.4, -34.0) | Live (dedicated room) |
| `/network?tab=spaces` | — | `commons` | Commons Civic House | Ground · L1 | `cm-spaces-cloister` | Topic Spaces Cloister | `meeting-room` | Channel Console | none | (38.4, 1.7, -17.5) -> (38.4, 1.4, -34.0) | Live (dedicated room) |
| `/network?tab=events` | — | `commons` | Commons Civic House | Ground · L1 | `cm-events-pavilion` | Events & Meetup Pavilion | `lecture-hall` | Events Podium | none | (-34.1, 1.7, 17.5) -> (-34.1, 1.4, 34.0) | Live (dedicated room) |
| `/network?tab=connections` | — | `commons` | Commons Civic House | Ground · L1 | `cm-connections-parlor` | Connections Parlor | `meeting-room` | Contacts Table | none | (0.0, 1.7, 17.5) -> (0.0, 1.4, 34.0) | Live (dedicated room) |
| `/network?tab=preferences` | — | `commons` | Commons Civic House | Ground · L1 | `cm-network-prefs` | Matching Preferences Study | `settings-control` | Tag Editor Desk | none | (34.1, 1.7, 17.5) -> (34.1, 1.4, 34.0) | Live (dedicated room) |
| `/guilds` | — | `commons` | Commons Civic House | Level 2 · L2 | `cm-guilds-hall` | Guilds Hall | `exhibition-gallery` | Guild Banner Desk | none | (-34.1, 7.1, -17.5) -> (-34.1, 6.8, -34.0) | Live (dedicated room) |
| `/guilds/:slug` | — | `commons` | Commons Civic House | Level 2 · L2 | `cm-guild-room` | Guild Chapter Room | `meeting-room` | Chapter Table | none | (0.0, 7.1, -17.5) -> (0.0, 6.8, -34.0) | Live (dedicated room) |
| `/collaboration` | — | `commons` | Commons Civic House | Level 2 · L2 | `cm-collab-studio` | Collaboration Match Studio | `planning-table` | Pairing Table | none | (34.1, 7.1, -17.5) -> (34.1, 6.8, -34.0) | Live (dedicated room) |
| `/opportunities` | — | `commons` | Commons Civic House | Level 2 · L2 | `cm-opportunities-board` | Opportunities Boardroom | `planning-table` | Roles Board | none | (-25.6, 7.1, 17.5) -> (-25.6, 6.8, 34.0) | Live (dedicated room) |
| `/talent` | — | `commons` | Commons Civic House | Level 2 · L2 | `cm-talent-gallery` | Talent Discovery Gallery | `profile-gallery` | Talent Index Desk | none | (25.6, 7.1, 17.5) -> (25.6, 6.8, 34.0) | Live (dedicated room) |
| `/u/:username` | — | `commons` | Commons Civic House | Level 3 · L3 | `cm-profile-studio` | Developer Profile Studio | `profile-gallery` | Profile Showcase Desk | none | (0.0, 12.5, -17.5) -> (0.0, 12.2, -34.0) | Live (dedicated room) |
| `/u/:username/portfolio` | `/portfolio/:username` | `commons` | Commons Civic House | Level 3 · L3 | `cm-portfolio-gallery` | Verified Portfolio Gallery | `exhibition-gallery` | Portfolio Wall | none | (0.0, 12.5, 17.5) -> (0.0, 12.2, 34.0) | Live (dedicated room) |
| `/gaming` | — | `frontier` | Frontier Competition Arena | Ground · L1 | `fr-arena-hub` | Gaming Arena Floor | `arena-bay` | Arena Mission Console | none | (-25.1, 1.7, -17.5) -> (-25.1, 1.4, -35.0) | Live (dedicated room) |
| `/gaming?track=nysor` | — | `frontier` | Frontier Competition Arena | Ground · L1 | `fr-nysor-missions` | Nysor Missions Bay | `arena-bay` | Nysor Mission Terminal | none | (25.1, 1.7, -17.5) -> (25.1, 1.4, -35.0) | Live (dedicated room) |
| `/nysor` | — | `frontier` | Frontier Competition Arena | Ground · L1 | `fr-nysor-lobby` | Nysor Ranked Lobby | `ranked-lobby` | Rank Terminal | none | (0.0, 1.7, 17.5) -> (0.0, 1.4, 35.0) | Live (dedicated room) |
| `/challenges` | — | `frontier` | Frontier Competition Arena | Level 2 · L2 | `fr-challenges-floor` | Challenges Briefing Floor | `arena-bay` | Briefing Console | none | (-25.1, 7.3, -17.5) -> (-25.1, 6.9, -35.0) | Live (dedicated room) |
| `/challenges/:slug` | — | `frontier` | Frontier Competition Arena | Level 2 · L2 | `fr-challenge-bay` | Challenge Execution Bay | `coding-lab` | Execution Terminal | none | (25.1, 7.3, -17.5) -> (25.1, 6.9, -35.0) | Live (dedicated room) |
| `/leaderboards` | — | `frontier` | Frontier Competition Arena | Level 2 · L2 | `fr-leaderboards-hall` | Leaderboards Terrace | `analytics-observatory` | Rankings Display Wall | none | (0.0, 7.3, 17.5) -> (0.0, 6.9, 35.0) | Live (dedicated room) |
| `/achievements` | — | `frontier` | Frontier Competition Arena | Level 3 · L3 | `fr-trophy-gallery` | Achievements Trophy Gallery | `trophy-gallery` | Milestone Pedestal | none | (0.0, 12.9, -17.5) -> (0.0, 12.5, -35.0) | Live (dedicated room) |
| `/wallet` | `/credits` | `exchange` | Exchange Reserve Hall | Ground · L1 | `ex-wallet-overview` | Exchange Reserve Overview | `wallet-vault` | Reserve Directory Desk | `dp-spendable` | (-19.6, 1.7, -16.7) -> (-19.6, 1.4, -27.0) | Live (dedicated room) |
| `/wallet?section=dp` | — | `exchange` | Exchange Reserve Hall | Ground · L1 | `ex-dp-ledger` | Draft Points Ledger Vault | `wallet-vault` | DP Ledger Terminal | `dp-spendable` | (19.6, 1.7, -16.7) -> (19.6, 1.4, -27.0) | Live (dedicated room) |
| `/wallet?section=reputation` | — | `exchange` | Exchange Reserve Hall | Ground · L1 | `ex-pr-chamber` | Reputation Credential Chamber | `trophy-gallery` | Credential Lectern | `pr-non-spendable` | (-19.6, 1.7, 16.7) -> (-19.6, 1.4, 27.0) | Live (dedicated room) |
| `/wallet?section=commerce` | — | `exchange` | Exchange Reserve Hall | Ground · L1 | `ex-commerce-counter` | Commerce Advisory Desk | `commerce-exchange` | Commerce Advisory Counter | `commerce-real-money` | (19.6, 1.7, 16.7) -> (19.6, 1.4, 27.0) | Live (dedicated room) |
| `/wallet?section=gaming` | — | `exchange` | Exchange Reserve Hall | Level 2 · L2 | `ex-gaming-ledger` | Gaming XP Ledger Room | `analytics-observatory` | Gaming XP Console | `gaming-xp` | (-19.6, 6.9, -16.7) -> (-19.6, 6.6, -27.0) | Live (dedicated room) |
| `/wallet?section=nysor` | — | `exchange` | Exchange Reserve Hall | Level 2 · L2 | `ex-nysor-ledger` | Nysor Rank Ledger Room | `ranked-lobby` | Nysor Rank Console | `nysor-rank` | (19.6, 6.9, -16.7) -> (19.6, 6.6, -27.0) | Live (dedicated room) |
| `/wallet?section=timeline` | — | `exchange` | Exchange Reserve Hall | Level 2 · L2 | `ex-activity-archive` | Unified Economy Activity Room | `timeline-gallery` | Timeline Archive Desk | none | (0.0, 6.9, 16.7) -> (0.0, 6.6, 27.0) | Live (dedicated room) |
| `/services` | `/orders` | `exchange` | Exchange Reserve Hall | Level 3 · L3 | `ex-services-exchange` | Services & Orders Exchange | `commerce-exchange` | Orders Desk | `commerce-real-money` | (0.0, 12.1, -16.7) -> (0.0, 11.8, -27.0) | Live (dedicated room) |
| `/academy` | — | `the-academy` | Academy University Complex | Ground · L1 | `ac-entrance` | Grand Academy Entrance | `command-atrium` | Study Plan Kiosk | none | (0.0, 1.7, 10.5) -> (-9.5, 1.3, 10.0) | Live (dedicated room) |
| `/academy/languages` | — | `the-academy` | Academy University Complex | Ground · L1 | `ac-languages` | Language Atrium | `planning-table` | Curriculum Table | none | (-26.6, 1.7, -17.5) -> (-26.6, 1.4, -36.0) | Live (dedicated room) |
| `/academy/architecture` | — | `the-academy` | Academy University Complex | Ground · L1 | `ac-architecture` | Architecture Design Hall | `planning-table` | Blueprint Drafting Table | none | (26.6, 1.7, -17.5) -> (26.6, 1.4, -36.0) | Live (dedicated room) |
| `/academy/labs` | — | `the-academy` | Academy University Complex | Ground · L1 | `ac-labs` | Development Laboratories | `coding-lab` | Lab Coding Bench | none | (0.0, 1.7, 17.5) -> (0.0, 1.4, 36.0) | Live (dedicated room) |
| `/academy/library` | — | `the-academy` | Academy University Complex | Level 2 · L2 | `ac-library` | Knowledge Library | `reading-room` | Reading Study Desk | none | (-26.6, 7.1, -17.5) -> (-26.6, 6.8, -36.0) | Live (dedicated room) |
| `/academy/theatre` | — | `the-academy` | Academy University Complex | Level 2 · L2 | `ac-theatre` | Lecture Theatre | `lecture-hall` | Lecture Podium | none | (26.6, 7.1, -17.5) -> (26.6, 6.8, -36.0) | Live (dedicated room) |
| `/academy/assignments` | — | `the-academy` | Academy University Complex | Level 2 · L2 | `ac-assignments` | Assignment Chambers | `coding-lab` | Assessment Desk | none | (-26.6, 7.1, 17.5) -> (-26.6, 6.8, 36.0) | Live (dedicated room) |
| `/academy/forum` | — | `the-academy` | Academy University Complex | Level 2 · L2 | `ac-forum` | Academy Discussion Forum | `forum-lounge` | Seminar Table | none | (26.6, 7.1, 17.5) -> (26.6, 6.8, 36.0) | Live (dedicated room) |
| `/academy/mentor` | — | `the-academy` | Academy University Complex | Level 3 · L3 | `ac-mentor` | AI Mentor Sanctum | `mentor-study` | Mentor Dialogue Desk | none | (-26.6, 12.5, -17.5) -> (-26.6, 12.2, -36.0) | Live (dedicated room) |
| `/academy/achievements` | — | `the-academy` | Academy University Complex | Level 3 · L3 | `ac-achievements` | Mastery Gallery | `trophy-gallery` | Mastery Wall | none | (26.6, 12.5, -17.5) -> (26.6, 12.2, -36.0) | Live (dedicated room) |
| `/mentorship` | — | `the-academy` | Academy University Complex | Level 3 · L3 | `ac-mentorship-suite` | Mentorship Commons Suite | `meeting-room` | Mentorship Table | none | (0.0, 12.5, 17.5) -> (0.0, 12.2, 36.0) | Live (dedicated room) |

## Economy Isolation Verification (Exchange Reserve Hall)

All five economic domains remain physically and semantically separated into distinct rooms inside **Exchange Reserve Hall**:
- `/wallet` (`ex-wallet-overview`) — Overview (alias: `/credits`)
- `/wallet?section=dp` (`ex-dp-ledger`) — `dp-spendable`
- `/wallet?section=reputation` (`ex-pr-chamber`) — `pr-non-spendable`
- `/wallet?section=gaming` (`ex-gaming-ledger`) — `gaming-xp`
- `/wallet?section=nysor` (`ex-nysor-ledger`) — `nysor-rank`
- `/wallet?section=commerce` (`ex-commerce-desk`) & `/services` (`ex-services-exchange`, alias: `/orders`) — `commerce-real-money`

## Honest Gaps & Known Constraints

1. **Standalone global Observatory page not yet implemented**: Draftwork does not currently have a cross-project backend route for global `/roadmap` or `/analytics`. The Observatory building entry opens `/discover?view=roadmap` (a shared discovery view), while project-scoped `/projects/:slug?tab=roadmap` and `/projects/:slug?tab=activity` live as real dedicated rooms inside Observatory Horizon Complex.
2. **`src/components/world/worldBuilders.ts` retained solely for type export**: Zero legacy sculpture builders (`buildDraftworkWorld`) are imported or mounted in `SpatialWorldCanvas.tsx` or `SpatialLiteWorldMap.tsx`. `worldBuilders.ts` remains on disk only to satisfy the `WorldEntityMeta` TypeScript type import in `SpatialWorldCanvas.tsx` and `spatialTaskBuilders.ts`.
3. **Software WebGL (SwiftShader) verification**: Browser screenshots were captured under headless Chromium CPU WebGL. First-frame cold load to a non-home deep route briefly shows Central Nexus before the 220ms initial plaza travel completes. Frame rates and lighting nuance will be higher on hardware GPUs.
4. **Verification notes**:
   - `npx --yes tsx --test src/lib/*.test.ts`: **163 / 163 passed**
   - `npm run build` (`compile_applet`): **passed**
   - `tsc --noEmit` (`lint_applet`): **passed (0 errors)**
   - Playwright desktop (`1440×900`) & mobile (`390×844`): **0 console errors, 0 warnings, 1 WebGL canvas**
   - Verified end-to-end room entry from Places Directory filter (`backlog` -> `Backlog Territory` inside Task Court Operations Hall) and `⌘K` Command Palette (`dp` -> `Draft Points Ledger Vault` inside Exchange Reserve Hall).
