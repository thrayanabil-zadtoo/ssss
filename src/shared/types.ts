import type { PermissionKey } from './permissions.ts';

export type WalletType = 'instapay' | 'vodafone_cash' | 'orange_cash' | 'etisalat_cash' | 'bank_account' | 'usdt' | 'other';
export type TransferChannel = WalletType;
export type ProfitMethod = 'percentage' | 'fixed' | 'none';
export type BankFeeSource = 'balance' | 'profit';
export type TxStatus = 'approved' | 'pending';
export type AccountScope = 'shared_main' | 'isolated_branch';

export const CHANNEL_LABELS: Record<TransferChannel, string> = {
  instapay: 'إنستاباي (InstaPay)',
  vodafone_cash: 'فودافون كاش',
  orange_cash: 'أورنج كاش',
  etisalat_cash: 'اتصالات كاش',
  bank_account: 'حساب بنكي',
  usdt: 'عملات مشفرة (USDT)',
  other: 'وسيلة أخرى',
};

export const PROFIT_METHOD_LABELS: Record<ProfitMethod, string> = {
  percentage: 'نسبة مئوية',
  fixed: 'مبلغ ربح ثابت',
  none: 'بدون ربح',
};

export const BANK_FEE_SOURCE_LABELS: Record<BankFeeSource, string> = {
  balance: 'مبلغ الوارد الأساسي (الخزنة)',
  profit: 'الربح',
};

export interface AuthUser {
  id: number;
  uid?: string;
  username: string;
  fullName: string;
  contactInfo: string;
  isSuperAdmin: boolean;
  isBranchOwner?: boolean;
  branchOwnerName?: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  accountScope: AccountScope;
  workspaceId: number;
  permissions: PermissionKey[];
  lastLoginCairo: string | null;
  createdAtCairo: string;
}

export interface WalletRecord {
  id: number;
  workspaceId: number;
  name: string;
  walletType: WalletType;
  bankOrNetwork: string;
  ownerName: string;
  accountIdentifier: string;
  openingBalancePiasters: number;
  totalIncomingPiasters: number;
  totalOutgoingPiasters: number;
  totalOutgoingBankFeesPiasters: number;
  totalOutgoingBankFeesFromBalancePiasters: number;
  totalOutgoingBankFeesFromProfitPiasters: number;
  totalAdjustmentsPiasters: number;
  bookBalancePiasters: number;
  grossProfitDuePiasters: number;
  totalProfitDuePiasters: number;
  netBalanceAfterProfitPiasters: number;
  collectedProfitPiasters: number;
  isActive: boolean;
  createdAtCairo: string;
}

export interface IncomingTransaction {
  id: number;
  txCode: string;
  entryKind: 'normal' | 'reversal';
  reversedTxId: number | null;
  reversalReason: string | null;
  amountPiasters: number;
  txDateCairo: string;
  channel: TransferChannel;
  senderName: string;
  senderPhone: string;
  walletId: number;
  walletName: string;
  limitWalletNumber?: string;
  referenceNumber: string;
  attachmentData: string | null;
  notes: string;
  profitMethod: ProfitMethod;
  profitPercentThousandths: number | null;
  profitFixedPiasters: number | null;
  rawProfitDisplay: string | null;
  profitFormulaText: string | null;
  profitPiasters: number;
  bankFeePiasters: number;
  noProfitReason: string | null;
  status: TxStatus;
  walletBalanceBeforePiasters: number | null;
  walletBalanceAfterPiasters: number | null;
  cumulativeIncomingBeforePiasters: number | null;
  cumulativeIncomingAfterPiasters: number | null;
  cumulativeProfitBeforePiasters: number | null;
  cumulativeProfitAfterPiasters: number | null;
  createdByUserId: number;
  createdByUsername: string;
  createdAtCairo: string;
  approvedByUserId: number | null;
  approvedByUsername: string | null;
  approvedAtCairo: string | null;
  hasReversal: boolean;
}

export interface OutgoingTransaction {
  id: number;
  txCode: string;
  entryKind: 'normal' | 'reversal';
  reversedTxId: number | null;
  reversalReason: string | null;
  amountPiasters: number;
  bankFeePiasters: number;
  bankFeeSource: BankFeeSource;
  txDateCairo: string;
  recipientName: string;
  recipientPhone: string;
  channel: TransferChannel;
  walletId: number;
  walletName: string;
  limitWalletNumber?: string;
  referenceNumber: string;
  attachmentData: string | null;
  notes: string;
  status: TxStatus;
  walletBalanceBeforePiasters: number | null;
  walletBalanceAfterPiasters: number | null;
  totalBalanceBeforePiasters: number | null;
  totalBalanceAfterPiasters: number | null;
  cumulativeIncomingAtTxPiasters: number | null;
  createdByUserId: number;
  createdByUsername: string;
  createdAtCairo: string;
  approvedByUserId: number | null;
  approvedByUsername: string | null;
  approvedAtCairo: string | null;
  hasReversal: boolean;
}

