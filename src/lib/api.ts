import type {
  AppSettings,
  AuditLogEntry,
  AuthUser,
  DashboardSummary,
  IncomingTransaction,
  OutgoingTransaction,
  ProfitCollection,
  ProfitMethod,
  RecipientRecord,
  ReconciliationAdjustment,
  TransferChannel,
  WalletRecord,
  WalletType,
} from '../shared/types.ts';
import type { PermissionKey } from '../shared/permissions.ts';

let memoryToken: string | null = null;
let activeWorkspaceId: number | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  if (!token) activeWorkspaceId = null;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setActiveWorkspaceId(wsId: number | null): void {
  activeWorkspaceId = wsId;
}

export function getActiveWorkspaceId(): number | null {
  return activeWorkspaceId;
}

const API_BASE = ((import.meta as any).env?.VITE_API_BASE_URL || '').toString().trim().replace(/\/+$/, '');

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (memoryToken) {
    headers['Authorization'] = `Bearer ${memoryToken}`;
  }
  if (activeWorkspaceId && activeWorkspaceId > 0) {
    headers['X-Workspace-Id'] = String(activeWorkspaceId);
  }

  const targetUrl = API_BASE && url.startsWith('/') ? `${API_BASE}${url}` : url;
  const res = await fetch(targetUrl, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'حدث خطأ أثناء الاتصال بالخادم') as Error & {
      status?: number;
      mustChangePassword?: boolean;
    };
    err.status = res.status;
    err.mustChangePassword = Boolean(data.mustChangePassword);
    throw err;
  }
  return data as T;
}

