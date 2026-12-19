export const TECHNICAL_INTEREST_OPTIONS = [
  'Programming languages',
  'Frameworks',
  'TypeScript',
  'Python',
  'Rust',
  'C / C++',
  'Go',
  'AI and machine learning',
  'Robotics',
  'Electronics',
  'Embedded systems',
  'ESP32',
  'Web development',
  'Mobile development',
  'Operating systems',
  'Linux',
  'Cybersecurity',
  'Game development',
  'Research',
  'Mathematics',
  'Open-source development',
  'Hardware projects',
  'CAD & mechanical design',
  'Distributed systems',
  'Databases',
  'Compilers',
  'Cloud & DevOps',
] as const;

export const PERSONAL_INTEREST_OPTIONS = [
  'Science',
  'Space exploration',
  'Music',
  'Design',
  'Art',
  'Gaming',
  'Photography',
  'Writing',
  'Entrepreneurship',
  'Reading',
  'DIY projects',
  'Unusual engineering ideas',
  'Audio synthesis',
  'Maker culture',
  'Teaching & mentorship',
  'Philosophy of technology',
] as const;

export const NETWORKING_GOALS = [
  { id: 'project_collaborators', label: 'Find project collaborators' },
  { id: 'co_founders', label: 'Find co-founders' },
  { id: 'open_source', label: 'Build open-source projects' },
  { id: 'mentors', label: 'Find mentors' },
  { id: 'learn_tech', label: 'Learn a technology' },
  { id: 'study_partners', label: 'Find study partners' },
  { id: 'competitions', label: 'Participate in competitions' },
  { id: 'research_collaborators', label: 'Find research collaborators' },
  { id: 'exchange_ideas', label: 'Exchange technical ideas' },
  { id: 'professional_connections', label: 'Make professional connections' },
  { id: 'tech_friends', label: 'Find friends with similar technical interests' },
  { id: 'freelance_partners', label: 'Find freelance partners' },
] as const;

export type NetworkingGoalId = (typeof NETWORKING_GOALS)[number]['id'];

export const NETWORKING_MODES = [
  { id: 'professional', label: 'Professional networking', description: 'Career growth, hiring, and industry peers' },
  { id: 'technical_discussion', label: 'Technical discussions', description: 'Deep dives, papers, architecture, and curiosity' },
  { id: 'project_collaboration', label: 'Project collaboration', description: 'Shipping software, hardware, and experiments together' },
  { id: 'mentorship', label: 'Mentorship', description: 'Teaching, code reviews, and learning guidance' },
  { id: 'study_partner', label: 'Study partners', description: 'Courses, contest prep, and reading groups' },
  { id: 'research', label: 'Research collaboration', description: 'Open questions, benchmarks, and reproducible studies' },
  { id: 'hobby', label: 'Hobby-based connections', description: 'Casual, friendly tinkering and creative side projects' },
  { id: 'freelance_partner', label: 'Freelance partnerships', description: 'Teaming up on client deliverables and complementary gigs' },
] as const;

export type NetworkingModeId = (typeof NETWORKING_MODES)[number]['id'];

export const SPACE_TYPES = [
  { id: 'technology', label: 'Technology community' },
  { id: 'research', label: 'Research group' },
  { id: 'project', label: 'Project community' },
  { id: 'student', label: 'Student developer community' },
  { id: 'hobby', label: 'Hobby group' },
  { id: 'open_source', label: 'Open-source community' },
  { id: 'organization', label: 'Organization' },
  { id: 'gathering', label: 'Informal gathering' },
] as const;

export type SpaceType = (typeof SPACE_TYPES)[number]['id'];

export const CHANNEL_CATEGORIES = [
  { id: 'general', label: 'General discussion' },
  { id: 'technical', label: 'Technical discussion' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'questions', label: 'Questions' },
  { id: 'project_sharing', label: 'Project sharing' },
  { id: 'research', label: 'Research' },
  { id: 'help', label: 'Help' },
  { id: 'off_topic', label: 'Off-topic' },
  { id: 'events', label: 'Events' },
  { id: 'voice', label: 'Voice room (setup required)' },
] as const;

export type NetworkChannelCategory = (typeof CHANNEL_CATEGORIES)[number]['id'];

