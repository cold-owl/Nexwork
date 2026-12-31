import { useEffect, useId, useMemo, useRef } from 'react';
import { CheckCircle2, ExternalLink, PauseCircle, PlayCircle, AlertTriangle, X } from 'lucide-react';
import { sanitizeExternalUrl } from '../../lib/security/safeExternalUrl';
import { VIDEO_EVIDENCE_LIMITATION_NOTE } from '../../lib/academySession';
import type { ServerVideoEvidenceSnapshot } from '../../lib/academySessionController';
import {
  YOUTUBE_EMBED_ORIGIN,
  buildSafeYoutubePlayerUrl,
  formatDurationSeconds,
  parseYoutubePlayerMessage,
  type ParsedYoutubeMessage,
  type VideoTrackerSnapshot,
} from '../../lib/academyVideoTracker';

export interface AcademyVideoPlayerProps {
  video: {
    videoId: string;
    title: string;
    channelTitle: string;
    url: string;
    embedUrl: string;
    durationSeconds?: number | null;
    durationVerified?: boolean;
  };
  trackerSnapshot: VideoTrackerSnapshot;
  serverSnapshot: ServerVideoEvidenceSnapshot | null;
  lessonVideoCompleted: boolean;
  signedIn: boolean;
  lessonSelected: boolean;
  onPlayerMessage: (msg: ParsedYoutubeMessage) => void;
  onClose: () => void;
}

const STATE_LABEL: Readonly<Record<VideoTrackerSnapshot['playerState'], string>> = {
  idle: 'Loading player',
  ready: 'Ready',
  playing: 'Playing',
  paused: 'Paused',
  buffering: 'Buffering',
  ended: 'Ended',
  error: 'Playback error',
};

/**
 * Privacy-enhanced YouTube player using the official YouTube IFrame postMessage API.
 * Strictly preserves Content-Security-Policy (`script-src 'self'`) by avoiding external
 * script injection and verifying `event.origin === 'https://www.youtube-nocookie.com'`
 * plus `event.source === iframe.contentWindow` on every message.
 */
