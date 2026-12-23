import { z } from 'zod';

z.config({ jitless: true });

/**
 * Validates that a user-supplied URL uses strictly http: or https: schemes,
 * blocking javascript:, data:, vbscript:, and malformed relative injections.
 */
export function isSafeHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Sanitizes post-login redirect targets to same-origin relative app paths only,
 * preventing open redirects such as //evil.example or https://evil.example.
 */
export function sanitizeRedirectPath(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return fallback;
  }
  if (/^\/(login|register|forgot-password|reset-password|verify-email)(\/|\?|$)/i.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export const optionalSafeUrlSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v ? v : undefined))
  .refine((v) => !v || isSafeHttpUrl(v), {
    message: 'Enter a valid http:// or https:// URL.',
  });

export const registerSchema = z.object({
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters.').max(64),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, 'Username must be at least 3 characters.')
    .max(32)
    .regex(/^[a-z0-9-]+$/, 'Username may only use lowercase letters, numbers, and hyphens.'),
  email: z.string().trim().email('Enter a valid email address.').max(120),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128),
  skills: z.array(z.string().trim().min(1).max(32)).max(12).optional().default([]),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Invalid or missing reset token.').max(256, 'Invalid reset token.'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
});

export const verifyEmailSchema = z.object({
  token: z.string().trim().min(16, 'Invalid or missing verification token.').max(256, 'Invalid verification token.'),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
});

export const deactivateAccountSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm account deactivation.'),
  confirmation: z.literal('DEACTIVATE'),
});

const projectCategoryEnum = z.enum([
  'AI and machine learning',
  'Web development',
  'Mobile applications',
  'Systems programming',
  'Game development',
  'Robotics',
  'Hardware',
  'Open source',
  'Research',
  'Developer tools',
  'Other',
]);

export const createProjectSchema = z.object({
  name: z.string().trim().min(3, 'Project name must be at least 3 characters.').max(80),
  shortDescription: z
    .string()
    .trim()
    .min(12, 'Short description must be at least 12 characters.')
    .max(180),
  fullDescription: z
    .string()
    .trim()
    .min(20, 'Full description must be at least 20 characters.')
    .max(4000),
  category: projectCategoryEnum,
  projectType: z.enum(['new_idea', 'existing_repo', 'research', 'experimental']),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
  technologies: z.array(z.string().trim().min(1).max(32)).min(1, 'Add at least one technology or tool.').max(12),
  requiredRoles: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  collaboratorsSought: z.number().int().min(1).max(50).default(3),
  beginnersWelcome: z.boolean().default(true),
  acceptingContributors: z.boolean().default(true),
  repositoryUrl: optionalSafeUrlSchema,
  goals: z.array(z.string().trim().min(3).max(160)).max(10).default([]),
  initialMilestoneTitle: z.string().trim().max(100).optional(),
  initialTaskTitle: z.string().trim().max(120).optional(),
  gettingStarted: z.string().trim().max(1000).default(''),
  visibility: z.enum(['public', 'unlisted']).default('public'),
  license: z.string().trim().min(2).max(40).default('MIT'),
  contributionGuidelines: z.string().trim().max(1500).default(''),
  codeOfConduct: z.string().trim().max(1500).default(''),
  isDraft: z.boolean().default(false),
});

export const updateProjectSchema = z.object({
  name: z.string().trim().min(3, 'Project name must be at least 3 characters.').max(80).optional(),
  shortDescription: z.string().trim().min(12, 'Short description must be at least 12 characters.').max(180).optional(),
  fullDescription: z.string().trim().min(20, 'Full description must be at least 20 characters.').max(4000).optional(),
  category: projectCategoryEnum.optional(),
  projectType: z.enum(['new_idea', 'existing_repo', 'research', 'experimental']).optional(),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
  technologies: z.array(z.string().trim().min(1).max(32)).min(1).max(12).optional(),
  requiredRoles: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  collaboratorsSought: z.number().int().min(1).max(50).optional(),
  beginnersWelcome: z.boolean().optional(),
  acceptingContributors: z.boolean().optional(),
  repositoryUrl: z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v ? v : null))
    .refine((v) => v === undefined || v === null || isSafeHttpUrl(v), {
      message: 'Enter a valid http:// or https:// URL.',
    }),
  goals: z.array(z.string().trim().min(3).max(160)).max(10).optional(),
  gettingStarted: z.string().trim().max(1000).optional(),
  visibility: z.enum(['public', 'unlisted']).optional(),
  license: z.string().trim().min(2).max(40).optional(),
  contributionGuidelines: z.string().trim().max(1500).optional(),
  codeOfConduct: z.string().trim().max(1500).optional(),
  isDraft: z.boolean().optional(),
});

export const joinRequestSchema = z.object({
  message: z.string().trim().max(600).optional().default(''),
  skills: z.string().trim().max(240).optional().default(''),
});

