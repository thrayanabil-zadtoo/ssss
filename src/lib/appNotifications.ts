import {
  isChatSoundEnabled,
  playChatBellChime,
  setChatSoundEnabled,
} from './firestoreChat.ts';

export type NotificationPermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

export interface AppNotificationsState {
  supported: boolean;
  permission: NotificationPermissionState;
  enabled: boolean;
  soundEnabled: boolean;
  promptDismissed: boolean;
  isStandalone: boolean;
  isIOS: boolean;
  isAndroid: boolean;
}

export interface AppNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  silent?: boolean;
}

const PREF_ENABLED_KEY = 'tahweelat_system_notifications_v1';
const PREF_DISMISSED_KEY = 'tahweelat_system_notifications_prompt_dismissed_v1';
export const NOTIFICATIONS_CHANGED_EVENT = 'tahweelat-notifications-changed';

export function detectStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function detectIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  const ios =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios && !(window as unknown as { MSStream?: unknown }).MSStream;
}

export function detectAndroidDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return /Android/i.test(window.navigator.userAgent);
}

export function isNotificationApiSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getBrowserNotificationPermission(): NotificationPermissionState {
  if (!isNotificationApiSupported()) return 'unsupported';
  const p = window.Notification.permission;
  if (p === 'granted' || p === 'denied' || p === 'default') return p;
  return 'default';
}

export function readNotificationsEnabledPref(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PREF_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function readNotificationsPromptDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PREF_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function emitNotificationsChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED_EVENT));
}

export function getAppNotificationsState(): AppNotificationsState {
  const supported = isNotificationApiSupported();
  const permission = getBrowserNotificationPermission();
  return {
    supported,
    permission,
    enabled: supported && permission === 'granted' && readNotificationsEnabledPref(),
    soundEnabled: isChatSoundEnabled(),
    promptDismissed: readNotificationsPromptDismissed(),
    isStandalone: detectStandaloneMode(),
    isIOS: detectIOSDevice(),
    isAndroid: detectAndroidDevice(),
  };
}

export function subscribeToAppNotificationsState(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (
      !e.key ||
      e.key === PREF_ENABLED_KEY ||
      e.key === PREF_DISMISSED_KEY ||
      e.key === 'tahweelat_chat_sound_v1'
    ) {
      cb();
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') cb();
  };
  window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, cb);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, cb);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export function setAppNotificationSoundEnabled(enabled: boolean): void {
  setChatSoundEnabled(enabled);
  emitNotificationsChanged();
  if (enabled) {
    window.setTimeout(() => playChatBellChime(), 40);
  }
}

export function dismissPostInstallNotificationPrompt(): void {
  try {
    window.localStorage.setItem(PREF_DISMISSED_KEY, '1');
  } catch {
    // ignore storage errors
  }
  emitNotificationsChanged();
}

export function disableAppNotifications(): void {
  try {
    window.localStorage.setItem(PREF_ENABLED_KEY, '0');
  } catch {
    // ignore storage errors
  }
  emitNotificationsChanged();
}

/**
 * Displays a native/system notification using ServiceWorkerRegistration.showNotification
 * (required on Android Chrome & installed PWAs), falling back to `new Notification` when needed.
 */
export async function showAppNotification(
  payload: AppNotificationPayload,
  options?: { forceWhenDisabled?: boolean }
): Promise<boolean> {
  if (!isNotificationApiSupported()) return false;
  if (window.Notification.permission !== 'granted') return false;
  if (!options?.forceWhenDisabled && !readNotificationsEnabledPref()) return false;

  const title = payload.title.trim() || 'اموال';
  const notifOptions: NotificationOptions = {
    body: payload.body.trim(),
    icon: '/amwal-icon-192.png',
    badge: '/amwal-favicon-48.png',
    dir: 'rtl',
    lang: 'ar',
    tag: payload.tag || 'amwal-alert',
    silent: Boolean(payload.silent ?? !isChatSoundEnabled()),
    data: { url: payload.url || '/' },
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, notifOptions);
        return true;
      }
    }
  } catch {
    // Fall back to window Notification below
  }

  try {
    const n = new window.Notification(title, notifOptions);
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restrictions
      }
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

export type EnableNotificationsResult =
  | { status: 'granted' }
  | { status: 'denied' }
  | { status: 'default' }
  | { status: 'unsupported' };

export type NotificationScope = 'admin' | 'chat_only';

/**
 * Must be invoked directly inside a user gesture handler (button click)
 * for Android Chrome and iOS Safari 16.4+ PWA compatibility.
 */
export async function requestAndEnableAppNotifications(
  scope: NotificationScope = 'chat_only'
): Promise<EnableNotificationsResult> {
  if (!isNotificationApiSupported()) {
    emitNotificationsChanged();
    return { status: 'unsupported' };
  }

  let permission: NotificationPermissionState = getBrowserNotificationPermission();
  if (permission === 'default') {
    try {
      const res = await window.Notification.requestPermission();
      permission = res === 'granted' || res === 'denied' || res === 'default' ? res : 'default';
    } catch {
      permission = getBrowserNotificationPermission();
    }
  }

  if (permission === 'granted') {
    try {
      window.localStorage.setItem(PREF_ENABLED_KEY, '1');
      window.localStorage.setItem(PREF_DISMISSED_KEY, '1');
    } catch {
      // ignore storage errors
    }
    emitNotificationsChanged();
    playChatBellChime();
    const welcomeBody =
      scope === 'admin'
        ? 'ستصلك تنبيهات فورية للمحادثات، إضافة وارد، وإضافة صادر فقط.'
        : 'ستصلك تنبيهات فورية لإشعارات المحادثة فقط.';
    await showAppNotification(
      {
        title: 'تم تفعيل إشعارات اموال',
        body: welcomeBody,
        tag: 'amwal-notifications-enabled',
        url: '/',
      },
      { forceWhenDisabled: true }
    );
    return { status: 'granted' };
  }

  if (permission === 'denied') {
    try {
      window.localStorage.setItem(PREF_ENABLED_KEY, '0');
    } catch {
      // ignore storage errors
    }
    emitNotificationsChanged();
    return { status: 'denied' };
  }

  emitNotificationsChanged();
  return { status: 'default' };
}

export async function sendTestAppNotification(): Promise<boolean> {
  playChatBellChime();
  return showAppNotification(
    {
      title: 'إشعار تجريبي — اموال',
      body: 'إشعارات التطبيق تعمل بنجاح على هذا الجهاز.',
      tag: `amwal-test-${Date.now()}`,
      url: '/',
    },
    { forceWhenDisabled: false }
  );
}