export const EVENT_TYPES = [
  { id: 'ai_session', label: 'AI discussion session' },
  { id: 'open_source_meetup', label: 'Open-source meetup' },
  { id: 'robotics_session', label: 'Robotics discussion' },
  { id: 'hackathon', label: 'Hackathon' },
  { id: 'workshop', label: 'Technical workshop' },
  { id: 'study_group', label: 'Study group' },
  { id: 'project_build', label: 'Project-building session' },
  { id: 'research_discussion', label: 'Research discussion' },
  { id: 'portfolio_review', label: 'Portfolio review session' },
  { id: 'community_intro', label: 'Community introduction' },
] as const;

export type NetworkEventType = (typeof EVENT_TYPES)[number]['id'];

export type PresenceStatus = 'online' | 'idle' | 'dnd' | 'offline' | 'invisible';
export type MessagePermission = 'everyone' | 'connections' | 'none';
export type AgeTier = 'adult' | 'minor' | 'unset';

export interface EngineeringPreferences {
  buildApproach: 'from_scratch' | 'existing_tools' | 'balanced';
  projectStyle: 'experimental' | 'practical' | 'balanced';
  focus: 'research' | 'product' | 'balanced';
  licensing: 'open_source' | 'proprietary' | 'balanced';
  domainLean: 'hardware' | 'software' | 'both';
  workStyle: 'independent' | 'team' | 'both';
  philosophyNote: string;
  creativeInfluences: string;
}

export interface CollaborationPreferences {
  teamSize: 'solo_pair' | 'small_3_5' | 'medium_6_10' | 'flexible';
  workingStyle: 'async_first' | 'sync_heavy' | 'hybrid';
  communicationStyle: 'direct_written' | 'paired_sessions' | 'flexible';
  remotePreferred: boolean;
  availabilityHours: string;
  preferredTimezone: string;
  projectDuration: 'weekend' | 'weeks' | 'months' | 'long_term' | 'flexible';
  contributionRoles: string[];
}

export interface NetworkProfileData {
  userId: string;
  technicalInterests: string[];
  personalInterests: string[];
  engineeringPreferences: EngineeringPreferences;
  naturalLanguageIntro: string;
  currentExplorations: string;
  projectsToBuild: string;
  technologiesToLearn: string[];
  topicsToDiscuss: string[];
  canHelpWith: string[];
  needsHelpWith: string[];
  networkingGoals: string[];
  networkingModes: string[];
  collaborationPreferences: CollaborationPreferences;
  discoverable: boolean;
  personalizationEnabled: boolean;
  allowMessagesFrom: MessagePermission;
  allowConnectionRequests: boolean;
  presenceStatus: PresenceStatus;
  presenceVisible: boolean;
  ageTier: AgeTier;
  updatedAt: string;
}

export const DEFAULT_ENGINEERING_PREFS: EngineeringPreferences = {
  buildApproach: 'balanced',
  projectStyle: 'balanced',
  focus: 'balanced',
  licensing: 'open_source',
  domainLean: 'both',
  workStyle: 'both',
  philosophyNote: '',
  creativeInfluences: '',
};

export const DEFAULT_COLLABORATION_PREFS: CollaborationPreferences = {
  teamSize: 'flexible',
  workingStyle: 'async_first',
  communicationStyle: 'direct_written',
  remotePreferred: true,
  availabilityHours: '5–10 hrs/week',
  preferredTimezone: 'UTC',
  projectDuration: 'flexible',
  contributionRoles: [],
};

export interface RealtimeVoiceProviderStatus {
  provider: 'unconfigured' | 'cloudflare-calls' | 'livekit' | 'daily';
  status: 'unconfigured' | 'configured';
  transport: string;
  durableObjectsConfigured: boolean;
  message: string;
  setupSteps: string[];
}