export const updateMemberSchema = z.object({
  status: z.enum(['active', 'declined']).optional(),
  role: z.enum(['maintainer', 'reviewer', 'contributor', 'designer', 'researcher']).optional(),
}).refine((v) => v.status !== undefined || v.role !== undefined, {
  message: 'Provide a status or role update.',
});

export const createTaskSchema = z.object({
  title: z.string().trim().min(3, 'Task title must be at least 3 characters.').max(120),
  description: z.string().trim().max(1500).default(''),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('intermediate'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  labels: z.array(z.string().trim().min(1).max(24)).max(6).default([]),
  milestoneId: z.string().trim().nullable().optional(),
});

export const updateTaskStatusSchema = z.object({
  status: z.enum(['open', 'in_progress', 'in_review', 'completed']).optional(),
  assignedUserId: z.string().nullable().optional(),
  title: z.string().trim().min(3, 'Task title must be at least 3 characters.').max(120).optional(),
  description: z.string().trim().max(1500).optional(),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  labels: z.array(z.string().trim().min(1).max(24)).max(6).optional(),
  milestoneId: z.string().trim().nullable().optional(),
}).refine((v) => Object.values(v).some((val) => val !== undefined), {
  message: 'Provide at least one task field to update.',
});

export const createMilestoneSchema = z.object({
  title: z.string().trim().min(3, 'Milestone title must be at least 3 characters.').max(120),
  description: z.string().trim().max(1000).default(''),
  dueDate: z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}/.test(v), {
      message: 'Use a valid YYYY-MM-DD date.',
    }),
  status: z.enum(['planned', 'in_progress', 'completed']).default('planned'),
});

export const updateMilestoneSchema = z.object({
  title: z.string().trim().min(3, 'Milestone title must be at least 3 characters.').max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  dueDate: z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v ? v : null))
    .refine((v) => v === undefined || v === null || /^\d{4}-\d{2}-\d{2}/.test(v), {
      message: 'Use a valid YYYY-MM-DD date.',
    }),
  status: z.enum(['planned', 'in_progress', 'completed']).optional(),
}).refine((v) => Object.values(v).some((val) => val !== undefined), {
  message: 'Provide at least one milestone field to update.',
});

export const createDiscussionSchema = z.object({
  title: z.string().trim().min(4, 'Title must be at least 4 characters.').max(140),
  content: z.string().trim().min(10, 'Message must be at least 10 characters.').max(3000),
  kind: z.enum(['discussion', 'question', 'decision', 'announcement']).default('discussion'),
});

export const updateDiscussionSchema = z.object({
  title: z.string().trim().min(4, 'Title must be at least 4 characters.').max(140).optional(),
  content: z.string().trim().min(10, 'Message must be at least 10 characters.').max(3000).optional(),
  kind: z.enum(['discussion', 'question', 'decision', 'announcement']).optional(),
}).refine((v) => Object.values(v).some((val) => val !== undefined), {
  message: 'Provide at least one discussion field to update.',
});

export const createCommentSchema = z.object({
  content: z.string().trim().min(2, 'Reply cannot be empty.').max(1500),
});

export const createCommunityPostSchema = z.object({
  title: z.string().trim().min(4, 'Title must be at least 4 characters.').max(140),
  content: z.string().trim().min(10, 'Post body must be at least 10 characters.').max(3000),
  category: z.enum(['general', 'help', 'show_and_tell', 'research', 'ideas', 'technical', 'announcements']),
  projectId: z.string().nullable().optional(),
});

export const updateCommunityPostSchema = z.object({
  title: z.string().trim().min(4, 'Title must be at least 4 characters.').max(140).optional(),
  content: z.string().trim().min(10, 'Post body must be at least 10 characters.').max(3000).optional(),
  category: z.enum(['general', 'help', 'show_and_tell', 'research', 'ideas', 'technical', 'announcements']).optional(),
}).refine((v) => Object.values(v).some((val) => val !== undefined), {
  message: 'Provide at least one post field to update.',
});

export const createContributionSchema = z.object({
  contributionType: z.enum([
    'pull_request',
    'task_completion',
    'documentation',
    'testing',
    'design',
    'code_review',
    'research',
  ]),
  description: z.string().trim().min(8, 'Describe the contribution in at least 8 characters.').max(800),
  evidenceUrl: optionalSafeUrlSchema,
});

export const reviewContributionSchema = z.object({
  projectSlug: z.string().trim().min(1),
  decision: z.enum(['approved', 'rejected']),
  reviewNote: z.string().trim().max(500).optional().default(''),
});

export const createReportSchema = z.object({
  targetType: z.enum(['project', 'user', 'discussion', 'post', 'comment']),
  targetId: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(8, 'Briefly explain the reason for reporting (at least 8 characters).').max(600),
});

export const updateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(64),
  bio: z.string().trim().max(400),
  location: z.string().trim().max(80),
  availability: z.enum(['open', 'selective', 'busy']),
  skills: z.array(z.string().trim().min(1).max(32)).max(16),
  interests: z.array(z.string().trim().min(1).max(40)).max(12),
});

export function slugifyProjectName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'project';
}
