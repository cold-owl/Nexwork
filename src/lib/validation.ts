import { z } from 'zod';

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

export const optionalSafeUrlSchema = z
  .string()
  .trim()
  .optional()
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
  category: z.enum([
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
  ]),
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

export const createTaskSchema = z.object({
  title: z.string().trim().min(3, 'Task title must be at least 3 characters.').max(120),
  description: z.string().trim().max(1500).default(''),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('intermediate'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  labels: z.array(z.string().trim().min(1).max(24)).max(6).default([]),
});

export const updateTaskStatusSchema = z.object({
  status: z.enum(['open', 'in_progress', 'in_review', 'completed']),
  assignedUserId: z.string().nullable().optional(),
});

export const createDiscussionSchema = z.object({
  title: z.string().trim().min(4, 'Title must be at least 4 characters.').max(140),
  content: z.string().trim().min(10, 'Message must be at least 10 characters.').max(3000),
  kind: z.enum(['discussion', 'question', 'decision', 'announcement']).default('discussion'),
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
