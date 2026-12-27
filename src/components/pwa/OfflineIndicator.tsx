import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

/**
 * Minimal offline banner shown strictly when the browser reports no network connection.
 * Matches Draftwork's hairline drafting aesthetic without pulsing indicators or SaaS pills.
 */
export function OfflineIndicator() {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (online) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 top-[44px] z-[55] border-b border-line bg-surface/95 backdrop-blur-sm px-4 py-1.5 text-xs text-ink flex items-center justify-center gap-2"
    >
      <WifiOff className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
      <span className="font-mono text-[11px] uppercase tracking-[0.12em]">
        Offline
      </span>
      <span className="text-ink-muted">
        Reconnect to sync projects, Academy progress, and workspace actions.
      </span>
    </div>
  );
}
