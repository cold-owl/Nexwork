import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { useOptionalWorld } from '../app/WorldContext';
import { useWorldAvailability } from '../hooks/useWorldAvailability';
import { escapeArbiter } from '../lib/inputArbitration';
import type {
  DifficultyLevel,
  DiscussionKind,
  MilestoneStatus,
  ProjectDetail,
  TaskPriority,
  TaskStatus,
} from '../types/domain';
import {
  EMPTY_SANCTUARY_SELECTION,
  getSanctuaryZoneFromTabParam,
  getTabParamFromSanctuaryZone,
  type SanctuarySelection,
  type SanctuaryZoneId,
} from '../lib/projectSanctuary';
import {
  EMPTY_TASK_FILTER,
  computeTaskCourtLayout,
  matchesTaskCourtFilter,
  type TaskCourtFilter,
  type TaskDependencyEdgeInput,
  type TaskRegionId,
} from '../lib/spatialTaskCourt';
import {
  canArchiveProject,
  canEditProject,
  canManageMembers,
  canManageMilestones,
} from '../lib/permissions';
import { isSafeHttpUrl } from '../lib/validation';
import { updatePageSeo } from '../lib/seo';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState } from '../components/ui/StateViews';
import { type ProjectSettingsPayload } from '../components/workspace/WorkspaceSettingsTab';
import {
  SpatialProjectSanctuary,
  type SpatialDocItem,
} from '../components/workspace/SpatialProjectSanctuary';