export const api = {
  authStatus: () => request<{ needsBootstrap: boolean; defaultUsername: string }>('/api/auth/status'),
  bootstrapAdmin: (body: { username: string; fullName: string; password: string }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/bootstrap', { method: 'POST', body: JSON.stringify(body) }),
  login: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  me: () => request<{ user: AuthUser }>('/api/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ user: AuthUser }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  dashboard: () =>
    request<{ summary: DashboardSummary; canViewProfitTotals: boolean; settings: AppSettings; wallets: WalletRecord[] }>('/api/dashboard'),
  getSettings: () => request<{ settings: AppSettings }>('/api/settings'),
  updateSettings: (body: { defaultProfitPercentThousandths?: number; dualApprovalEnabled?: boolean }) =>
    request<{ settings: AppSettings }>('/api/settings', { method: 'PATCH', body: JSON.stringify(body) }),

  listIncoming: () => request<{ transactions: IncomingTransaction[] }>('/api/incoming'),
  createIncoming: (body: {
    idempotencyKey: string;
    amountPiasters: number;
    txDateCairo?: string;
    channel: TransferChannel;
    senderName?: string;
    senderPhone?: string;
    walletId: number;
    referenceNumber?: string;
    attachmentData?: string | null;
    notes?: string;
    profitMethod: ProfitMethod;
    profitPercentThousandths?: number | null;
    profitFixedPiasters?: number | null;
    noProfitReason?: string | null;
    approveImmediately: boolean;
  }) => request<{ transaction: IncomingTransaction }>('/api/incoming', { method: 'POST', body: JSON.stringify(body) }),
  updateIncomingPending: (
    id: number,
    body: {
      amountPiasters: number;
      txDateCairo: string;
      channel: TransferChannel;
      senderName?: string;
      senderPhone?: string;
      walletId: number;
      referenceNumber?: string;
      notes?: string;
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      noProfitReason?: string | null;
    }
  ) => request<{ transaction: IncomingTransaction }>(`/api/incoming/${id}/pending`, { method: 'PATCH', body: JSON.stringify(body) }),
  approveIncoming: (id: number) => request<{ transaction: IncomingTransaction }>(`/api/incoming/${id}/approve`, { method: 'POST' }),
  editIncomingProfit: (
    id: number,
    body: {
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      noProfitReason?: string | null;
      reason: string;
    }
  ) => request<{ transaction: IncomingTransaction }>(`/api/incoming/${id}/profit`, { method: 'POST', body: JSON.stringify(body) }),
  reverseIncoming: (id: number, reason: string) =>
    request<{ transaction: IncomingTransaction }>(`/api/incoming/${id}/reverse`, { method: 'POST', body: JSON.stringify({ reason }) }),

  listOutgoing: () => request<{ transactions: OutgoingTransaction[] }>('/api/outgoing'),
  createOutgoing: (body: {
    idempotencyKey: string;
    amountPiasters: number;
    txDateCairo?: string;
    recipientName: string;
    recipientPhone?: string;
    channel: TransferChannel;
    walletId: number;
    referenceNumber?: string;
    attachmentData?: string | null;
    notes?: string;
    approveImmediately: boolean;
  }) => request<{ transaction: OutgoingTransaction }>('/api/outgoing', { method: 'POST', body: JSON.stringify(body) }),
  approveOutgoing: (id: number) => request<{ transaction: OutgoingTransaction }>(`/api/outgoing/${id}/approve`, { method: 'POST' }),
  reverseOutgoing: (id: number, reason: string) =>
    request<{ transaction: OutgoingTransaction }>(`/api/outgoing/${id}/reverse`, { method: 'POST', body: JSON.stringify({ reason }) }),

  listProfits: () =>
    request<{
      summary: DashboardSummary;
      incoming: IncomingTransaction[];
      collections: ProfitCollection[];
      canViewTotals: boolean;
    }>('/api/profits'),
  collectProfit: (body: {
    idempotencyKey: string;
    amountPiasters: number;
    walletId: number;
    collectionMethod: string;
    referenceNumber?: string;
    notes?: string;
    collectedAtCairo?: string;
  }) => request<{ collection: ProfitCollection }>('/api/profits/collect', { method: 'POST', body: JSON.stringify(body) }),

  listWallets: () => request<{ wallets: WalletRecord[] }>('/api/wallets'),
  createWallet: (body: {
    name: string;
    walletType: WalletType;
    bankOrNetwork: string;
    ownerName: string;
    accountIdentifier: string;
    openingBalancePiasters: number;
  }) => request<{ wallet: WalletRecord }>('/api/wallets', { method: 'POST', body: JSON.stringify(body) }),
  updateWallet: (
    id: number,
    body: {
      name?: string;
      walletType?: WalletType;
      bankOrNetwork?: string;
      ownerName?: string;
      accountIdentifier?: string;
      openingBalancePiasters?: number;
      isActive?: boolean;
    }
  ) => request<{ wallet: WalletRecord }>(`/api/wallets/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),

  listRecipients: () => request<{ recipients: RecipientRecord[] }>('/api/recipients'),
  createRecipient: (body: { name: string; phone: string; preferredChannel: TransferChannel; notes: string }) =>
    request<{ recipient: RecipientRecord }>('/api/recipients', { method: 'POST', body: JSON.stringify(body) }),

  listAdjustments: () => request<{ adjustments: ReconciliationAdjustment[] }>('/api/adjustments'),
  createAdjustment: (body: { walletId: number; actualBalancePiasters: number; reason: string; approveImmediately: boolean }) =>
    request<{ adjustment: ReconciliationAdjustment }>('/api/adjustments', { method: 'POST', body: JSON.stringify(body) }),
  approveAdjustment: (id: number) => request<{ adjustment: ReconciliationAdjustment }>(`/api/adjustments/${id}/approve`, { method: 'POST' }),

  listAuditLogs: () => request<{ logs: AuditLogEntry[] }>('/api/audit-logs'),

  listUsers: () =>
    request<{
      users: (AuthUser & {
        branchStats?: {
          walletCount: number;
          bookBalancePiasters: number;
          incomingPiasters: number;
          outgoingPiasters: number;
        };
      })[];
    }>('/api/users'),
  createUser: (body: {
    username: string;
    fullName: string;
    contactInfo: string;
    password: string;
    mustChangePassword: boolean;
    accountScope: 'shared_main' | 'isolated_branch';
    permissions: PermissionKey[];
  }) => request<{ user: AuthUser }>('/api/users', { method: 'POST', body: JSON.stringify(body) }),
  updateUserPermissions: (id: number, permissions: PermissionKey[]) =>
    request<{ user: AuthUser }>(`/api/users/${id}/permissions`, { method: 'PATCH', body: JSON.stringify({ permissions }) }),
  updateUserStatus: (id: number, isActive: boolean) =>
    request<{ user: AuthUser }>(`/api/users/${id}/status`, { method: 'PATCH', body: JSON.stringify({ isActive }) }),
  resetUserPassword: (id: number, newPassword: string) =>
    request<{ ok: boolean }>(`/api/users/${id}/reset-password`, { method: 'POST', body: JSON.stringify({ newPassword }) }),

  exportBackup: () => request<{ backup: any }>('/api/backups/export'),
  testRestoreBackup: (backup: any) =>
    request<{ valid: boolean; checksumMatch: boolean; counts: Record<string, number> }>('/api/backups/test-restore', {
      method: 'POST',
      body: JSON.stringify({ backup }),
    }),
  restoreBackup: (backup: any) =>
    request<{ ok: boolean; token: string | null; user: AuthUser | null }>('/api/backups/restore', {
      method: 'POST',
      body: JSON.stringify({ backup }),
    }),
};