export interface ProfitCollection {
  id: number;
  collectionCode: string;
  amountPiasters: number;
  walletId: number;
  walletName: string;
  collectionMethod: string;
  referenceNumber: string;
  notes: string;
  collectedAtCairo: string;
  createdByUserId: number;
  createdByUsername: string;
  createdAtCairo: string;
}

export type SavingsBoxCategory = 'emergency' | 'goal' | 'reserve' | 'equipment' | 'zakat' | 'other';
export type SavingsMovementType = 'deposit' | 'withdrawal';
export type SavingsSourceType = 'profit' | 'cash' | 'wallet' | 'manual';
export type SavingsAutoMode = 'none' | 'percent' | 'fixed';
export type SavingsAutoSchedule = 'per_deposit' | 'daily' | 'weekly';
export type SavingsMovementKind = 'normal' | 'auto_deposit' | 'retroactive' | 'reversal';

export const SAVINGS_CATEGORY_LABELS: Record<SavingsBoxCategory, string> = {
  emergency: 'طوارئ واحتياط',
  goal: 'هدف مالي',
  reserve: 'ادخار عام',
  equipment: 'تجهيزات ومشروع',
  zakat: 'زكاة وصدقات',
  other: 'أخرى',
};

export const SAVINGS_SOURCE_LABELS: Record<SavingsSourceType, string> = {
  profit: 'من الأرباح',
  cash: 'نقدي (كاش)',
  wallet: 'محفظة أو حساب',
  manual: 'إدخال يدوي',
};

export const SAVINGS_AUTO_MODE_LABELS: Record<SavingsAutoMode, string> = {
  none: 'معطل (يدوي فقط)',
  percent: 'نسبة من الأرباح (%)',
  fixed: 'مبلغ ثابت من الأرباح (ج.م)',
};

export const SAVINGS_AUTO_SCHEDULE_LABELS: Record<SavingsAutoSchedule, string> = {
  per_deposit: 'فوراً مع كل عملية وارد (33% ثريا · 33% نبيل · الباقي للربح)',
  daily: 'يومياً',
  weekly: 'أسبوعياً',
};

export interface SavingsBox {
  id: number;
  workspaceId: number;
  name: string;
  category: SavingsBoxCategory;
  targetAmountPiasters: number;
  targetDate: string;
  monthlyPlanPiasters: number;
  autoPercentThousandths: number;
  autoMode?: SavingsAutoMode;
  autoFixedPiasters?: number;
  autoSchedule?: SavingsAutoSchedule;
  autoEnabled?: boolean;
  autoLastPeriodKey?: string;
  autoRetroAppliedAtCairo?: string;
  isLocked: boolean;
  notes: string;
  isActive: boolean;
  createdByUserId: number;
  createdByUsername: string;
  createdAtCairo: string;
  updatedAtCairo: string;
}

export interface SavingsMovement {
  id: number;
  workspaceId: number;
  movementCode: string;
  boxId: number;
  boxName: string;
  type: SavingsMovementType;
  sourceType: SavingsSourceType;
  walletId: number | null;
  walletName: string;
  amountPiasters: number;
  movementDateCairo: string;
  notes: string;
  deductFromProfit?: boolean;
  autoKey?: string;
  linkedIncomingTxId?: number | null;
  entryKind?: SavingsMovementKind;
  createdByUserId: number;
  createdByUsername: string;
  createdAtCairo: string;
}

export interface ReconciliationAdjustment {
  id: number;
  adjustmentCode: string;
  walletId: number;
  walletName: string;
  bookBalanceAtCheckPiasters: number;
  actualBalancePiasters: number;
  differencePiasters: number;
  adjustmentPiasters: number;
  reason: string;
  status: TxStatus;
  createdByUserId: number;
  createdByUsername: string;
  createdAtCairo: string;
  approvedByUserId: number | null;
  approvedByUsername: string | null;
  approvedAtCairo: string | null;
}

export type ClientRole = 'sender' | 'recipient' | 'both';

export interface RecipientRecord {
  id: number;
  name: string;
  phone: string;
  preferredChannel: TransferChannel;
  notes: string;
  role?: ClientRole;
  defaultProfitMethod?: ProfitMethod | null;
  defaultProfitPercentThousandths?: number | null;
  defaultProfitFixedPiasters?: number | null;
  totalSentPiasters: number;
  transferCount: number;
  createdAtCairo: string;
}

export interface AuditLogEntry {
  id: number;
  userId: number | null;
  username: string;
  actionType: string;
  targetType: string;
  targetRef: string;
  beforeJson: string | null;
  afterJson: string | null;
  reason: string | null;
  clientInfo: string;
  outcome: 'success' | 'denied';
  createdAtCairo: string;
}

export type LoginLogRoleCategory = 'super_admin' | 'main_sub' | 'branch_owner' | 'branch_sub';

export interface LoginLogEntry {
  id: string;
  workspaceId: number;
  userId: number;
  userUid: string;
  username: string;
  fullName: string;
  actionType: 'auth.login' | 'auth.logout';
  clientInfo: string;
  outcome: 'success' | 'denied';
  createdAtCairo: string;
  createdAtMs: number;
  accountLabel?: string;
  roleCategory?: LoginLogRoleCategory;
}

