/**
 * Provider-independent Draftwork Cloud control-plane contracts.
 *
 * Explicitly separates control-plane metadata (Workers/D1) from external compute infrastructure.
 * Never simulates running containers, remote desktops, or GPU compute when no provider is bound.
 */

import type { CloudEnvironmentKind } from './ecosystem';

export type CloudWorkspaceState =
  | 'requested'
  | 'provisioning'
  | 'running'
  | 'idle_warning'
  | 'stopping'
  | 'stopped'
  | 'terminated'
  | 'failed';

export const ALLOWED_CLOUD_TRANSITIONS: Record<CloudWorkspaceState, readonly CloudWorkspaceState[]> = Object.freeze({
  requested: ['provisioning', 'failed', 'terminated'],
  provisioning: ['running', 'failed', 'terminated'],
  running: ['idle_warning', 'stopping', 'failed'],
  idle_warning: ['running', 'stopping', 'failed'],
  stopping: ['stopped', 'failed'],
  stopped: ['provisioning', 'terminated'],
  terminated: [],
  failed: ['stopped', 'terminated'],
});

export function canTransitionCloudWorkspace(
  from: CloudWorkspaceState,
  to: CloudWorkspaceState,
): boolean {
  return ALLOWED_CLOUD_TRANSITIONS[from].includes(to);
}

export interface CloudCostGuardrails {
  maxSessionMinutes: number;
  idleAutoShutdownMinutes: number;
  storageQuotaGb: number;
  hardCreditCap: number;
  unlimitedPlan: false;
}

export function validateCloudGuardrails(policy: CloudCostGuardrails): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (policy.unlimitedPlan !== false) {
    errors.push('Unlimited compute plans are prohibited to prevent runaway costs.');
  }
  if (!Number.isInteger(policy.idleAutoShutdownMinutes) || policy.idleAutoShutdownMinutes < 5 || policy.idleAutoShutdownMinutes > 120) {
    errors.push('Idle auto-shutdown must be between 5 and 120 minutes.');
  }
  if (!Number.isInteger(policy.maxSessionMinutes) || policy.maxSessionMinutes < 15 || policy.maxSessionMinutes > 720) {
    errors.push('Max session duration must be between 15 and 720 minutes.');
  }
  if (!Number.isInteger(policy.storageQuotaGb) || policy.storageQuotaGb < 1 || policy.storageQuotaGb > 100) {
    errors.push('Persistent storage quota must be between 1 and 100 GB.');
  }
  if (!Number.isInteger(policy.hardCreditCap) || policy.hardCreditCap < 10 || policy.hardCreditCap > 5000) {
    errors.push('Hard credit spending cap must be between 10 and 5,000 credits.');
  }
  return { ok: errors.length === 0, errors };
}

export interface CloudProviderDescriptor {
  id: 'coder_linux' | 'guacamole_desktop' | 'external_cpu' | 'external_gpu' | 'windows_licensed';
  name: string;
  environmentKind: CloudEnvironmentKind;
  configured: boolean;
  status: 'unconfigured' | 'connected' | 'deferred_licensing';
  accessProtocol: 'https_ide' | 'https_guacamole' | 'job_api';
  isolationModel: string;
  meteringDimensions: readonly ('cpu_minutes' | 'ram_gb_minutes' | 'gpu_minutes' | 'storage_gb_days' | 'egress_gb')[];
  note: string;
}

export function getCloudProviderRegistry(
  env: Record<string, string | undefined> = {},
): CloudProviderDescriptor[] {
  const coderConfigured = Boolean(env.CODER_BASE_URL && env.CODER_API_TOKEN);
  const guacConfigured = Boolean(env.GUACAMOLE_BASE_URL && env.GUACAMOLE_AUTH_SECRET);

  return [
    {
      id: 'coder_linux',
      name: 'Coder Linux Dev Containers',
      environmentKind: 'linux_dev_container',
      configured: coderConfigured,
      status: coderConfigured ? 'connected' : 'unconfigured',
      accessProtocol: 'https_ide',
      isolationModel: 'One ephemeral container + isolated persistent volume per workspace.',
      meteringDimensions: ['cpu_minutes', 'ram_gb_minutes', 'storage_gb_days', 'egress_gb'],
      note: coderConfigured
        ? 'Environment variables detected. Provisioning adapter awaits explicit enablement.'
        : 'Not connected. Configure CODER_BASE_URL and CODER_API_TOKEN on a separate compute plane.',
    },
    {
      id: 'guacamole_desktop',
      name: 'Apache Guacamole Linux Desktop',
      environmentKind: 'linux_desktop',
      configured: guacConfigured,
      status: guacConfigured ? 'connected' : 'unconfigured',
      accessProtocol: 'https_guacamole',
      isolationModel: 'Per-session sandboxed Linux desktop with short-lived access tokens.',
      meteringDimensions: ['cpu_minutes', 'ram_gb_minutes', 'storage_gb_days', 'egress_gb'],
      note: guacConfigured
        ? 'Environment variables detected. Provisioning adapter awaits explicit enablement.'
        : 'Not connected. Configure GUACAMOLE_BASE_URL and GUACAMOLE_AUTH_SECRET on a separate compute plane.',
    },
    {
      id: 'external_cpu',
      name: 'Metered CPU Batch Compute',
      environmentKind: 'cpu_compute',
      configured: false,
      status: 'unconfigured',
      accessProtocol: 'job_api',
      isolationModel: 'Ephemeral job worker outside Cloudflare Workers/D1.',
      meteringDimensions: ['cpu_minutes', 'ram_gb_minutes', 'storage_gb_days', 'egress_gb'],
      note: 'Requires external compute provider selection and budget approval.',
    },
    {
      id: 'external_gpu',
      name: 'Metered GPU Compute',
      environmentKind: 'gpu_compute',
      configured: false,
      status: 'unconfigured',
      accessProtocol: 'job_api',
      isolationModel: 'Isolated GPU job runner with strict hard cap and auto-termination.',
      meteringDimensions: ['gpu_minutes', 'storage_gb_days', 'egress_gb'],
      note: 'Requires separate GPU pricing policy, quota caps, and provider approval.',
    },
    {
      id: 'windows_licensed',
      name: 'Windows Remote Workstation',
      environmentKind: 'windows_workstation',
      configured: false,
      status: 'deferred_licensing',
      accessProtocol: 'https_guacamole',
      isolationModel: 'Dedicated licensed VM per user.',
      meteringDimensions: ['cpu_minutes', 'ram_gb_minutes', 'storage_gb_days', 'egress_gb'],
      note: 'Deferred until commercial Windows licensing and cost controls are approved.',
    },
  ];
}
