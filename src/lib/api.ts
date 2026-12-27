import type {
  AccountScope,
  AppSettings,
  AuditLogEntry,
  AuthUser,
  BankFeeSource,
  DashboardSummary,
  FrozenChannel,
  FrozenCurrency,
  FrozenTransaction,
  FrozenTxKind,
  IncomingTransaction,
  LoginLogEntry,
  OutgoingTransaction,
  ProfitCollection,
  ProfitMethod,
  RecipientRecord,
  ReconciliationAdjustment,
  SavingsAutoMode,
  SavingsAutoSchedule,
  SavingsBox,
  SavingsBoxCategory,
  SavingsMovement,
  SavingsMovementType,
  SavingsSourceType,
  TransferChannel,
  WalletBankLimitCard,
  WalletBankLimitUnit,
  WalletBankTrackingMode,
  WalletRecord,
  WalletType,
} from '../shared/types.ts';
import type { PermissionKey } from '../shared/permissions.ts';
import { firestoreApi } from './firestoreAccounting.ts';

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

export const api = {
  authStatus: () => firestoreApi.authStatus(),
  bootstrapAdmin: (body: { username: string; fullName: string; password: string }) =>
    firestoreApi.bootstrapAdmin(body),
  login: (username: string, password: string) => firestoreApi.login(username, password),
  me: () => firestoreApi.me(),
  updateOwnProfile: (fullName: string) => firestoreApi.updateOwnProfile(fullName),
  changePassword: (currentPassword: string, newPassword: string) =>
    firestoreApi.changePassword(currentPassword, newPassword),
  logout: () => firestoreApi.logout(),

  dashboard: (): Promise<{
    summary: DashboardSummary;
    canViewProfitTotals: boolean;
    settings: AppSettings;
    wallets: WalletRecord[];
  }> => firestoreApi.dashboard(activeWorkspaceId),
  getSettings: (): Promise<{ settings: AppSettings }> => firestoreApi.getSettings(),
  updateSettings: (body: { defaultProfitPercentThousandths?: number; dualApprovalEnabled?: boolean }) =>
    firestoreApi.updateSettings(body),

  listIncoming: (): Promise<{ transactions: IncomingTransaction[] }> =>
    firestoreApi.listIncoming(activeWorkspaceId),
  createIncoming: (body: {
    idempotencyKey: string;
    amountPiasters: number;
    txDateCairo?: string;
    channel: TransferChannel;
    senderName?: string;
    senderPhone?: string;
    walletId: number;
    limitWalletNumber?: string;
    referenceNumber?: string;
    attachmentData?: string | null;
    notes?: string;
    profitMethod: ProfitMethod;
    profitPercentThousandths?: number | null;
    profitFixedPiasters?: number | null;
    bankFeePiasters?: number;
    noProfitReason?: string | null;
    approveImmediately: boolean;
  }) => firestoreApi.createIncoming(activeWorkspaceId, body),
  updateIncomingPending: (
    id: number,
    body: {
      amountPiasters: number;
      txDateCairo: string;
      channel: TransferChannel;
      senderName?: string;
      senderPhone?: string;
      walletId: number;
      limitWalletNumber?: string;
      referenceNumber?: string;
      notes?: string;
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      bankFeePiasters?: number;
      noProfitReason?: string | null;
    }
  ) => firestoreApi.updateIncomingPending(activeWorkspaceId, id, body),
  approveIncoming: (id: number) => firestoreApi.approveIncoming(activeWorkspaceId, id),
  getIncomingSavingsStatus: (id: number) => firestoreApi.getIncomingSavingsStatus(activeWorkspaceId, id),
  distributeIncomingProfitToSavings: (id: number) =>
    firestoreApi.distributeIncomingProfitToSavings(activeWorkspaceId, id),
  deleteIncomingPending: (id: number) => firestoreApi.deleteIncomingPending(activeWorkspaceId, id),
  deleteIncomingApproved: (id: number, reason?: string) =>
    firestoreApi.deleteIncomingApproved(activeWorkspaceId, id, reason),
  editIncomingProfit: (
    id: number,
    body: {
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      noProfitReason?: string | null;
      reason: string;
    }
  ) => firestoreApi.editIncomingProfit(activeWorkspaceId, id, body),
  updateIncomingLimitWallet: (
    id: number,
    body: { limitWalletNumber: string; channel?: TransferChannel }
  ) => firestoreApi.updateIncomingLimitWallet(activeWorkspaceId, id, body),
  reverseIncoming: (id: number, reason: string) =>
    firestoreApi.reverseIncoming(activeWorkspaceId, id, reason),

  listOutgoing: (): Promise<{ transactions: OutgoingTransaction[] }> =>
    firestoreApi.listOutgoing(activeWorkspaceId),
  createOutgoing: (body: {
    idempotencyKey: string;
    amountPiasters: number;
    bankFeePiasters?: number;
    bankFeeSource?: BankFeeSource;
    txDateCairo?: string;
    recipientName: string;
    recipientPhone?: string;
    channel: TransferChannel;
    walletId: number;
    limitWalletNumber?: string;
    referenceNumber?: string;
    attachmentData?: string | null;
    notes?: string;
    approveImmediately: boolean;
  }) => firestoreApi.createOutgoing(activeWorkspaceId, body),
  approveOutgoing: (id: number) => firestoreApi.approveOutgoing(activeWorkspaceId, id),
  editOutgoingBankFee: (
    id: number,
    body: {
      bankFeePiasters: number;
      bankFeeSource: BankFeeSource;
      reason?: string;
    }
  ) => firestoreApi.editOutgoingBankFee(activeWorkspaceId, id, body),
  updateOutgoingLimitWallet: (
    id: number,
    body: { limitWalletNumber: string; channel?: TransferChannel }
  ) => firestoreApi.updateOutgoingLimitWallet(activeWorkspaceId, id, body),
  reverseOutgoing: (id: number, reason: string) =>
    firestoreApi.reverseOutgoing(activeWorkspaceId, id, reason),
  createInternalTransfer: (body: {
    idempotencyKey?: string;
    amountPiasters: number;
    bankFeePiasters?: number;
    txDateCairo?: string;
    toTxDateCairo?: string;
    fromWalletId: number;
    fromChannel: TransferChannel;
    fromWalletNumber?: string;
    toWalletId: number;
    toChannel: TransferChannel;
    toWalletNumber?: string;
    notes?: string;
  }) => firestoreApi.createInternalTransfer(activeWorkspaceId, body),
  reverseInternalTransfer: (refCode: string, reason: string) =>
    firestoreApi.reverseInternalTransfer(activeWorkspaceId, refCode, reason),

  listProfits: (): Promise<{
    summary: DashboardSummary;
    incoming: IncomingTransaction[];
    outgoing: OutgoingTransaction[];
    collections: ProfitCollection[];
    canViewTotals: boolean;
  }> => firestoreApi.listProfits(activeWorkspaceId),
  collectProfit: (body: {
    idempotencyKey: string;
    amountPiasters: number;
    walletId: number;
    collectionMethod: string;
    referenceNumber?: string;
    notes?: string;
    collectedAtCairo?: string;
  }) => firestoreApi.collectProfit(activeWorkspaceId, body),
  updateProfitCollection: (
    id: number,
    body: {
      amountPiasters: number;
      walletId: number;
      collectionMethod: string;
      referenceNumber?: string;
      notes?: string;
      collectedAtCairo: string;
      reason?: string;
    }
  ) => firestoreApi.updateProfitCollection(activeWorkspaceId, id, body),
  deleteProfitCollection: (id: number, reason?: string) =>
    firestoreApi.deleteProfitCollection(activeWorkspaceId, id, reason),

  listSavings: (): Promise<{ boxes: SavingsBox[]; movements: SavingsMovement[] }> =>
    firestoreApi.listSavings(activeWorkspaceId),
  createSavingsBox: (body: {
    name: string;
    category: SavingsBoxCategory;
    targetAmountPiasters: number;
    targetDate?: string;
    monthlyPlanPiasters?: number;
    autoPercentThousandths?: number;
    autoMode?: SavingsAutoMode;
    autoFixedPiasters?: number;
    autoSchedule?: SavingsAutoSchedule;
    autoEnabled?: boolean;
    applyRetroactively?: boolean;
    isLocked?: boolean;
    notes?: string;
  }) => firestoreApi.createSavingsBox(activeWorkspaceId, body),
  updateSavingsBox: (
    id: number,
    body: {
      name?: string;
      category?: SavingsBoxCategory;
      targetAmountPiasters?: number;
      targetDate?: string;
      monthlyPlanPiasters?: number;
      autoPercentThousandths?: number;
      autoMode?: SavingsAutoMode;
      autoFixedPiasters?: number;
      autoSchedule?: SavingsAutoSchedule;
      autoEnabled?: boolean;
      applyRetroactively?: boolean;
      isLocked?: boolean;
      notes?: string;
      isActive?: boolean;
    }
  ) => firestoreApi.updateSavingsBox(activeWorkspaceId, id, body),
  applyRetroactiveSavings: (boxId: number) =>
    firestoreApi.applyRetroactiveSavings(activeWorkspaceId, boxId),
  syncScheduledSavings: () =>
    firestoreApi.syncScheduledSavings(activeWorkspaceId),
  deleteSavingsBox: (id: number, deleteMovements = false) =>
    firestoreApi.deleteSavingsBox(activeWorkspaceId, id, deleteMovements),
  createSavingsMovement: (body: {
    boxId: number;
    type: SavingsMovementType;
    sourceType: SavingsSourceType;
    walletId?: number | null;
    amountPiasters: number;
    movementDateCairo?: string;
    notes?: string;
    deductFromProfit?: boolean;
  }) => firestoreApi.createSavingsMovement(activeWorkspaceId, body),
  updateSavingsMovement: (
    id: number,
    body: {
      boxId?: number;
      type?: SavingsMovementType;
      sourceType?: SavingsSourceType;
      walletId?: number | null;
      amountPiasters: number;
      movementDateCairo: string;
      notes?: string;
      deductFromProfit?: boolean;
    }
  ) => firestoreApi.updateSavingsMovement(activeWorkspaceId, id, body),
  deleteSavingsMovement: (id: number) =>
    firestoreApi.deleteSavingsMovement(activeWorkspaceId, id),
  transferBetweenSavingsBoxes: (body: {
    fromBoxId: number;
    toBoxId: number;
    amountPiasters: number;
    movementDateCairo?: string;
    notes?: string;
  }) => firestoreApi.transferBetweenSavingsBoxes(activeWorkspaceId, body),

  listWallets: (): Promise<{ wallets: WalletRecord[] }> => firestoreApi.listWallets(activeWorkspaceId),
  createWallet: (body: {
    name: string;
    walletType: WalletType;
    bankOrNetwork: string;
    ownerName: string;
    accountIdentifier: string;
    openingBalancePiasters: number;
  }) => firestoreApi.createWallet(activeWorkspaceId, body),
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
  ) => firestoreApi.updateWallet(activeWorkspaceId, id, body),
  deleteWallet: (id: number): Promise<{ ok: boolean }> =>
    firestoreApi.deleteWallet(activeWorkspaceId, id),

  listWalletBankLimits: (): Promise<{ cards: WalletBankLimitCard[] }> =>
    firestoreApi.listWalletBankLimits(activeWorkspaceId),
  createWalletBankLimit: (body: {
    name: string;
    channel: TransferChannel;
    accountNumber?: string;
    unit: WalletBankLimitUnit;
    dailyLimitPiasters: number;
    monthlyLimitPiasters: number;
    dailyRemainingPiasters: number;
    monthlyRemainingPiasters: number;
    trackingMode: WalletBankTrackingMode;
    sortOrder?: number;
  }) => firestoreApi.createWalletBankLimit(activeWorkspaceId, body),
  updateWalletBankLimit: (
    id: string,
    body: {
      name?: string;
      channel?: TransferChannel;
      accountNumber?: string;
      unit?: WalletBankLimitUnit;
      dailyLimitPiasters?: number;
      monthlyLimitPiasters?: number;
      dailyRemainingPiasters?: number;
      monthlyRemainingPiasters?: number;
      trackingMode?: WalletBankTrackingMode;
      sortOrder?: number;
    }
  ) => firestoreApi.updateWalletBankLimit(activeWorkspaceId, id, body),
  deleteWalletBankLimit: (id: string): Promise<{ ok: boolean }> =>
    firestoreApi.deleteWalletBankLimit(activeWorkspaceId, id),

  listFrozenTransactions: (): Promise<{ transactions: FrozenTransaction[] }> =>
    firestoreApi.listFrozenTransactions(activeWorkspaceId),
  createFrozenTransaction: (body: {
    kind: FrozenTxKind;
    channel: FrozenChannel;
    currency: FrozenCurrency;
    accountLabel?: string;
    partyName?: string;
    amountCents: number;
    feePercentThousandths?: number;
    feeCents?: number;
    toChannel?: FrozenChannel | null;
    toCurrency?: FrozenCurrency | null;
    toAccountLabel?: string;
    toAmountCents?: number | null;
    exchangeRateText?: string;
    txDateCairo?: string;
    referenceNumber?: string;
    notes?: string;
  }) => firestoreApi.createFrozenTransaction(activeWorkspaceId, body),
  updateFrozenTransaction: (
    id: string,
    body: {
      channel?: FrozenChannel;
      currency?: FrozenCurrency;
      accountLabel?: string;
      partyName?: string;
      amountCents?: number;
      feePercentThousandths?: number;
      feeCents?: number;
      toChannel?: FrozenChannel | null;
      toCurrency?: FrozenCurrency | null;
      toAccountLabel?: string;
      toAmountCents?: number | null;
      exchangeRateText?: string;
      txDateCairo?: string;
      referenceNumber?: string;
      notes?: string;
    }
  ) => firestoreApi.updateFrozenTransaction(activeWorkspaceId, id, body),
  deleteFrozenTransaction: (id: string): Promise<{ ok: boolean }> =>
    firestoreApi.deleteFrozenTransaction(activeWorkspaceId, id),

  listRecipients: (): Promise<{ recipients: RecipientRecord[] }> =>
    firestoreApi.listRecipients(activeWorkspaceId),
  createRecipient: (body: {
    name: string;
    phone: string;
    preferredChannel: TransferChannel;
    notes: string;
    role?: 'sender' | 'recipient' | 'both';
    defaultProfitMethod?: ProfitMethod | null;
    defaultProfitPercentThousandths?: number | null;
    defaultProfitFixedPiasters?: number | null;
  }) => firestoreApi.createRecipient(activeWorkspaceId, body),

  listAdjustments: (): Promise<{ adjustments: ReconciliationAdjustment[] }> =>
    firestoreApi.listAdjustments(activeWorkspaceId),
  createAdjustment: (body: {
    walletId: number;
    actualBalancePiasters: number;
    reason: string;
    approveImmediately: boolean;
  }) => firestoreApi.createAdjustment(activeWorkspaceId, body),
  approveAdjustment: (id: number) => firestoreApi.approveAdjustment(activeWorkspaceId, id),

  listAuditLogs: (): Promise<{ logs: AuditLogEntry[] }> =>
    firestoreApi.listAuditLogs(activeWorkspaceId),
  listLoginLogs: (): Promise<{
    logs: LoginLogEntry[];
    canViewAll: boolean;
    workspaces: { id: number; label: string }[];
  }> => firestoreApi.listLoginLogs(activeWorkspaceId),

  listUsers: (): Promise<{
    users: (AuthUser & {
      branchStats?: {
        walletCount: number;
        bookBalancePiasters: number;
        netBalanceAfterProfitPiasters: number;
        incomingPiasters: number;
        outgoingPiasters: number;
      };
    })[];
  }> => firestoreApi.listUsers(),
  createUser: (body: {
    username: string;
    fullName: string;
    contactInfo: string;
    password: string;
    mustChangePassword: boolean;
    accountScope: AccountScope;
    permissions: PermissionKey[];
  }) => firestoreApi.createUser(body),
  updateUserPermissions: (id: number, permissions: PermissionKey[]) =>
    firestoreApi.updateUserPermissions(id, permissions),
  updateUserStatus: (id: number, isActive: boolean) =>
    firestoreApi.updateUserStatus(id, isActive),
  updateUserProfile: (id: number, body: { fullName: string; contactInfo: string }) =>
    firestoreApi.updateUserProfile(id, body),
  setUserMustChangePassword: (id: number, mustChangePassword: boolean) =>
    firestoreApi.setUserMustChangePassword(id, mustChangePassword),
  deleteUser: (id: number, deleteBranchData = false) =>
    firestoreApi.deleteUser(id, deleteBranchData),
  resetUserPassword: (id: number, newPassword: string) =>
    firestoreApi.resetUserPassword(id, newPassword),

  exportBackup: () => firestoreApi.exportBackup(activeWorkspaceId),
  testRestoreBackup: (backup: any) => firestoreApi.testRestoreBackup(backup),
  restoreBackup: (backup: any) => firestoreApi.restoreBackup(activeWorkspaceId, backup),
};