export function AcademyVideoPlayer({
  video,
  trackerSnapshot,
  serverSnapshot,
  lessonVideoCompleted,
  signedIn,
  lessonSelected,
  onPlayerMessage,
  onClose,
}: AcademyVideoPlayerProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const rawWidgetId = useId();
  const widgetId = useMemo(() => `yt_${rawWidgetId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [rawWidgetId]);
  const onMessageRef = useRef(onPlayerMessage);
  onMessageRef.current = onPlayerMessage;

  const safePlayerUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : null;
    return buildSafeYoutubePlayerUrl(video.embedUrl, origin, widgetId);
  }, [video.embedUrl, widgetId]);

  const safeVideoUrl = useMemo(() => sanitizeExternalUrl(video.url), [video.url]);

  const registerListeners = () => {
    const frameWindow = iframeRef.current?.contentWindow;
    if (!frameWindow) return;
    const send = (payload: Record<string, unknown>) => {
      try {
        frameWindow.postMessage(JSON.stringify(payload), YOUTUBE_EMBED_ORIGIN);
      } catch {
        // Frame may have unmounted or navigated away.
      }
    };
    send({ event: 'listening', id: widgetId, channel: 'widget' });
    send({ event: 'command', func: 'addEventListener', args: ['onReady'], id: widgetId, channel: 'widget' });
    send({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: widgetId, channel: 'widget' });
    send({ event: 'command', func: 'addEventListener', args: ['onError'], id: widgetId, channel: 'widget' });
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Strict origin & source verification: only accept messages from our YouTube nocookie iframe.
      if (event.origin !== YOUTUBE_EMBED_ORIGIN) return;
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const parsed = parseYoutubePlayerMessage(event.data);
      if (!parsed) return;
      onMessageRef.current(parsed);
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const serverForThisVideo = serverSnapshot && serverSnapshot.videoId === video.videoId ? serverSnapshot : null;
  const authoritativeDuration = serverForThisVideo?.videoDurationVerified
    ? serverForThisVideo.videoDurationSeconds
    : video.durationVerified
      ? (video.durationSeconds ?? null)
      : null;
  const isDurationVerified = Boolean(
    serverForThisVideo ? serverForThisVideo.videoDurationVerified : video.durationVerified && authoritativeDuration,
  );
  const serverWatched = serverForThisVideo ? serverForThisVideo.videoWatchedSeconds : 0;
  const requiredSeconds = isDurationVerified && authoritativeDuration ? Math.ceil(authoritativeDuration * 0.8) : null;
  const serverEvidenceMet = Boolean(serverForThisVideo?.videoEvidenceMet);
  const progressPct =
    isDurationVerified && authoritativeDuration && authoritativeDuration > 0
      ? Math.min(100, Math.round((serverWatched / authoritativeDuration) * 100))
      : null;

  return (
    <div className="space-y-3 border-b border-line pb-5" data-video-id={video.videoId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-accent">
            Now Screening
          </p>
          <h4 className="mt-0.5 text-sm font-bold text-ink">{video.title}</h4>
          <p className="text-[11px] text-ink-muted">{video.channelTitle}</p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {safeVideoUrl && (
            <a
              href={safeVideoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[32px] items-center gap-1 text-xs font-semibold text-accent hover:underline"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open on YouTube
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[32px] items-center gap-1 border-b border-transparent hover:border-ink text-xs font-semibold text-ink-secondary hover:text-ink cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
            Close player
          </button>
        </div>
      </div>

      {/* Recessed Proscenium Screening Aperture */}
      {safePlayerUrl ? (
        <div className="p-2 bg-[#2a2335] border-y-4 border-x-8 border-[#8c6745]/75">
          <div className="aspect-video w-full overflow-hidden bg-black">
            <iframe
              ref={iframeRef}
              key={video.videoId}
              title={video.title}
              src={safePlayerUrl}
              onLoad={registerListeners}
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              className="h-full w-full"
            />
          </div>
        </div>
      ) : (
        <p role="alert" className="border-l-[3px] border-danger bg-danger/10 px-3 py-2 text-xs text-ink">
          This video URL did not pass embed safety validation and cannot be embedded.
        </p>
      )}

      {trackerSnapshot.playerState === 'error' && trackerSnapshot.errorMessage && (
        <div role="alert" className="flex flex-wrap items-start gap-2 border-l-[3px] border-danger bg-danger/10 px-3 py-2 text-xs text-ink">
          <AlertTriangle className="h-4 w-4 shrink-0 text-danger mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">{trackerSnapshot.errorMessage}</p>
            {safeVideoUrl && (
              <a href={safeVideoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-accent hover:underline">
                <ExternalLink className="h-3 w-3" /> Watch directly on YouTube
              </a>
            )}
          </div>
        </div>
      )}

      {/* Honest Server-Verified Video Progress Strip */}
      <div className="space-y-2 border-t border-line pt-3 text-xs" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            {trackerSnapshot.playerState === 'playing' ? (
              <PlayCircle className="h-3.5 w-3.5 text-accent" />
            ) : trackerSnapshot.playerState === 'paused' || trackerSnapshot.playerState === 'ended' ? (
              <PauseCircle className="h-3.5 w-3.5 text-ink-muted" />
            ) : serverEvidenceMet || lessonVideoCompleted ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-ok" />
            ) : (
              <PlayCircle className="h-3.5 w-3.5 text-ink-muted" />
            )}
            <span>{STATE_LABEL[trackerSnapshot.playerState]}</span>
            <span className="font-mono text-[11px] font-normal text-ink-muted">
              · {formatDurationSeconds(trackerSnapshot.uniqueWatchedSeconds)} unique played
              {isDurationVerified && authoritativeDuration ? ` · ${formatDurationSeconds(serverWatched)} / ${formatDurationSeconds(authoritativeDuration)} server-verified (${progressPct}%)` : ''}
            </span>
          </span>

          {serverEvidenceMet || lessonVideoCompleted ? (
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-ok">
              {serverEvidenceMet ? 'Video evidence verified' : 'Lesson video previously verified'}
            </span>
          ) : isDurationVerified ? (
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-accent">
              Requires {requiredSeconds ? formatDurationSeconds(requiredSeconds) : '80%'} continuous playback
            </span>
          ) : (
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-amber">
              Unverified duration
            </span>
          )}
        </div>

        {isDurationVerified && progressPct !== null && (
          <div className="h-1.5 w-full bg-line overflow-hidden" role="progressbar" aria-label="Server-verified video playback progress" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
            <div
              className={`h-full transition-all duration-300 ${serverEvidenceMet ? 'bg-ok' : 'bg-accent'}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}

        <p className="text-[11px] text-ink-muted leading-relaxed">
          {!signedIn || !lessonSelected
            ? 'Sign in with an active unlocked lesson selected to record server-verified video progress.'
            : !isDurationVerified
              ? 'Server-verified YouTube duration metadata is unavailable for this video, so completion evidence cannot be awarded.'
              : trackerSnapshot.seekDetected
                ? 'Skipped segments were detected and are not counted toward completion. ' + VIDEO_EVIDENCE_LIMITATION_NOTE
                : VIDEO_EVIDENCE_LIMITATION_NOTE}
        </p>
      </div>
    </div>
  );
}