export function getRealtimeVoiceStatus(env?: {
  LIVEKIT_URL?: string;
  LIVEKIT_API_KEY?: string;
  CLOUDFLARE_CALLS_APP_ID?: string;
  REALTIME_DO_ENABLED?: string;
}): RealtimeVoiceProviderStatus {
  const hasLiveKit = Boolean(env?.LIVEKIT_URL && env?.LIVEKIT_API_KEY);
  const hasCalls = Boolean(env?.CLOUDFLARE_CALLS_APP_ID);
  const hasDo = env?.REALTIME_DO_ENABLED === 'true';

  if (hasLiveKit) {
    return {
      provider: 'livekit',
      status: 'unconfigured',
      transport: 'WebRTC SFU (LiveKit)',
      durableObjectsConfigured: hasDo,
      message: 'LiveKit credentials detected. Signaling token endpoint and room lifecycle checks must be completed before enabling live audio/video.',
      setupSteps: [
        'Enable token signing endpoint with short-lived room tokens',
        'Enforce server-side channel membership & minor-safety checks before issuing tokens',
        'Test reconnect and mute/screen-share behavior across browsers',
      ],
    };
  }

  if (hasCalls) {
    return {
      provider: 'cloudflare-calls',
      status: 'unconfigured',
      transport: 'WebRTC SFU (Cloudflare Calls)',
      durableObjectsConfigured: hasDo,
      message: 'Cloudflare Calls app ID detected. Room signaling via Durable Objects must be wired before live sessions open.',
      setupSteps: [
        'Bind Cloudflare Calls API token in Worker secrets',
        'Add Durable Object room coordinator for participant state',
        'Enforce membership and age-tier guardrails prior to room join',
      ],
    };
  }

  return {
    provider: 'unconfigured',
    status: 'unconfigured',
    transport: 'WebRTC (Managed SFU or Cloudflare Calls recommended)',
    durableObjectsConfigured: hasDo,
    message: 'Voice rooms, group calls, and screen sharing are intentionally disabled until real WebRTC transport infrastructure is configured. Draftwork never simulates active voice connections or polls D1 for audio.',
    setupSteps: [
      'Provision Cloudflare Calls or LiveKit for WebRTC media transport',
      'Configure Cloudflare Durable Objects for low-latency room signaling and ephemeral presence (avoiding D1 heartbeat writes)',
      'Gate room tokens by Space membership, block lists, and age-tier safety rules',
    ],
  };
}

/**
 * Deterministic natural-language interest extractor.
 * Converts a user's voluntarily entered description into editable structured tags and preferences.
 * Never infers sensitive traits (religion, politics, personality, sexuality).
 */
