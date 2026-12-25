import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

declare global {
  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
  }
}

let cachedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let cachedIsInstalled = false;
let listenersInitialized = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  for (const cb of subscribers) cb();
}

function checkStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function ensureGlobalListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;
  cachedIsInstalled = checkStandalone();

  window.addEventListener('beforeinstallprompt', (e: BeforeInstallPromptEvent) => {
    e.preventDefault();
    cachedDeferredPrompt = e;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    cachedIsInstalled = true;
    cachedDeferredPrompt = null;
    notifySubscribers();
  });

  const mq = window.matchMedia('(display-mode: standalone)');
  const onDisplayChange = (ev: MediaQueryListEvent) => {
    if (ev.matches) {
      cachedIsInstalled = true;
      cachedDeferredPrompt = null;
      notifySubscribers();
    }
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onDisplayChange);
  }
}

// Capture beforeinstallprompt as early as possible (before closed drawers mount)
ensureGlobalListeners();

export function usePWAInstall() {
  const [, setTick] = useState(0);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);

  useEffect(() => {
    ensureGlobalListeners();
    const forceUpdate = () => setTick((t) => t + 1);
    subscribers.add(forceUpdate);

    const ua = window.navigator.userAgent;
    const ios =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIOS(ios && !(window as unknown as { MSStream?: unknown }).MSStream);
    setIsAndroid(/Android/i.test(ua));

    // Sync standalone state in case it changed before mount
    const currentStandalone = checkStandalone();
    if (currentStandalone !== cachedIsInstalled) {
      cachedIsInstalled = currentStandalone;
      forceUpdate();
    }

    return () => {
      subscribers.delete(forceUpdate);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (!cachedDeferredPrompt) return false;
    const promptEvent = cachedDeferredPrompt;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      cachedDeferredPrompt = null;
      notifySubscribers();
      return true;
    }
    return false;
  }, []);

  return {
    isInstallable: Boolean(cachedDeferredPrompt),
    isInstalled: cachedIsInstalled,
    isIOS,
    isAndroid,
    promptInstall,
  };
}