export interface AppSettings {
  defaultProfitPercentThousandths: number;
  dualApprovalEnabled: boolean;
  roundingRuleDoc: string;
}

export interface DashboardSummary {
  totalOpeningBalancePiasters: number;
  totalIncomingPiasters: number;
  totalOutgoingPiasters: number;
  totalAdjustmentsPiasters: number;
  availableBookBalancePiasters: number;
  netAvailableAfterProfitPiasters: number;
  grossProfitDuePiasters: number;
  totalProfitDuePiasters: number;
  totalIncomingBankFeesPiasters: number;
  totalOutgoingBankFeesPiasters: number;
  totalOutgoingBankFeesFromBalancePiasters: number;
  totalOutgoingBankFeesFromProfitPiasters: number;
  totalBankFeesPiasters: number;
  netProfitAfterBankFeesPiasters: number;
  totalProfitCollectedPiasters: number;
  totalSavingsDeductedFromProfitPiasters?: number;
  uncollectedProfitPiasters: number;
  overCollectedWarning: boolean;
  incomingCount: number;
  outgoingCount: number;
  pendingIncomingCount: number;
  pendingOutgoingCount: number;
  pendingAdjustmentsCount: number;
  profitStats: {
    todayProfitPiasters: number;
    monthProfitPiasters: number;
    yearProfitPiasters: number;
    todaySavingsDeductedPiasters?: number;
    todayProfitSource?: 'outgoing' | 'incoming' | 'none';
    todayIncomingExpectedPiasters?: number;
    monthProfitBeforeSavingsPiasters?: number;
    monthSavingsDeductedPiasters?: number;
    yearProfitBeforeSavingsPiasters?: number;
    yearSavingsDeductedPiasters?: number;
    percentageCount: number;
    fixedCount: number;
    noneCount: number;
  };
}

export type WalletBankLimitUnit = 'EGP' | 'USDT';
export type WalletBankTrackingMode = 'manual' | 'auto_outgoing';

export interface WalletBankLimitCard {
  id: string;
  workspaceId: number;
  name: string;
  channel: TransferChannel;
  accountNumber: string;
  unit: WalletBankLimitUnit;
  dailyLimitPiasters: number;
  monthlyLimitPiasters: number;
  dailyRemainingPiasters: number;
  monthlyRemainingPiasters: number;
  trackingMode: WalletBankTrackingMode;
  sortOrder: number;
  updatedAtCairo: string;
  createdAtCairo: string;
}

// ==================== FROZEN FUNDS (100% ISOLATED SECTION) ====================
export type FrozenTxKind = 'incoming' | 'outgoing' | 'transfer';
export type FrozenChannel =
  | 'vodafone_cash'
  | 'orange_cash'
  | 'etisalat_cash'
  | 'instapay'
  | 'usdt'
  | 'paypal'
  | 'bank_account'
  | 'other';
export type FrozenCurrency = 'EGP' | 'USD' | 'USDT' | 'EUR';

export const FROZEN_DEFAULT_FEE_PERCENT_THOUSANDTHS = 2000; // 2%

export const FROZEN_CHANNEL_LABELS: Record<FrozenChannel, string> = {
  vodafone_cash: 'فودافون كاش',
  orange_cash: 'أورنج كاش',
  etisalat_cash: 'اتصالات كاش',
  instapay: 'إنستاباي (InstaPay)',
  usdt: 'عملات مشفرة (USDT)',
  paypal: 'PayPal (باي بال)',
  bank_account: 'حساب بنكي',
  other: 'وسيلة أخرى',
};

export const FROZEN_CHANNEL_DEFAULT_CURRENCY: Record<FrozenChannel, FrozenCurrency> = {
  vodafone_cash: 'EGP',
  orange_cash: 'EGP',
  etisalat_cash: 'EGP',
  instapay: 'EGP',
  usdt: 'USDT',
  paypal: 'USD',
  bank_account: 'EGP',
  other: 'EGP',
};

export const FROZEN_CURRENCY_LABELS: Record<FrozenCurrency, string> = {
  EGP: 'جنيه مصري (ج.م)',
  USD: 'دولار أمريكي (USD)',
  USDT: 'تيثر (USDT)',
  EUR: 'يورو (EUR)',
};

export const FROZEN_CURRENCY_SHORT: Record<FrozenCurrency, string> = {
  EGP: 'ج.م',
  USD: 'USD',
  USDT: 'USDT',
  EUR: 'EUR',
};

export interface FrozenTransaction {
  id: string;
  workspaceId: number;
  txCode: string;
  kind: FrozenTxKind;
  channel: FrozenChannel;
  currency: FrozenCurrency;
  accountLabel: string;
  partyName: string;
  amountCents: number;
  feePercentThousandths: number;
  feeCents: number;
  netAmountCents: number;
  toChannel: FrozenChannel | null;
  toCurrency: FrozenCurrency | null;
  toAccountLabel: string;
  toAmountCents: number | null;
  exchangeRateText: string;
  txDateCairo: string;
  referenceNumber: string;
  notes: string;
  createdByUserId: number;
  createdByUsername: string;
  createdAtCairo: string;
  createdAtMs: number;
}