export function parseNaturalLanguageInterests(text: string): {
  technicalInterests: string[];
  personalInterests: string[];
  suggestedGoals: NetworkingGoalId[];
  engineeringHints: Partial<EngineeringPreferences>;
} {
  const lower = text.toLowerCase();
  const technicalInterests: string[] = [];
  const personalInterests: string[] = [];
  const suggestedGoals: NetworkingGoalId[] = [];
  const engineeringHints: Partial<EngineeringPreferences> = {};

  const techKeywords: Array<[RegExp, string]> = [
    [/\brust\b/, 'Rust'],
    [/\bpython\b/, 'Python'],
    [/\b(typescript|ts|javascript|node)\b/, 'TypeScript'],
    [/\b(c\+\+|cpp|\bc\b|embedded c)\b/, 'C / C++'],
    [/\bgolang|\bgo\b/, 'Go'],
    [/\besp32\b/, 'ESP32'],
    [/\b(embedded|firmware|microcontroller|stm32|arduino)\b/, 'Embedded systems'],
    [/\b(robotics|robot|ros)\b/, 'Robotics'],
    [/\b(electronics|pcb|circuit|hardware|fpga|sensor)\b/, 'Electronics'],
    [/\b(cad|mechanical|3d print)\b/, 'CAD & mechanical design'],
    [/\b(ai|ml|machine learning|llm|deep learning|neural|embedded ai)\b/, 'AI and machine learning'],
    [/\b(linux|kernel|os|operating system)\b/, 'Linux'],
    [/\b(web|react|frontend|fullstack|css)\b/, 'Web development'],
    [/\b(mobile|android|ios|kotlin|swift|flutter)\b/, 'Mobile development'],
    [/\b(security|cyber|infosec|ctf)\b/, 'Cybersecurity'],
    [/\b(game|gamedev|godot|unity|shader|webgl)\b/, 'Game development'],
    [/\b(research|paper|benchmark|experiment)\b/, 'Research'],
    [/\b(math|calculus|linear algebra|proof)\b/, 'Mathematics'],
    [/\b(open[- ]source|foss|oss)\b/, 'Open-source development'],
    [/\b(compiler|interpreter|wasm|parser)\b/, 'Compilers'],
    [/\b(distributed|consensus|raft|kafka)\b/, 'Distributed systems'],
    [/\b(database|sql|postgres|sqlite|d1)\b/, 'Databases'],
  ];

  for (const [re, label] of techKeywords) {
    if (re.test(lower) && !technicalInterests.includes(label)) {
      technicalInterests.push(label);
    }
  }

  const personalKeywords: Array<[RegExp, string]> = [
    [/\b(space|astronomy|rocket|satellite)\b/, 'Space exploration'],
    [/\b(music|synth|audio|sound|guitar)\b/, 'Music'],
    [/\b(design|typography|ui|ux)\b/, 'Design'],
    [/\b(art|generative|illustration)\b/, 'Art'],
    [/\b(gaming|games)\b/, 'Gaming'],
    [/\b(photo|photography|camera)\b/, 'Photography'],
    [/\b(writing|blog|essay)\b/, 'Writing'],
    [/\b(startup|founder|entrepreneur|business)\b/, 'Entrepreneurship'],
    [/\b(reading|book)\b/, 'Reading'],
    [/\b(diy|maker|tinker|custom)\b/, 'DIY projects'],
    [/\b(unusual|weird|experimental|novel)\b/, 'Unusual engineering ideas'],
    [/\b(science|physics|bio|chemistry)\b/, 'Science'],
  ];

  for (const [re, label] of personalKeywords) {
    if (re.test(lower) && !personalInterests.includes(label)) {
      personalInterests.push(label);
    }
  }

  if (/\b(co-?founder\w*|startup\w*)\b/.test(lower)) suggestedGoals.push('co_founders');
  if (/\b(collaborat\w*|build together|partner\w*|team\w*)\b/.test(lower)) suggestedGoals.push('project_collaborators');
  if (/\b(open[- ]source|oss)\b/.test(lower)) suggestedGoals.push('open_source');
  if (/\b(mentor\w*|guidance|teach\w*)\b/.test(lower)) suggestedGoals.push('mentors');
  if (/\b(learn|beginner|studying)\b/.test(lower)) suggestedGoals.push('learn_tech');
  if (/\b(study|contest|leetcode|hackathon|competition)\b/.test(lower)) suggestedGoals.push('competitions');
  if (/\b(research|paper)\b/.test(lower)) suggestedGoals.push('research_collaborators');
  if (/\b(friend|hangout|chat|idea)\b/.test(lower)) suggestedGoals.push('tech_friends');
  if (/\b(freelance|client|gig)\b/.test(lower)) suggestedGoals.push('freelance_partners');

  if (/\b(from scratch|custom|low-level|diy)\b/.test(lower)) engineeringHints.buildApproach = 'from_scratch';
  if (/\b(experimental|unusual|weird|explore|experiment)\b/.test(lower)) engineeringHints.projectStyle = 'experimental';
  if (/\b(practical|production|ship|real-world)\b/.test(lower)) engineeringHints.projectStyle = 'practical';
  if (/\b(research|paper)\b/.test(lower)) engineeringHints.focus = 'research';
  if (/\b(product|user|saas)\b/.test(lower)) engineeringHints.focus = 'product';
  if (/\b(open[- ]source|foss|oss)\b/.test(lower)) engineeringHints.licensing = 'open_source';
  if (/\b(hardware|esp32|robot|pcb|electronic)\b/.test(lower)) engineeringHints.domainLean = 'hardware';

  return { technicalInterests, personalInterests, suggestedGoals, engineeringHints };
}

export interface MatchDimensionScores {
  interestSimilarity: number; // 0..100
  skillComplementarity: number; // 0..100
  projectRelevance: number; // 0..100
  goalCompatibility: number; // 0..100
  collaborationFit: number; // 0..100
}

