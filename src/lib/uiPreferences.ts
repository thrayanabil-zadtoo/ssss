export type AppTheme = 'light' | 'dark';

export type DashboardSectionId =
  | 'wallet_numbers'
  | 'daily_monthly_profit'
  | 'trend_chart'
  | 'kpi_grid'
  | 'savings_overview'
  | 'daily_close';

export interface DashboardSectionMeta {
  id: DashboardSectionId;
  label: string;
}

export const DASHBOARD_SECTIONS_DEFAULT: DashboardSectionMeta[] = [
  { id: 'daily_monthly_profit', label: 'الربح اليومي والشهري' },
  { id: 'wallet_numbers', label: 'أرصدة أرقام المحافظ' },
  { id: 'trend_chart', label: 'الرسم البياني للحركة والأرباح' },
  { id: 'kpi_grid', label: 'ملخص الإحصائيات والبطاقات' },
  { id: 'savings_overview', label: 'صناديق التوفير' },
  { id: 'daily_close', label: 'تقرير إقفال اليوم' },
];

export interface DashboardLayoutPrefs {
  order: DashboardSectionId[];
  hidden: DashboardSectionId[];
}

const DEFAULT_LAYOUT: DashboardLayoutPrefs = {
  order: DASHBOARD_SECTIONS_DEFAULT.map((s) => s.id),
  hidden: [],
};

const VALID_IDS = new Set<DashboardSectionId>(DASHBOARD_SECTIONS_DEFAULT.map((s) => s.id));

function scopeKey(prefix: string, userId?: number | string | null): string {
  const safeUser = userId !== undefined && userId !== null ? String(userId) : 'global';
  return `tahweelat_ui_${prefix}_${safeUser}`;
}

export function loadThemePref(userId?: number | string | null): AppTheme {
  try {
    const raw =
      localStorage.getItem(scopeKey('theme', userId)) ??
      localStorage.getItem('tahweelat_ui_theme_global');
    return raw === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveThemePref(theme: AppTheme, userId?: number | string | null): void {
  try {
    localStorage.setItem(scopeKey('theme', userId), theme);
    localStorage.setItem('tahweelat_ui_theme_global', theme);
  } catch {
    // ignore storage errors
  }
}

export function applyThemeToDom(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#0f172a' : '#ffffff');
  }
}

export function loadPrivacyPref(userId?: number | string | null): boolean {
  try {
    return localStorage.getItem(scopeKey('privacy', userId)) === '1';
  } catch {
    return false;
  }
}

export function savePrivacyPref(hidden: boolean, userId?: number | string | null): void {
  try {
    localStorage.setItem(scopeKey('privacy', userId), hidden ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function applyPrivacyToDom(hidden: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('privacy-hidden', hidden);
}

export function loadDashboardLayout(userId?: number | string | null): DashboardLayoutPrefs {
  try {
    const raw = localStorage.getItem(scopeKey('dash_layout', userId));
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw);
    const savedOrder: DashboardSectionId[] = Array.isArray(parsed?.order)
      ? parsed.order.filter((id: unknown): id is DashboardSectionId => VALID_IDS.has(id as DashboardSectionId))
      : [];
    const seen = new Set(savedOrder);
    const mergedOrder = [...savedOrder];
    for (const def of DASHBOARD_SECTIONS_DEFAULT) {
      if (!seen.has(def.id)) mergedOrder.push(def.id);
    }
    const hidden: DashboardSectionId[] = Array.isArray(parsed?.hidden)
      ? parsed.hidden.filter((id: unknown): id is DashboardSectionId => VALID_IDS.has(id as DashboardSectionId))
      : [];
    return { order: mergedOrder, hidden };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function saveDashboardLayout(layout: DashboardLayoutPrefs, userId?: number | string | null): void {
  try {
    localStorage.setItem(scopeKey('dash_layout', userId), JSON.stringify(layout));
  } catch {
    // ignore storage errors
  }
}

export function recordExternalBackupDownload(workspaceId: number): void {
  try {
    localStorage.setItem(`tahweelat_last_ext_backup_ws_${workspaceId}`, String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

export function getLastExternalBackupDownloadMs(workspaceId: number): number | null {
  try {
    const raw = localStorage.getItem(`tahweelat_last_ext_backup_ws_${workspaceId}`);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function isBackupReminderDismissedForDate(workspaceId: number, todayCairo: string): boolean {
  try {
    return localStorage.getItem(`tahweelat_backup_rem_dismiss_ws_${workspaceId}`) === todayCairo;
  } catch {
    return false;
  }
}

export function dismissBackupReminderForDate(workspaceId: number, todayCairo: string): void {
  try {
    localStorage.setItem(`tahweelat_backup_rem_dismiss_ws_${workspaceId}`, todayCairo);
  } catch {
    // ignore storage errors
  }
}
