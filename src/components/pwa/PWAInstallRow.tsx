import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '../ui/Button';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

/**
 * Hairline settings datum row allowing users to install Draftwork as a standalone app.
 * Automatically hides when already running in standalone display mode.
 */
export function PWAInstallRow() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
    );
  });
  const [isIos] = useState(() => {
    if (typeof navigator === 'undefined') return false;
    return /iPad|iPhone|iPod/.test(navigator.userAgent) && !('MSStream' in window);
  });

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  if (installed) return null;

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstalled(true);
    }
    setDeferredPrompt(null);
  };

  if (!deferredPrompt && !isIos) return null;

  return (
    <div className="pt-4 border-t border-line flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs font-medium text-ink">Desktop &amp; mobile app</p>
        <p className="text-[11px] text-ink-muted mt-0.5">
          {deferredPrompt
            ? 'Install Draftwork locally for a dedicated window and faster shell startup.'
            : 'In Safari, open Share and choose “Add to Home Screen” to install Draftwork.'}
        </p>
      </div>
      {deferredPrompt ? (
        <Button size="sm" variant="secondary" onClick={handleInstall}>
          <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
          Install app
        </Button>
      ) : null}
    </div>
  );
}