export interface NetworkMatchExplanation {
  userId: string;
  matchTypes: Array<'similar_interest' | 'complementary_skill' | 'project_compatibility' | 'intellectual_creative' | 'goal_based'>;
  dimensions: MatchDimensionScores;
  sharedTechnicalInterests: string[];
  sharedPersonalInterests: string[];
  sharedGoals: string[];
  sharedCommunities: string[];
  sharedProjects: string[];
  complementaryPairs: string[];
  reasons: string[];
  icebreakers: Array<{ label: string; text: string; source: 'shared_interest_template' }>;
}

const COMPLEMENTARY_CLUSTERS: Array<[string[], string[], string]> = [
  [['embedded systems', 'esp32', 'c / c++', 'electronics'], ['cad & mechanical design', 'robotics', 'hardware projects', 'design'], 'Embedded/electronics pairs well with CAD, mechanical design, and robotics'],
  [['ai and machine learning', 'python', 'research'], ['web development', 'typescript', 'design', 'mobile development'], 'ML/research pairs well with frontend, mobile, and product engineering'],
  [['systems programming', 'rust', 'linux', 'distributed systems', 'databases'], ['web development', 'typescript', 'design', 'documentation'], 'Systems engineering pairs well with interface and developer-experience craft'],
  [['game development', 'art', 'music', 'audio synthesis'], ['programming languages', 'c / c++', 'rust', 'web development'], 'Creative art/audio pairs well with engine and core gameplay programming'],
  [['cybersecurity', 'linux', 'networking'], ['web development', 'cloud & devops', 'databases'], 'Security expertise complements web and cloud infrastructure builders'],
];

function normSet(items: string[]): Set<string> {
  return new Set(items.map((x) => x.trim().toLowerCase()).filter(Boolean));
}