export default function ProjectDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const world = useOptionalWorld();
  const worldAvailability = useWorldAvailability();

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [docs, setDocs] = useState<SpatialDocItem[]>([]);
  const [taskDependencies, setTaskDependencies] = useState<TaskDependencyEdgeInput[]>([]);
  const [dependenciesError, setDependenciesError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'status' | 'error'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [localSelection, setLocalSelection] = useState<SanctuarySelection>(EMPTY_SANCTUARY_SELECTION);
  const [localEditing, setLocalEditing] = useState(false);
  const [localFocusedTaskRegion, setLocalFocusedTaskRegion] = useState<TaskRegionId | null>(null);
  const [localTaskCourtFilter, setLocalTaskCourtFilter] = useState<TaskCourtFilter>(EMPTY_TASK_FILTER);
  const localLabelRefs = useRef<Partial<Record<SanctuaryZoneId, HTMLButtonElement | null>>>({});
  const localTaskRegionLabelRefs = useRef<Partial<Record<TaskRegionId, HTMLButtonElement | null>>>({});

  const selection = world ? world.sanctuarySelection : localSelection;
  const editing = world ? world.sanctuaryEditing : localEditing;
  const focusedTaskRegion = world ? world.focusedTaskRegion : localFocusedTaskRegion;
  const taskCourtFilter = world ? world.taskCourtFilter : localTaskCourtFilter;
  const labelRefs = world ? world.sanctuaryLabelRefs : localLabelRefs;
  const taskRegionLabelRefs = world ? world.taskRegionLabelRefs : localTaskRegionLabelRefs;

  const setProjectSanctuaryData = world?.setProjectSanctuaryData;
  const setActiveProjectTelemetry = world?.setActiveProjectTelemetry;
  const setSanctuarySelection = world?.setSanctuarySelection;
  const setSanctuaryEditing = world?.setSanctuaryEditing;
  const setFocusedTaskRegionCtx = world?.setFocusedTaskRegion;
  const setTaskCourtFilterCtx = world?.setTaskCourtFilter;
  const emitWorldEvent = world?.emitWorldEvent;
  const returnToPreviousContext = world?.returnToPreviousContext;
  const previousContext = world?.previousContext;

  const applyFocusedTaskRegion = useCallback(
    (next: TaskRegionId | null) => {
      if (setFocusedTaskRegionCtx) setFocusedTaskRegionCtx(next);
      else setLocalFocusedTaskRegion(next);
    },
    [setFocusedTaskRegionCtx],
  );

  const applyTaskCourtFilter = useCallback(
    (next: TaskCourtFilter) => {
      if (setTaskCourtFilterCtx) setTaskCourtFilterCtx(next);
      else setLocalTaskCourtFilter(next);
    },
    [setTaskCourtFilterCtx],
  );

  const noticeTimerRef = useRef<number | null>(null);
  const selectionRef = useRef(selection);
  const editingRef = useRef(editing);
  const focusedTaskRegionRef = useRef(focusedTaskRegion);
  const taskCourtFilterRef = useRef(taskCourtFilter);
  const projectRef = useRef(project);
  const taskDepsRef = useRef(taskDependencies);
  selectionRef.current = selection;
  editingRef.current = editing;
  focusedTaskRegionRef.current = focusedTaskRegion;
  taskCourtFilterRef.current = taskCourtFilter;
  projectRef.current = project;
  taskDepsRef.current = taskDependencies;

  const showNotice = useCallback((text: string, kind: 'status' | 'error' = 'status') => {
    setNotice({ kind, text });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const applySelection = useCallback(
    (next: SanctuarySelection) => {
      if (setSanctuarySelection) setSanctuarySelection(next);
      else setLocalSelection(next);

      const nextTab = getTabParamFromSanctuaryZone(next.zone);
      const curTab = searchParams.get('tab');
      if (nextTab !== curTab) {
        const updated = new URLSearchParams(searchParams);
        if (nextTab) updated.set('tab', nextTab);
        else updated.delete('tab');
        setSearchParams(updated, { replace: true });
      }

      if (next.entityType === 'document' && next.entityId) {
        emitWorldEvent?.({ type: 'document_opened', targetId: next.entityId });
      }
    },
    [setSanctuarySelection, searchParams, setSearchParams, emitWorldEvent],
  );

  const applyEditing = useCallback(
    (next: boolean) => {
      if (setSanctuaryEditing) setSanctuaryEditing(next);
      else setLocalEditing(next);
    },
    [setSanctuaryEditing],
  );

  const loadDocs = useCallback(async (targetSlug: string) => {
    try {
      const res = await apiRequest<{ docs: SpatialDocItem[] }>(`/api/projects/${targetSlug}/docs`);
      setDocs(Array.isArray(res.docs) ? res.docs : []);
    } catch {
      setDocs([]);
    }
  }, []);

  const loadTaskDependencies = useCallback(async (targetSlug: string) => {
    try {
      const res = await apiRequest<{ dependencies: TaskDependencyEdgeInput[] }>(
        `/api/projects/${targetSlug}/tasks/dependencies`,
      );
      setTaskDependencies(Array.isArray(res.dependencies) ? res.dependencies : []);
      setDependenciesError(null);
    } catch (err) {
      setTaskDependencies([]);
      setDependenciesError(err instanceof Error ? err.message : 'Could not load dependencies.');
    }
  }, []);

  const loadProject = useCallback(
    async (showSpinner = false) => {
      if (!slug) return;
      if (showSpinner) setLoading(true);
      try {
        const res = await apiRequest<{ project: ProjectDetail }>(`/api/projects/${slug}`);
        setProject(res.project);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Project could not be loaded.');
      } finally {
        setLoading(false);
      }
    },
    [slug],
  );

  useEffect(() => {
    setNotice(null);
    setTaskDependencies([]);
    setDependenciesError(null);
    applyFocusedTaskRegion(null);
    applyTaskCourtFilter(EMPTY_TASK_FILTER);
    if (setSanctuarySelection) setSanctuarySelection(EMPTY_SANCTUARY_SELECTION);
    else setLocalSelection(EMPTY_SANCTUARY_SELECTION);
    if (setSanctuaryEditing) setSanctuaryEditing(false);
    else setLocalEditing(false);
  }, [slug, setSanctuarySelection, setSanctuaryEditing, applyFocusedTaskRegion, applyTaskCourtFilter]);

  useEffect(() => {
    loadProject(true);
    if (slug) {
      void loadDocs(slug);
      void loadTaskDependencies(slug);
    }
  }, [loadProject, loadDocs, loadTaskDependencies, slug, user]);

  // Phase 6: live multi-user sync when collaborators mutate tasks, comments, milestones, or discussions
  useEffect(() => {
    if (!slug) return;
    const onWorkspaceUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectSlug?: string }>).detail;
      if (detail?.projectSlug === slug) {
        void loadProject(false);
      }
    };
    window.addEventListener('nocturne:workspace-update', onWorkspaceUpdate);
    return () => window.removeEventListener('nocturne:workspace-update', onWorkspaceUpdate);
  }, [slug, loadProject]);

  // Sync URL ?tab= into sanctuarySelection when zone differs (without wiping entityId on same zone)
  const rawTabParam = searchParams.get('tab');
  useEffect(() => {
    const zoneFromUrl = getSanctuaryZoneFromTabParam(rawTabParam);
    if (selectionRef.current.zone !== zoneFromUrl) {
      const next: SanctuarySelection = { zone: zoneFromUrl, entityType: 'none', entityId: null };
      if (setSanctuarySelection) setSanctuarySelection(next);
      else setLocalSelection(next);
    }
  }, [rawTabParam, setSanctuarySelection]);

  useEffect(() => {
    if (!project) return;
    updatePageSeo({
      title: project.name,
      description: project.shortDescription || `Explore ${project.name} on Draftwork.`,
      path: `/projects/${project.slug}`,
      robots: project.archivedAt ? 'noindex,nofollow' : 'index,follow',
    });
  }, [project]);

  const platformRole = user?.platformRole ?? 'user';
  const canEdit = project ? canEditProject(project.viewerMembership, platformRole) : false;
  const isMaintainer = project ? canManageMembers(project.viewerMembership, platformRole) : false;
  const canArchive = project && user ? canArchiveProject(project.ownerId, user.id, platformRole) : false;
  const canMilestones = project ? canManageMilestones(project.viewerMembership, platformRole) : false;
  const isActiveMember = project?.viewerMembership?.membershipStatus === 'active';
  const isPendingMember = project?.viewerMembership?.membershipStatus === 'pending';

  const activeMembers = useMemo(
    () => (project ? project.members.filter((m) => m.membershipStatus === 'active') : []),
    [project],
  );

  // Publish live structured project geometry & telemetry to the persistent Three.js world
  useEffect(() => {
    if (!project) return;
    const completedCount = project.tasks.filter((t) => t.status === 'completed').length;

    setActiveProjectTelemetry?.({
      slug: project.slug,
      name: project.name,
      category: project.category,
      maturityLevel: project.maturityLevel,
      tasksTotal: project.tasks.length,
      tasksCompleted: completedCount,
      milestonesCount: project.milestones.length,
      membersCount: activeMembers.length,
      activeTab: selection.zone === 'core' ? 'overview' : selection.zone,
      updatedAt: project.lastActivityAt,
    });

    setProjectSanctuaryData?.({
      slug: project.slug,
      name: project.name,
      category: project.category,
      maturityLevel: project.maturityLevel,
      hasRepository: Boolean(project.repositoryUrl),
      tasks: project.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        difficulty: t.difficulty,
        assignedUserId: t.assignedUserId,
        assignedUserName: t.assignedUserName,
        assignedUsername: t.assignedUsername,
        milestoneId: t.milestoneId ?? null,
        labels: t.labels,
        updatedAt: t.updatedAt,
      })),
      taskDependencies: taskDependencies.map((d) => ({
        id: d.id,
        taskId: d.taskId,
        dependsOnTaskId: d.dependsOnTaskId,
      })),
      milestones: project.milestones.map((m) => ({
        id: m.id,
        title: m.title,
        status: m.status,
        dueDate: m.dueDate ?? null,
      })),
      documents: docs.map((d) => ({
        id: d.id,
        title: d.title,
        section: d.section,
      })),
      members: activeMembers.map((m) => ({
        id: m.id,
        displayName: m.displayName,
        username: m.username,
        role: m.role,
      })),
      discussionsCount: project.discussions.length,
      activityCount: project.activity.length,
    });
  }, [project, docs, taskDependencies, activeMembers, selection.zone, setActiveProjectTelemetry, setProjectSanctuaryData]);

  useEffect(() => {
    return () => {
      setActiveProjectTelemetry?.(null);
      setProjectSanctuaryData?.(null);
    };
  }, [setActiveProjectTelemetry, setProjectSanctuaryData]);

  // Sanctuary Escape navigation via authoritative arbiter (yields to modals, palettes, and HUD menus)
  useEffect(() => {
    const unregisterEditEscape = escapeArbiter.register({
      id: 'project-sanctuary-edit-exit',
      priority: 'workspace-panel',
      allowInEditable: true,
      handle: () => {
        if (!editingRef.current) return false;
        applyEditing(false);
        return true;
      },
    });
    const unregisterNavEscape = escapeArbiter.register({
      id: 'project-sanctuary-step-back',
      priority: 'interior-navigation',
      handle: () => {
        if (selectionRef.current.entityId) {
          applySelection({ zone: selectionRef.current.zone, entityType: 'none', entityId: null });
          return true;
        }
        if (selectionRef.current.zone === 'tasks' && focusedTaskRegionRef.current) {
          applyFocusedTaskRegion(null);
          return true;
        }
        if (selectionRef.current.zone !== 'core') {
          applySelection(EMPTY_SANCTUARY_SELECTION);
          return true;
        }
        if (previousContext && returnToPreviousContext) {
          returnToPreviousContext();
          return true;
        }
        navigate('/discover');
        return true;
      },
    });
    return () => {
      unregisterEditEscape();
      unregisterNavEscape();
    };
  }, [applyEditing, applyFocusedTaskRegion, applySelection, navigate, previousContext, returnToPreviousContext]);

  // Sanctuary keyboard navigation (1-5 sectors, F precision editor)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isInput = tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable;
      if (event.key === 'Escape' || isInput) return;

      const zoneKeyMap: Record<string, SanctuaryZoneId> = {
        '1': 'core',
        '2': 'tasks',
        '3': 'roadmap',
        '4': 'knowledge',
        '5': 'team',
      };
      if (zoneKeyMap[event.key]) {
        event.preventDefault();
        applyEditing(false);
        if (zoneKeyMap[event.key] !== 'tasks') applyFocusedTaskRegion(null);
        applySelection({ zone: zoneKeyMap[event.key], entityType: 'none', entityId: null });
        return;
      }

      if (selectionRef.current.zone === 'tasks' && !editingRef.current) {
        const regionKeyMap: Record<string, TaskRegionId> = {
          b: 'open',
          i: 'in_progress',
          r: 'in_review',
          c: 'completed',
        };
        const regionHotkey = regionKeyMap[event.key.toLowerCase()];
        if (regionHotkey) {
          event.preventDefault();
          applySelection({ zone: 'tasks', entityType: 'none', entityId: null });
          applyFocusedTaskRegion(focusedTaskRegionRef.current === regionHotkey ? null : regionHotkey);
          return;
        }
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          const curProj = projectRef.current;
          if (curProj && curProj.tasks.length > 0) {
            event.preventDefault();
            const layout = computeTaskCourtLayout(
              curProj.tasks.map((t) => ({
                id: t.id,
                title: t.title,
                description: t.description,
                status: t.status,
                priority: t.priority,
                difficulty: t.difficulty,
                assignedUserId: t.assignedUserId,
                assignedUserName: t.assignedUserName,
                assignedUsername: t.assignedUsername,
                milestoneId: t.milestoneId,
                labels: t.labels,
                updatedAt: t.updatedAt,
              })),
              taskDepsRef.current,
              curProj.milestones.map((m) => ({
                id: m.id,
                title: m.title,
                status: m.status,
                dueDate: m.dueDate,
              })),
              { x: 0, y: 0, z: 0 },
            );
            const pool = layout.nodes.filter((n) => matchesTaskCourtFilter(n, taskCourtFilterRef.current));
            const list = pool.length > 0 ? pool : layout.nodes;
            const curId = selectionRef.current.entityType === 'task' ? selectionRef.current.entityId : null;
            const idx = curId ? list.findIndex((n) => n.id === curId) : -1;
            const delta = event.key === 'ArrowRight' ? 1 : -1;
            const nextIdx = idx === -1 ? (delta > 0 ? 0 : list.length - 1) : (idx + delta + list.length) % list.length;
            applySelection({ zone: 'tasks', entityType: 'task', entityId: list[nextIdx].id });
            return;
          }
        }
      }

      if (event.key.toLowerCase() === 'f') {
        const cur = selectionRef.current;
        if (cur.entityType === 'document' || cur.entityType === 'task' || cur.zone === 'settings') {
          event.preventDefault();
          applyEditing(!editingRef.current);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyEditing, applySelection, applyFocusedTaskRegion, previousContext, returnToPreviousContext, navigate]);

  const requireSignIn = useCallback(() => {
    const tabParam = getTabParamFromSanctuaryZone(selectionRef.current.zone);
    const target = `/projects/${slug ?? ''}${tabParam ? `?tab=${tabParam}` : ''}`;
    navigate(`/login?next=${encodeURIComponent(target)}`);
  }, [navigate, slug]);

  const handleReturnPrevious = useCallback(() => {
    if (previousContext && returnToPreviousContext) {
      returnToPreviousContext();
    } else {
      navigate('/discover');
    }
  }, [previousContext, returnToPreviousContext, navigate]);

  // Actions
  const handleBookmark = async () => {
    if (!project) return;
    if (!user) {
      requireSignIn();
      return;
    }
    const previous = Boolean(project.isBookmarked);
    setBusyAction('bookmark');
    setProject((prev) => (prev ? { ...prev, isBookmarked: !previous } : prev));
    try {
      const res = await apiRequest<{ bookmarked: boolean }>(`/api/projects/${project.slug}/bookmark`, {
        method: 'POST',
      });
      setProject((prev) => (prev ? { ...prev, isBookmarked: res.bookmarked } : prev));
      showNotice(res.bookmarked ? 'Project saved to your dashboard.' : 'Project removed from saved items.');
    } catch (err) {
      setProject((prev) => (prev ? { ...prev, isBookmarked: previous } : prev));
      showNotice(err instanceof Error ? err.message : 'Could not update saved state.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinSubmit = async (message: string, skills: string): Promise<boolean> => {
    if (!project) return false;
    if (!user) {
      requireSignIn();
      return false;
    }
    setBusyAction('join');
    try {
      const res = await apiRequest<{ status: string }>(`/api/projects/${project.slug}/join`, {
        method: 'POST',
        body: JSON.stringify({
          message: message.trim() || undefined,
          skills: skills.trim() || undefined,
        }),
      });
      showNotice(
        res.status === 'active'
          ? 'You are already an active team member.'
          : 'Join request sent to project maintainers.',
      );
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not send join request.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleWithdrawJoin = async () => {
    if (!project || !user) return;
    setBusyAction('withdraw');
    try {
      await apiRequest(`/api/projects/${project.slug}/join`, { method: 'DELETE' });
      showNotice('Join request withdrawn.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not withdraw request.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showNotice('Project link copied to clipboard.');
    } catch {
      showNotice('Copy the page URL from your browser address bar.');
    }
  };

  const handleCreateTask = async (payload: {
    title: string;
    description: string;
    difficulty: DifficultyLevel;
    priority: TaskPriority;
    milestoneId: string | null;
    labels: string[];
  }): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction('create-task');
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showNotice('Task created on Backlog terrace.');
      await Promise.all([loadProject(), loadTaskDependencies(project.slug)]);
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to create task.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateTask = async (
    taskId: string,
    patch: {
      status?: TaskStatus;
      assignedUserId?: string | null;
      title?: string;
      description?: string;
      difficulty?: DifficultyLevel;
      priority?: TaskPriority;
      labels?: string[];
      milestoneId?: string | null;
    },
  ): Promise<boolean> => {
    if (!project || !user) return false;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showNotice('You appear to be offline. Reconnect before saving changes.', 'error');
      return false;
    }
    const previousStatus = project.tasks.find((t) => t.id === taskId)?.status;
    setBusyAction(`task-${taskId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      // Wait for real backend confirmation before updating local scene & triggering completion ripple
      await Promise.all([loadProject(), loadTaskDependencies(project.slug)]);
      if (patch.status === 'completed') {
        emitWorldEvent?.({ type: 'task_completed', targetId: taskId });
        showNotice('Task confirmed complete.');
      } else if (previousStatus === 'completed' && patch.status) {
        showNotice('Task reopened.');
      }
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update task.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!project || !user) return;
    setBusyAction(`task-${taskId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}`, { method: 'DELETE' });
      showNotice('Task deleted.');
      await Promise.all([loadProject(), loadTaskDependencies(project.slug)]);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete task.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddTaskDependency = async (taskId: string, dependsOnTaskId: string): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`dep-${taskId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}/dependencies`, {
        method: 'POST',
        body: JSON.stringify({ dependsOnTaskId }),
      });
      await loadTaskDependencies(project.slug);
      showNotice('Dependency linked.');
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not link dependency.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveTaskDependency = async (taskId: string, depId: string): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`dep-${taskId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}/dependencies/${depId}`, {
        method: 'DELETE',
      });
      await loadTaskDependencies(project.slug);
      showNotice('Dependency removed.');
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not remove dependency.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddTaskComment = async (taskId: string, content: string): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`task-comment-${taskId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not add comment.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateMilestone = async (payload: {
    title: string;
    description: string;
    dueDate: string | null;
  }): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction('create-ms');
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showNotice('Milestone created.');
      emitWorldEvent?.({ type: 'milestone_updated' });
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not create milestone.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateMilestone = async (
    msId: string,
    patch: { title?: string; description?: string; dueDate?: string | null; status?: MilestoneStatus },
  ): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`ms-${msId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones/${msId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      showNotice('Milestone updated.');
      emitWorldEvent?.({ type: 'milestone_updated', targetId: msId });
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update milestone.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteMilestone = async (msId: string) => {
    if (!project || !user) return;
    setBusyAction(`ms-${msId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/milestones/${msId}`, { method: 'DELETE' });
      showNotice('Milestone deleted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete milestone.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateDoc = async (payload: {
    title: string;
    section: string;
    contentMarkdown: string;
  }): Promise<SpatialDocItem | null> => {
    if (!project || !user) {
      requireSignIn();
      return null;
    }
    setBusyAction('create-doc');
    try {
      const res = await apiRequest<{ doc: SpatialDocItem }>(`/api/projects/${project.slug}/docs`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showNotice('Document added to project knowledge gallery.');
      emitWorldEvent?.({ type: 'document_opened', targetId: res.doc.id });
      await loadDocs(project.slug);
      return res.doc;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not create document.', 'error');
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateDoc = async (
    docId: string,
    payload: { title: string; section: string; contentMarkdown: string },
  ): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`doc-${docId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/docs/${docId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showNotice('Document saved.');
      await loadDocs(project.slug);
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update document.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteDoc = async (docId: string): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`doc-${docId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/docs/${docId}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: true }),
      });
      showNotice('Document removed.');
      await loadDocs(project.slug);
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete document.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateDiscussion = async (payload: {
    title: string;
    content: string;
    kind: DiscussionKind;
  }): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction('create-discussion');
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showNotice('Discussion posted.');
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not post discussion.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateDiscussion = async (
    discussionId: string,
    payload: { title: string; content: string; kind: DiscussionKind },
  ): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`disc-${discussionId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showNotice('Discussion updated.');
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update discussion.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteDiscussion = async (discussionId: string) => {
    if (!project || !user) return;
    setBusyAction(`disc-${discussionId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}`, {
        method: 'DELETE',
      });
      showNotice('Discussion deleted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete discussion.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReply = async (discussionId: string, content: string): Promise<boolean> => {
    if (!project || !user) return false;
    setBusyAction(`reply-${discussionId}`);
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      await loadProject();
      return true;
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not post reply.', 'error');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteDiscussionComment = async (discussionId: string, commentId: string) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}/comments/${commentId}`, {
        method: 'DELETE',
      });
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete reply.', 'error');
    }
  };

  const handleSaveSettings = async (payload: ProjectSettingsPayload) => {
    if (!project || !user) return;
    if (payload.repositoryUrl && !isSafeHttpUrl(payload.repositoryUrl)) {
      showNotice('Repository URL must start with http:// or https://.', 'error');
      return;
    }
    setBusyAction('save-settings');
    try {
      await apiRequest(`/api/projects/${project.slug}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showNotice('Project settings saved.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not save settings.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleArchive = async () => {
    if (!project || !user) return;
    setBusyAction('archive');
    try {
      const nextArchived = !project.archivedAt;
      await apiRequest(`/api/projects/${project.slug}/archive`, {
        method: 'POST',
        body: JSON.stringify({ archived: nextArchived }),
      });
      showNotice(nextArchived ? 'Project archived.' : 'Project restored.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update archive status.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReportDiscussion = (
    e: FormEvent,
    discussionId: string,
    reason: string,
    onDone: () => void,
  ) => {
    e.preventDefault();
    if (!user) {
      requireSignIn();
      return;
    }
    setBusyAction(`report-disc-${discussionId}`);
    void apiRequest('/api/reports', {
      method: 'POST',
      body: JSON.stringify({ targetType: 'discussion', targetId: discussionId, reason: reason.trim() }),
    })
      .then(() => {
        onDone();
        showNotice('Report submitted for moderation review.');
      })
      .catch((err) => {
        showNotice(err instanceof Error ? err.message : 'Could not submit report.', 'error');
      })
      .finally(() => {
        setBusyAction(null);
      });
  };

  if (loading) {
    return (
      <div className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center">
        <p className="font-mono text-xs tracking-[0.06em] uppercase text-ink-muted">
          Entering project sanctuary…
        </p>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="fixed inset-0 z-20 flex items-center justify-center px-5">
        <div
          className="max-w-md w-full p-6 border-b border-line-strong"
          style={{ backgroundColor: 'rgba(9, 6, 15, 0.94)' }}
        >
          <EmptyState
            title="Project could not be loaded"
            description={error ?? 'This project may have been moved, archived, or is private.'}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <Button variant="secondary" onClick={() => loadProject(true)}>
                  Retry
                </Button>
                <LinkButton to="/discover">Back to Discover</LinkButton>
              </div>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <SpatialProjectSanctuary
      project={project}
      docs={docs}
      activeMembers={activeMembers}
      currentUserId={user?.id ?? null}
      platformRole={platformRole}
      isSignedIn={Boolean(user)}
      canEdit={canEdit}
      canArchive={canArchive}
      isMaintainer={isMaintainer}
      canMilestones={canMilestones}
      isActiveMember={Boolean(isActiveMember)}
      isPendingMember={Boolean(isPendingMember)}
      busyAction={busyAction}
      notice={notice}
      onDismissNotice={() => setNotice(null)}
      selection={selection}
      onSelect={applySelection}
      editing={editing}
      onSetEditing={applyEditing}
      previousLabel={previousContext?.label ?? 'Discover'}
      onReturnPrevious={handleReturnPrevious}
      labelRefs={labelRefs}
      onBookmark={handleBookmark}
      onShare={handleShare}
      onJoinSubmit={handleJoinSubmit}
      onWithdrawJoin={handleWithdrawJoin}
      onRequireSignIn={requireSignIn}
      onCreateTask={handleCreateTask}
      onUpdateTask={handleUpdateTask}
      onDeleteTask={handleDeleteTask}
      onAddTaskComment={handleAddTaskComment}
      onCreateMilestone={handleCreateMilestone}
      onUpdateMilestone={handleUpdateMilestone}
      onDeleteMilestone={handleDeleteMilestone}
      onCreateDoc={handleCreateDoc}
      onUpdateDoc={handleUpdateDoc}
      onDeleteDoc={handleDeleteDoc}
      onCreateDiscussion={handleCreateDiscussion}
      onUpdateDiscussion={handleUpdateDiscussion}
      onDeleteDiscussion={handleDeleteDiscussion}
      onReply={handleReply}
      onDeleteComment={handleDeleteDiscussionComment}
      onReportDiscussion={handleReportDiscussion}
      onSaveSettings={handleSaveSettings}
      onToggleArchive={handleToggleArchive}
      onReloadProject={() => loadProject(false)}
      taskDependencies={taskDependencies}
      dependenciesError={dependenciesError}
      focusedTaskRegion={focusedTaskRegion}
      onFocusTaskRegion={applyFocusedTaskRegion}
      taskCourtFilter={taskCourtFilter}
      onTaskCourtFilterChange={applyTaskCourtFilter}
      taskRegionLabelRefs={taskRegionLabelRefs}
      worldFallback={!worldAvailability.eligible || (world?.worldFallback ?? false)}
      onAddTaskDependency={handleAddTaskDependency}
      onRemoveTaskDependency={handleRemoveTaskDependency}
    />
  );
}
