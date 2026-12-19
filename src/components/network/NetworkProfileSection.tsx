import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../app/AuthContext';
import { Button } from '../ui/Button';
import type { NetworkMatchExplanation } from '../../lib/ecoNetwork';

interface NetworkProfileResponse {
  networkProfile: {
    technicalInterests: string[];
    personalInterests: string[];
    currentExplorations: string;
    projectsToBuild: string;
    technologiesToLearn: string[];
    topicsToDiscuss: string[];
    canHelpWith: string[];
    needsHelpWith: string[];
    networkingGoals: string[];
    networkingModes: string[];
    presenceStatus: string;
    collaborationPreferences: {
      workingStyle: string;
      preferredTimezone: string;
      availabilityHours: string;
    };
  };
  relationship: {
    connectionStatus: string;
    connectionId: string | null;
    direction: string | null;
    following: boolean;
    mutualConnections: number;
    sharedCommunities: string[];
    canMessage: { allowed: boolean; reason?: string };
  } | null;
  match: NetworkMatchExplanation | null;
}

export function NetworkProfileSection({ username, displayName }: { username: string; displayName: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<NetworkProfileResponse | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = () => {
    apiRequest<NetworkProfileResponse>(`/api/network/profiles/${username}`)
      .then(setData)
      .catch(() => setData(null));
  };

  useEffect(() => {
    load();
  }, [username]);

  if (!data) return null;
  const np = data.networkProfile;
  const rel = data.relationship;
  const isOwn = user?.username === username;

  const handleConnect = async () => {
    setMsg(null);
    try {
      await apiRequest('/api/network/connections/request', {
        method: 'POST',
        body: JSON.stringify({
          username,
          introMessage: data.match?.icebreakers[0]?.text ?? '',
          context: `From @${username}'s Draftwork profile`,
        }),
      });
      setMsg(`Connection request sent to ${displayName}.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not send request.');
    }
  };

  const handleFollow = async () => {
    setMsg(null);
    try {
      const res = await apiRequest<{ following: boolean }>(`/api/network/follow/${username}`, { method: 'POST' });
      setMsg(res.following ? `Following @${username}.` : `Unfollowed @${username}.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not update follow.');
    }
  };

  const handleMessage = async () => {
    setMsg(null);
    try {
      const res = await apiRequest<{ conversation: { id: string } }>('/api/network/conversations', {
        method: 'POST',
        body: JSON.stringify({ kind: 'direct', participantUsernames: [username] }),
      });
      navigate(`/network?tab=messages&conv=${res.conversation.id}`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Messaging is restricted for this profile.');
    }
  };

  return (
    <section className="border border-line bg-surface rounded-lg p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-line">
        <div>
          <h2 className="text-base font-semibold text-ink">Networking &amp; explorations</h2>
          <p className="text-xs font-mono text-ink-muted mt-0.5">
            Presence: {np.presenceStatus} · {np.collaborationPreferences.preferredTimezone} · {np.collaborationPreferences.workingStyle.replace('_', ' ')}
          </p>
        </div>
        {user && !isOwn ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={rel?.connectionStatus === 'accepted' ? 'secondary' : 'primary'}
              disabled={rel?.connectionStatus === 'accepted' || rel?.connectionStatus === 'pending'}
              onClick={handleConnect}
            >
              {rel?.connectionStatus === 'accepted' ? 'Connected' : rel?.connectionStatus === 'pending' ? 'Request pending' : 'Connect'}
            </Button>
            <Button size="sm" variant="secondary" onClick={handleFollow}>
              {rel?.following ? 'Following' : 'Follow'}
            </Button>
            <Button size="sm" variant="secondary" onClick={handleMessage} disabled={rel ? !rel.canMessage.allowed : false} title={rel?.canMessage.reason}>
              Message
            </Button>
          </div>
        ) : isOwn ? (
          <Link to="/network?tab=preferences" className="text-xs text-accent hover:underline">
            Edit networking preferences
          </Link>
        ) : null}
      </div>

      {msg ? <p role="status" className="text-xs font-mono text-ink-secondary">{msg}</p> : null}

      {np.currentExplorations ? (
        <div className="space-y-1">
          <p className="text-xs font-semibold text-ink">Currently exploring</p>
          <p className="text-sm text-ink-secondary leading-relaxed">{np.currentExplorations}</p>
        </div>
      ) : null}

      {np.projectsToBuild ? (
        <div className="space-y-1">
          <p className="text-xs font-semibold text-ink">Projects they want to build</p>
          <p className="text-sm text-ink-secondary">{np.projectsToBuild}</p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        {np.technicalInterests.length > 0 ? (
          <div>
            <p className="font-semibold text-ink mb-1.5">Technical interests</p>
            <div className="flex flex-wrap gap-1.5 font-mono">
              {np.technicalInterests.map((t) => (
                <span key={t} className="rounded border border-line bg-canvas-subtle px-2 py-0.5 text-ink-secondary">{t}</span>
              ))}
            </div>
          </div>
        ) : null}
        {np.personalInterests.length > 0 ? (
          <div>
            <p className="font-semibold text-ink mb-1.5">Creative &amp; personal interests</p>
            <div className="flex flex-wrap gap-1.5 font-mono">
              {np.personalInterests.map((t) => (
                <span key={t} className="rounded border border-line px-2 py-0.5 text-ink-muted">{t}</span>
              ))}
            </div>
          </div>
        ) : null}
        {np.canHelpWith.length > 0 ? (
          <div>
            <p className="font-semibold text-ink mb-1">Can help with</p>
            <p className="text-ink-secondary font-mono">{np.canHelpWith.join(' · ')}</p>
          </div>
        ) : null}
        {np.needsHelpWith.length > 0 ? (
          <div>
            <p className="font-semibold text-ink mb-1">Looking for help with</p>
            <p className="text-ink-secondary font-mono">{np.needsHelpWith.join(' · ')}</p>
          </div>
        ) : null}
      </div>

      {rel && !isOwn ? (
        <div className="pt-3 border-t border-line flex flex-wrap gap-4 text-xs font-mono text-ink-muted">
          <span>{rel.mutualConnections} mutual connections</span>
          {rel.sharedCommunities.length > 0 ? <span>Shared Spaces: {rel.sharedCommunities.join(', ')}</span> : null}
          {!rel.canMessage.allowed && rel.canMessage.reason ? <span>{rel.canMessage.reason}</span> : null}
        </div>
      ) : null}

      {data.match && data.match.reasons.length > 0 ? (
        <div className="rounded-md border border-line bg-canvas-subtle p-3 text-xs space-y-1">
          <p className="font-semibold text-ink">Shared match signals</p>
          <p className="text-ink-secondary">{data.match.reasons.slice(0, 3).join(' ')}</p>
        </div>
      ) : null}
    </section>
  );
}
