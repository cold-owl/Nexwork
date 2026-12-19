import type { DifficultyLevel, MaturityLevel, ProjectType, VerificationStatus } from '../types/domain.ts';

export function formatRelativeDate(isoString: string, nowMs = Date.now()): string {
  const timestamp = Date.parse(isoString);
  if (Number.isNaN(timestamp)) return 'Recently';
  const diffSeconds = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSeconds < 60) return 'Just now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo ago`;
  return new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

export function formatShortDate(isoString: string | null): string {
  if (!isoString) return 'No target date';
  const timestamp = Date.parse(isoString);
  if (Number.isNaN(timestamp)) return isoString;
  return new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatMaturityLabel(level: MaturityLevel): string {
  switch (level) {
    case 'idea':
      return 'Idea';
    case 'active':
      return 'Active';
    case 'established':
      return 'Established';
  }
}

export function formatProjectTypeLabel(type: ProjectType): string {
  switch (type) {
    case 'new_idea':
      return 'New idea';
    case 'existing_repo':
      return 'Existing repository';
    case 'research':
      return 'Research project';
    case 'experimental':
      return 'Experimental';
  }
}

export function formatDifficultyLabel(difficulty: DifficultyLevel): string {
  switch (difficulty) {
    case 'beginner':
      return 'Beginner';
    case 'intermediate':
      return 'Intermediate';
    case 'advanced':
      return 'Advanced';
  }
}

export function formatVerificationLabel(status: VerificationStatus): string {
  switch (status) {
    case 'automatically_verified':
      return 'Automatically verified';
    case 'maintainer_approved':
      return 'Maintainer-approved';
    case 'self_reported':
      return 'Self-reported';
  }
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