function intersectDisplay(a: string[], b: string[]): string[] {
  const bSet = normSet(b);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of a) {
    const key = item.trim().toLowerCase();
    if (key && bSet.has(key) && !seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export interface MatchCandidateInput {
  userId: string;
  skills: string[];
  profile: NetworkProfileData;
  sharedSpaceNames: string[];
  sharedProjectNames: string[];
  publicProjectTechs: string[];
  openRoleMatchCount?: number;
}

/**
 * Transparent, multi-dimensional matching engine.
 * Never returns a single opaque compatibility score.
 * Uses only voluntarily declared public interests, skills, goals, and collaboration preferences.
 */
export function computeExplainableMatch(
  viewer: { userId: string; skills: string[]; profile: NetworkProfileData; publicProjectTechs: string[] },
  candidate: MatchCandidateInput,
): NetworkMatchExplanation {
  const vTech = [...viewer.profile.technicalInterests, ...viewer.skills];
  const cTech = [...candidate.profile.technicalInterests, ...candidate.skills];
  const sharedTech = intersectDisplay(vTech, cTech);
  const sharedPersonal = intersectDisplay(viewer.profile.personalInterests, candidate.profile.personalInterests);
  const sharedTopics = intersectDisplay(viewer.profile.topicsToDiscuss, candidate.profile.topicsToDiscuss);
  const sharedGoals = intersectDisplay(viewer.profile.networkingGoals, candidate.profile.networkingGoals);
  const sharedProjectTechs = intersectDisplay(viewer.publicProjectTechs, cTech);

  const unionTechSize = Math.max(1, new Set([...normSet(vTech), ...normSet(cTech)]).size);
  const interestSimilarity = Math.min(
    100,
    Math.round(
      ((sharedTech.length / unionTechSize) * 100) * 0.65 +
      Math.min(35, sharedPersonal.length * 12 + sharedTopics.length * 10),
    ),
  );

  // Skill complementarity
  const vNorm = normSet(vTech);
  const cNorm = normSet(cTech);
  const complementaryPairs: string[] = [];
  for (const [clusterA, clusterB, desc] of COMPLEMENTARY_CLUSTERS) {
    const vHasA = clusterA.some((t) => vNorm.has(t));
    const vHasB = clusterB.some((t) => vNorm.has(t));
    const cHasA = clusterA.some((t) => cNorm.has(t));
    const cHasB = clusterB.some((t) => cNorm.has(t));
    if ((vHasA && cHasB && !vHasB) || (vHasB && cHasA && !vHasA)) {
      complementaryPairs.push(desc);
    }
  }
  const helpMatches = intersectDisplay(viewer.profile.needsHelpWith, candidate.profile.canHelpWith);
  const reverseHelp = intersectDisplay(viewer.profile.canHelpWith, candidate.profile.needsHelpWith);
  const skillComplementarity = Math.min(
    100,
    complementaryPairs.length * 32 + helpMatches.length * 22 + reverseHelp.length * 15,
  );

  // Project relevance
  const projectRelevance = Math.min(
    100,
    candidate.sharedProjectNames.length * 30 +
    sharedProjectTechs.length * 18 +
    (candidate.openRoleMatchCount ?? 0) * 25,
  );

  // Goal compatibility
  const goalDenom = Math.max(1, Math.min(viewer.profile.networkingGoals.length, candidate.profile.networkingGoals.length) || 1);
  const sharedModes = intersectDisplay(viewer.profile.networkingModes, candidate.profile.networkingModes);
  const goalCompatibility = Math.min(
    100,
    Math.round((sharedGoals.length / goalDenom) * 70) + Math.min(30, sharedModes.length * 12),
  );

  // Collaboration & intellectual preference fit
  let collabPoints = 0;
  const vp = viewer.profile.engineeringPreferences;
  const cp = candidate.profile.engineeringPreferences;
  if (vp.buildApproach === cp.buildApproach) collabPoints += 18;
  if (vp.projectStyle === cp.projectStyle) collabPoints += 18;
  if (vp.focus === cp.focus) collabPoints += 18;
  if (vp.licensing === cp.licensing) collabPoints += 16;
  const vc = viewer.profile.collaborationPreferences;
  const cc = candidate.profile.collaborationPreferences;
  if (vc.workingStyle === cc.workingStyle || vc.workingStyle === 'hybrid' || cc.workingStyle === 'hybrid') collabPoints += 15;
  if (vc.remotePreferred && cc.remotePreferred) collabPoints += 15;
  const collaborationFit = Math.min(100, collabPoints);

  const matchTypes: NetworkMatchExplanation['matchTypes'] = [];
  if (sharedTech.length >= 2 || sharedPersonal.length >= 1) matchTypes.push('similar_interest');
  if (complementaryPairs.length > 0 || helpMatches.length > 0) matchTypes.push('complementary_skill');
  if (projectRelevance >= 25) matchTypes.push('project_compatibility');
  if (collabPoints >= 50 || sharedPersonal.length >= 2) matchTypes.push('intellectual_creative');
  if (sharedGoals.length >= 1) matchTypes.push('goal_based');

  const reasons: string[] = [];
  if (sharedTech.length >= 2) {
    reasons.push(`You share ${sharedTech.length} technical interests (${sharedTech.slice(0, 3).join(', ')}).`);
  } else if (sharedTech.length === 1) {
    reasons.push(`You both enjoy ${sharedTech[0]}.`);
  }
  if (sharedPersonal.length >= 1) {
    reasons.push(`Shared creative/personal interests: ${sharedPersonal.slice(0, 3).join(', ')}.`);
  }
  if (complementaryPairs.length > 0) {
    reasons.push(`Complementary skills: ${complementaryPairs[0]}.`);
  }
  if (helpMatches.length > 0) {
    reasons.push(`They can help with ${helpMatches.slice(0, 2).join(', ')}.`);
  }
  if (sharedGoals.length > 0) {
    const labelMap = new Map(NETWORKING_GOALS.map((g) => [g.id, g.label.toLowerCase()]));
    reasons.push(`Shared goals: ${sharedGoals.slice(0, 2).map((g) => labelMap.get(g as NetworkingGoalId) ?? g).join(' and ')}.`);
  }
  if (vp.projectStyle === cp.projectStyle && vp.projectStyle !== 'balanced') {
    reasons.push(`You both prefer ${vp.projectStyle} projects.`);
  }
  if (candidate.sharedSpaceNames.length > 0) {
    reasons.push(`You are both in ${candidate.sharedSpaceNames.slice(0, 2).join(', ')}.`);
  }
  if (candidate.sharedProjectNames.length > 0) {
    reasons.push(`Shared project history: ${candidate.sharedProjectNames.slice(0, 2).join(', ')}.`);
  }
  if (vc.workingStyle === cc.workingStyle && vc.remotePreferred && cc.remotePreferred) {
    reasons.push(`Both prefer remote, ${vc.workingStyle.replace('_', ' ')} collaboration.`);
  }
  if (reasons.length === 0) {
    reasons.push('Open to connecting on Draftwork with overlapping developer topics.');
  }

  // Optional template-based conversation starters (clearly labeled, never auto-sent)
  const icebreakers: NetworkMatchExplanation['icebreakers'] = [];
  if (sharedTech[0]) {
    icebreakers.push({
      label: `Shared interest: ${sharedTech[0]}`,
      text: `Hi! I noticed we're both interested in ${sharedTech[0]}. What have you been experimenting with recently?`,
      source: 'shared_interest_template',
    });
  }
  if (complementaryPairs[0]) {
    icebreakers.push({
      label: 'Complementary skills',
      text: `Hey! Our backgrounds look complementary (${complementaryPairs[0].toLowerCase()}). Would love to trade notes on potential collaborations sometime.`,
      source: 'shared_interest_template',
    });
  }
  if (sharedPersonal[0]) {
    icebreakers.push({
      label: `Beyond code: ${sharedPersonal[0]}`,
      text: `Hi! Fellow ${sharedPersonal[0].toLowerCase()} enthusiast here — always fun meeting developers who share that interest alongside engineering.`,
      source: 'shared_interest_template',
    });
  }
  if (sharedGoals[0] === 'open_source') {
    icebreakers.push({
      label: 'Open-source goal',
      text: `Hi! I saw you're also looking to build open-source projects. Are there any ideas you've been itching to start?`,
      source: 'shared_interest_template',
    });
  }
  if (icebreakers.length === 0) {
    icebreakers.push({
      label: 'Friendly intro',
      text: `Hi! I came across your profile on Draftwork and would enjoy connecting to learn what you're currently building.`,
      source: 'shared_interest_template',
    });
  }

  return {
    userId: candidate.userId,
    matchTypes,
    dimensions: {
      interestSimilarity,
      skillComplementarity,
      projectRelevance,
      goalCompatibility,
      collaborationFit,
    },
    sharedTechnicalInterests: sharedTech,
    sharedPersonalInterests: sharedPersonal,
    sharedGoals,
    sharedCommunities: candidate.sharedSpaceNames,
    sharedProjects: candidate.sharedProjectNames,
    complementaryPairs,
    reasons,
    icebreakers: icebreakers.slice(0, 3),
  };
}

/**
 * Checks whether a direct message or connection request is permitted under safety & minor-protection rules.
 */
export function canInitiateDirectMessage(params: {
  senderId: string;
  recipientId: string;
  senderAgeTier: AgeTier;
  recipientAgeTier: AgeTier;
  recipientAllowMessagesFrom: MessagePermission;
  isConnected: boolean;
  isBlocked: boolean;
  shareVerifiedCommunity: boolean;
}): { allowed: boolean; reason?: string } {
  if (params.senderId === params.recipientId) {
    return { allowed: false, reason: 'You cannot start a direct message with yourself.' };
  }
  if (params.isBlocked) {
    return { allowed: false, reason: 'Messaging is unavailable because a block is active between these accounts.' };
  }
  if (params.recipientAllowMessagesFrom === 'none') {
    return { allowed: false, reason: 'This developer has disabled direct messages.' };
  }
  // Minor safety rule: disallow unrestricted random adult-to-minor direct messaging
  if (
    (params.recipientAgeTier === 'minor' && params.senderAgeTier !== 'minor') ||
    (params.senderAgeTier === 'minor' && params.recipientAgeTier === 'adult')
  ) {
    if (!params.isConnected) {
      return {
        allowed: false,
        reason: 'For younger-user safety, direct messaging between adults and under-18 accounts is restricted unless an approved connection exists.',
      };
    }
  }
  if (params.recipientAllowMessagesFrom === 'connections' && !params.isConnected) {
    return { allowed: false, reason: 'This developer only accepts direct messages from accepted connections.' };
  }
  return { allowed: true };
}
