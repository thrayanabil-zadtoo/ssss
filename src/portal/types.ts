export type PortalRole = 'member' | 'supervisor' | 'admin';

export type PortalPermission =
  | 'portal.requests.view'
  | 'portal.requests.manage_status'
  | 'portal.requests.reply'
  | 'portal.requests.delete'
  | 'portal.services.manage'
  | 'portal.users.view'
  | 'portal.users.manage'
  | 'portal.settings.manage';

export const PORTAL_PERMISSIONS: PortalPermission[] = [
  'portal.requests.view',
  'portal.requests.manage_status',
  'portal.requests.reply',
  'portal.requests.delete',
  'portal.services.manage',
  'portal.users.view',
  'portal.users.manage',
  'portal.settings.manage',
];

export const PORTAL_PERMISSION_META: Record<
  PortalPermission,
  { label: string; description: string; group: 'requests' | 'services' | 'users' | 'settings' }
> = {
  'portal.requests.view': {
    label: 'عرض جميع الطلبات',
    description: 'الاطلاع على طلبات التحويل الخاصة بجميع الأعضاء وتصديرها.',
    group: 'requests',
  },
  'portal.requests.manage_status': {
    label: 'إدارة حالات الطلبات',
    description: 'تحديث حالة الطلب (مراجعة، مقبول، مكتمل، مرفوض) وتعيين المسؤول.',
    group: 'requests',
  },
  'portal.requests.reply': {
    label: 'الرد على الطلبات',
    description: 'كتابة ردود وتعليمات تظهر مباشرة لصاحب الطلب.',
    group: 'requests',
  },
  'portal.requests.delete': {
    label: 'حذف الطلبات',
    description: 'حذف طلبات التحويل نهائياً من السجل.',
    group: 'requests',
  },
  'portal.services.manage': {
    label: 'إدارة الخدمات والرسوم',
    description: 'إضافة وتعديل وتفعيل/إيقاف قنوات التحويل والحدود والتعليمات.',
    group: 'services',
  },
  'portal.users.view': {
    label: 'عرض الأعضاء',
    description: 'الاطلاع على قائمة الزوار والأعضاء المسجلين عبر Google.',
    group: 'users',
  },
  'portal.users.manage': {
    label: 'إدارة الصلاحيات والأعضاء',
    description: 'ترقية الأعضاء إلى مشرفين وتحديد صلاحياتهم أو إيقاف الحسابات.',
    group: 'users',
  },
  'portal.settings.manage': {
    label: 'إدارة إعدادات البوابة',
    description: 'تعديل اسم البوابة، الرسالة الترحيبية، مواعيد العمل وحالة استقبال الطلبات.',
    group: 'settings',
  },
};

export const PORTAL_ROLE_LABELS: Record<PortalRole, string> = {
  member: 'عضو',
  supervisor: 'مشرف خدمات',
  admin: 'مدير عام',
};

export type PortalTransferType =
  | 'vodafone_cash'
  | 'orange_cash'
  | 'etisalat_cash'
  | 'instapay'
  | 'bank_account'
  | 'usdt'
  | 'paypal'
  | 'other';

export type PortalRequestDirection = 'receive' | 'send' | 'exchange';

export type PortalRequestStatus =
  | 'pending'
  | 'reviewing'
  | 'approved'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export const PORTAL_DIRECTION_LABELS: Record<PortalRequestDirection, string> = {
  receive: 'استلام تحويل',
  send: 'إرسال تحويل',
  exchange: 'تبديل بين قناتين',
};

export const PORTAL_STATUS_META: Record<
  PortalRequestStatus,
  { label: string; textClass: string; bgClass: string; dotClass: string }
> = {
  pending: {
    label: 'قيد الانتظار',
    textClass: 'text-amber-800 dark:text-amber-300',
    bgClass: 'bg-amber-50 dark:bg-amber-950/40',
    dotClass: 'bg-amber-500',
  },
  reviewing: {
    label: 'قيد المراجعة',
    textClass: 'text-sky-800 dark:text-sky-300',
    bgClass: 'bg-sky-50 dark:bg-sky-950/40',
    dotClass: 'bg-sky-500',
  },
  approved: {
    label: 'تم القبول',
    textClass: 'text-indigo-800 dark:text-indigo-300',
    bgClass: 'bg-indigo-50 dark:bg-indigo-950/40',
    dotClass: 'bg-indigo-500',
  },
  completed: {
    label: 'مكتمل',
    textClass: 'text-emerald-800 dark:text-emerald-300',
    bgClass: 'bg-emerald-50 dark:bg-emerald-950/40',
    dotClass: 'bg-emerald-500',
  },
  rejected: {
    label: 'مرفوض',
    textClass: 'text-rose-800 dark:text-rose-300',
    bgClass: 'bg-rose-50 dark:bg-rose-950/40',
    dotClass: 'bg-rose-500',
  },
  cancelled: {
    label: 'ملغي',
    textClass: 'text-slate-600 dark:text-slate-400',
    bgClass: 'bg-slate-100 dark:bg-slate-800/60',
    dotClass: 'bg-slate-400',
  },
};

export const PORTAL_CURRENCIES = ['EGP', 'ILS', 'USD', 'USDT', 'EUR'] as const;
export type PortalCurrency = (typeof PORTAL_CURRENCIES)[number];

export const PORTAL_CURRENCY_LABELS: Record<PortalCurrency, string> = {
  EGP: 'جنيه مصري (EGP)',
  ILS: 'شيكل (ILS)',
  USD: 'دولار (USD)',
  USDT: 'USDT',
  EUR: 'يورو (EUR)',
};

export const PORTAL_BANK_CURRENCIES = ['EGP', 'ILS', 'USD'] as const;
export type PortalBankCurrency = (typeof PORTAL_BANK_CURRENCIES)[number];

export type PortalBopMethod = 'account' | 'phone';

export const PORTAL_BANK_CURRENCY_LABELS: Record<PortalBankCurrency, string> = {
  EGP: 'الجنيه المصري',
  ILS: 'الشيكل',
  USD: 'الدولار',
};

export const PORTAL_BANK_NAMES: Record<PortalBankCurrency, string> = {
  EGP: 'بنك أبوظبي الإسلامي (ADIB)',
  ILS: 'بنك فلسطين',
  USD: 'بنك فلسطين',
};

export const PORTAL_BOP_METHOD_LABELS: Record<PortalBopMethod, string> = {
  account: 'رقم الحساب',
  phone: 'رقم هاتف للتحويل',
};

export function getBankNameForCurrency(cur: PortalBankCurrency): string {
  return PORTAL_BANK_NAMES[cur] || 'تحويل بنكي';
}

export const E_WALLET_TYPES: PortalTransferType[] = [
  'vodafone_cash',
  'orange_cash',
  'etisalat_cash',
];

export const BANK_PALESTINE_COMMISSION_PERCENT = 5;
export const USDT_TO_EGP_COMMISSION_PERCENT = 5;
export const WALLET_TO_INSTAPAY_COMMISSION_PERCENT = 1.5;
export const WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP = 500;
export const WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP = 30;
export const DEFAULT_USD_TO_EGP_RATE = 50;
export const DEFAULT_ILS_TO_EGP_RATE = 13.5;

export function isWalletToInstapayPair(
  fromType: PortalTransferType,
  toType: PortalTransferType
): boolean {
  return E_WALLET_TYPES.includes(fromType) && toType === 'instapay';
}

export function isEgyptianEgpChannel(
  type: PortalTransferType,
  bankCurrency?: PortalBankCurrency | ''
): boolean {
  if (E_WALLET_TYPES.includes(type) || type === 'instapay') return true;
  if (type === 'bank_account' && (!bankCurrency || bankCurrency === 'EGP')) return true;
  return false;
}

export function isBankOfPalestineChannel(
  type: PortalTransferType,
  bankCurrency?: PortalBankCurrency | ''
): boolean {
  return type === 'bank_account' && (bankCurrency === 'ILS' || bankCurrency === 'USD');
}

export type BankCrossCurrencyMode = 'none' | 'egp_to_bop' | 'bop_to_egp' | 'usdt_to_egp';

export function getBankCrossCurrencyMode(
  fromType: PortalTransferType,
  fromBankCurrency: PortalBankCurrency | '',
  toType: PortalTransferType,
  toBankCurrency: PortalBankCurrency | ''
): BankCrossCurrencyMode {
  if (fromType === 'usdt' && isEgyptianEgpChannel(toType, toBankCurrency)) {
    return 'usdt_to_egp';
  }
  if (
    isEgyptianEgpChannel(fromType, fromBankCurrency) &&
    isBankOfPalestineChannel(toType, toBankCurrency)
  ) {
    return 'egp_to_bop';
  }
  if (
    isBankOfPalestineChannel(fromType, fromBankCurrency) &&
    isEgyptianEgpChannel(toType, toBankCurrency)
  ) {
    return 'bop_to_egp';
  }
  return 'none';
}

export const PORTAL_TRANSFER_TYPE_LABELS: Record<PortalTransferType, string> = {
  vodafone_cash: 'فودافون كاش',
  orange_cash: 'أورنج كاش',
  etisalat_cash: 'اتصالات كاش',
  instapay: 'إنستاباي',
  bank_account: 'تحويل بنكي',
  usdt: 'USDT رقمي',
  paypal: 'باي بال',
  other: 'تحويلات أخرى',
};

export interface PortalUserDoc {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  phone: string;
  preferredAccount?: string;
  profileUpdatedAtCairo?: string;
  role: PortalRole;
  isActive: boolean;
  permissions: PortalPermission[];
  createdAtCairo: string;
  lastLoginCairo: string;
  updatedAtMs: number;
}

export interface PortalThreadDoc {
  memberUid: string;
  memberName: string;
  memberEmail: string;
  lastMessageText: string;
  lastSenderRole: 'member' | 'staff';
  lastMessageAtCairo: string;
  lastMessageAtMs: number;
  unreadByStaff: number;
  unreadByMember: number;
  updatedAtMs: number;
}

export interface PortalMessageDoc {
  id: string;
  memberUid: string;
  senderUid: string;
  senderName: string;
  senderRole: 'member' | 'staff';
  text: string;
  createdAtCairo: string;
  createdAtMs: number;
}

export interface PortalServiceDoc {
  id: string;
  name: string;
  shortCode: PortalTransferType;
  category: 'wallets' | 'banking' | 'digital' | 'other';
  description: string;
  feeLabel: string;
  minAmountText: string;
  maxAmountText: string;
  processingTime: string;
  instructions: string;
  supportedDirections: PortalRequestDirection[];
  isEnabled: boolean;
  sortOrder: number;
  updatedAtCairo: string;
  updatedAtMs: number;
  availableAmountText?: string;
  availableAmountValue?: number;
  dailyLimitText?: string;
  commissionPercent?: number;
  minAmountValue?: number;
  receivingAccount?: string;
  allowedTargetTypes?: PortalTransferType[];
}

export interface PortalSettingsDoc {
  portalTitle: string;
  welcomeMessage: string;
  workingHours: string;
  contactWhatsApp: string;
  contactPhone: string;
  noticeBanner: string;
  isOpen: boolean;
  updatedAtCairo: string;
  updatedAtMs: number;
  defaultCommissionPercent?: number;
  defaultMinCommissionEgp?: number;
  defaultMinAmountEgp?: number;
  disclaimerText?: string;
  showLiveFeedToasts?: boolean;
  liveFeedIntervalSec?: number;
  liveFeedSoundEnabled?: boolean;
  adibIban?: string;
  adibBeneficiaryName?: string;
  bopAccountIls?: string;
  bopAccountUsd?: string;
  bopPhone?: string;
  bopBeneficiaryName?: string;
  bankPalestineCommissionPercent?: number;
  walletToInstapayCommissionPercent?: number;
  walletToInstapayMinAmountEgp?: number;
  walletToInstapayMinCommissionEgp?: number;
  useLiveFxRates?: boolean;
  usdToEgpRate?: number;
  ilsToEgpRate?: number;
}

export interface PortalReceiverAccount {
  account: string;
  partyName: string;
  amount?: number;
}

export const MAX_RECEIVER_ACCOUNTS = 10;

export interface PortalRequestDoc {
  id: string;
  refCode: string;
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  ownerPhone: string;
  serviceType: PortalTransferType;
  serviceName: string;
  direction: PortalRequestDirection;
  amountValue: number;
  currency: PortalCurrency;
  accountOrWallet: string;
  partyName: string;
  targetServiceType: PortalTransferType | '';
  targetAccount: string;
  targetAccounts?: PortalReceiverAccount[];
  referenceNumber: string;
  notes: string;
  proofSummary: string;
  status: PortalRequestStatus;
  adminReply: string;
  assignedToName: string;
  handledByUid: string;
  handledAtCairo: string;
  repliedAtCairo: string;
  createdAtCairo: string;
  createdAtMs: number;
  updatedAtMs: number;
  feePercent?: number;
  feeAmount?: number;
  netAmount?: number;
  targetPartyName?: string;
  proofImageData?: string;
  proofUploadedAtCairo?: string;
  fromBankCurrency?: PortalBankCurrency | '';
  fromBankName?: string;
  fromBankMethod?: PortalBopMethod | '';
  toBankCurrency?: PortalBankCurrency | '';
  toBankName?: string;
  toBankMethod?: PortalBopMethod | '';
  targetCurrency?: PortalCurrency;
  exchangeRate?: number;
  exchangeRateSource?: string;
  convertedNetAmount?: number;
}

export function getRequestReceivers(
  req: Pick<PortalRequestDoc, 'targetAccounts' | 'targetAccount' | 'targetPartyName'>
): PortalReceiverAccount[] {
  if (Array.isArray(req.targetAccounts) && req.targetAccounts.length > 0) {
    return req.targetAccounts.filter((item) => item && item.account.trim());
  }
  if (req.targetAccount && req.targetAccount.trim()) {
    return [
      {
        account: req.targetAccount.trim(),
        partyName: (req.targetPartyName || '').trim(),
      },
    ];
  }
  return [];
}

export function formatReceiverAccountsText(
  list: PortalReceiverAccount[],
  currency?: string
): string {
  return list
    .map((item, idx) => {
      const parts = [
        list.length > 1 ? `#${idx + 1}: ${item.account}` : item.account,
        item.partyName ? `(${item.partyName})` : '',
        typeof item.amount === 'number' && item.amount > 0
          ? `- ${item.amount.toLocaleString('en-US')}${currency ? ` ${currency}` : ''}`
          : '',
      ].filter(Boolean);
      return parts.join(' ');
    })
    .join(' | ');
}

export const PORTAL_BOOT_ADMIN_EMAIL = 'thrayanabil@gmail.com';
export const DEFAULT_COMMISSION_PERCENT = 1.5;
export const DEFAULT_MIN_COMMISSION_EGP = 30;
export const DEFAULT_MIN_AMOUNT_EGP = 200;
export const DEFAULT_DISCLAIMER_TEXT =
  'تنويه وإخلاء مسؤولية: يرجى مراجعة رقم المحفظة أو الحساب واسم المستفيد بدقة تامة قبل إرسال التحويل. أي خطأ في الأرقام أو البيانات المُدخلة من طرفكم لا نتحمل تجاهه أي مسؤولية عن ضياع أو تأخر الأموال.';

export const DEFAULT_PORTAL_SETTINGS: PortalSettingsDoc = {
  portalTitle: 'بوابة خدمات التحويلات',
  welcomeMessage: 'بدّل وحوّل رصيدك بسهولة بين جميع المحافظ والبنوك والقنوات الرقمية بعمولة واضحة وتنفيذ سريع.',
  workingHours: 'يومياً من 10:00 صباحاً حتى 11:00 مساءً بتوقيت القاهرة',
  contactWhatsApp: '',
  contactPhone: '',
  noticeBanner: '',
  isOpen: true,
  updatedAtCairo: '',
  updatedAtMs: 0,
  defaultCommissionPercent: DEFAULT_COMMISSION_PERCENT,
  defaultMinCommissionEgp: DEFAULT_MIN_COMMISSION_EGP,
  defaultMinAmountEgp: DEFAULT_MIN_AMOUNT_EGP,
  disclaimerText: DEFAULT_DISCLAIMER_TEXT,
  showLiveFeedToasts: true,
  liveFeedIntervalSec: 45,
  liveFeedSoundEnabled: true,
  adibIban: '',
  adibBeneficiaryName: '',
  bopAccountIls: '',
  bopAccountUsd: '',
  bopPhone: '',
  bopBeneficiaryName: '',
  bankPalestineCommissionPercent: BANK_PALESTINE_COMMISSION_PERCENT,
  walletToInstapayCommissionPercent: WALLET_TO_INSTAPAY_COMMISSION_PERCENT,
  walletToInstapayMinAmountEgp: WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP,
  walletToInstapayMinCommissionEgp: WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP,
  useLiveFxRates: true,
  usdToEgpRate: 0,
  ilsToEgpRate: 0,
};

export const DEFAULT_PORTAL_SERVICES: PortalServiceDoc[] = [
  {
    id: 'vodafone_cash',
    name: 'فودافون كاش',
    shortCode: 'vodafone_cash',
    category: 'wallets',
    description: 'استلام وإرسال وتبديل أرصدة محافظ فودافون كاش بسرعة داخل مصر.',
    feeLabel: 'عمولة 1.5%',
    minAmountText: '200 ج.م',
    maxAmountText: '60,000 ج.م يومياً',
    processingTime: '5 - 15 دقيقة',
    instructions: 'تأكد من صحة رقم المحفظة المكون من 11 رقماً قبل إرسال الطلب.',
    supportedDirections: ['receive', 'send', 'exchange'],
    isEnabled: true,
    sortOrder: 1,
    updatedAtCairo: '',
    updatedAtMs: 0,
  },
  {
    id: 'instapay',
    name: 'إنستاباي InstaPay',
    shortCode: 'instapay',
    category: 'banking',
    description: 'تحويلات لحظية بين الحسابات البنكية والمحافظ عبر عنوان الدفع IPA أو الهاتف.',
    feeLabel: 'عمولة 1.5%',
    minAmountText: '200 ج.م',
    maxAmountText: '70,000 ج.م للعملية',
    processingTime: 'فوري - 10 دقائق',
    instructions: 'أدخل عنوان إنستاباي (example@instapay) أو رقم الهاتف المسجل.',
    supportedDirections: ['receive', 'send', 'exchange'],
    isEnabled: true,
    sortOrder: 2,
    updatedAtCairo: '',
    updatedAtMs: 0,
  },
  {
    id: 'orange_cash',
    name: 'أورنج كاش',
    shortCode: 'orange_cash',
    category: 'wallets',
    description: 'تحويل واستلام مبالغ عبر محافظ أورنج كاش مع تأكيد برقم مرجعي.',
    feeLabel: 'عمولة 1.5%',
    minAmountText: '200 ج.م',
    maxAmountText: '60,000 ج.م يومياً',
    processingTime: '5 - 20 دقيقة',
    instructions: 'يرجى إرفاق رقم العملية المرجعي في خانة المرجع بعد التحويل.',
    supportedDirections: ['receive', 'send', 'exchange'],
    isEnabled: true,
    sortOrder: 3,
    updatedAtCairo: '',
    updatedAtMs: 0,
  },
  {
    id: 'etisalat_cash',
    name: 'اتصالات كاش',
    shortCode: 'etisalat_cash',
    category: 'wallets',
    description: 'تنفيذ عمليات الإرسال والاستلام والتبديل عبر اتصالات كاش بسهولة.',
    feeLabel: 'عمولة 1.5%',
    minAmountText: '200 ج.م',
    maxAmountText: '60,000 ج.م يومياً',
    processingTime: '5 - 20 دقيقة',
    instructions: 'اكتب رقم المحفظة المسجل واسم صاحب الحساب للمطابقة السريعة.',
    supportedDirections: ['receive', 'send', 'exchange'],
    isEnabled: true,
    sortOrder: 4,
    updatedAtCairo: '',
    updatedAtMs: 0,
  },
  {
    id: 'bank_account',
    name: 'تحويل بنكي',
    shortCode: 'bank_account',
    category: 'banking',
    description: 'تحويلات بالجنيه (بنك أبوظبي الإسلامي IBAN) أو بالشيكل والدولار (بنك فلسطين - حساب أو هاتف).',
    feeLabel: '5% لبنك فلسطين',
    minAmountText: '500 ج.م',
    maxAmountText: 'حسب حدود الحساب',
    processingTime: 'خلال ساعات العمل',
    instructions: 'اختر عملة البنك: جنيه (أبوظبي الإسلامي - IBAN)، أو شيكل / دولار (بنك فلسطين - رقم حساب أو رقم هاتف).',
    supportedDirections: ['receive', 'send', 'exchange'],
    isEnabled: true,
    sortOrder: 5,
    updatedAtCairo: '',
    updatedAtMs: 0,
  },
  {
    id: 'usdt',
    name: 'USDT عملات رقمية',
    shortCode: 'usdt',
    category: 'digital',
    description: 'إرسال واستلام وتبديل USDT عبر شبكات TRC20 أو BEP20 بكل وضوح.',
    feeLabel: 'تُحدد وقت التنفيذ',
    minAmountText: '10 USDT',
    maxAmountText: 'حسب الاتفاق',
    processingTime: '10 - 30 دقيقة',
    instructions: 'حدد الشبكة (TRC20 أو BEP20) بدقة لتجنب أي خطأ في عنوان المحفظة.',
    supportedDirections: ['receive', 'send', 'exchange'],
    isEnabled: true,
    sortOrder: 6,
    updatedAtCairo: '',
    updatedAtMs: 0,
  },
  {
    id: 'paypal',
    name: 'باي بال PayPal',
    shortCode: 'paypal',
    category: 'digital',
    description: 'استلام وإرسال وتبديل أرصدة PayPal عبر البريد الإلكتروني المسجل.',
    feeLabel: 'حسب سياسة PayPal',
    minAmountText: '10 USD',
    maxAmountText: 'حسب الاتفاق',
    processingTime: 'خلال ساعات العمل',
    instructions: 'أدخل بريد حساب PayPal بدقة واذكر نوع الرصيد والعملة المطلوبة.',
    supportedDirections: ['receive', 'send', 'exchange'],
    isEnabled: true,
    sortOrder: 7,
    updatedAtCairo: '',
    updatedAtMs: 0,
  },
  {
    id: 'other',
    name: 'تحويلات أخرى',
    shortCode: 'other',
    category: 'other',
    description: 'طلبات خاصة أو قنوات تحويل إضافية غير مدرجة بالقائمة الرئيسية.',
    feeLabel: 'بعد المراجعة',
    minAmountText: 'مرن',
    maxAmountText: 'مرن',
    processingTime: 'حسب نوع الخدمة',
    instructions: 'اشرح تفاصيل الوسيلة والعملة المطلوبة في خانة الملاحظات وسنتواصل معك.',
    supportedDirections: ['receive', 'send', 'exchange'],
    isEnabled: true,
    sortOrder: 8,
    updatedAtCairo: '',
    updatedAtMs: 0,
  },
];

export function hasPortalPermission(
  user: PortalUserDoc | null | undefined,
  perm: PortalPermission
): boolean {
  if (!user || !user.isActive) return false;
  if (user.role === 'admin') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(perm);
}

export function canAccessPortalAdmin(user: PortalUserDoc | null | undefined): boolean {
  if (!user || !user.isActive) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'supervisor') return true;
  return Array.isArray(user.permissions) && user.permissions.length > 0;
}

export const ALL_PORTAL_TRANSFER_TYPES: PortalTransferType[] = [
  'vodafone_cash',
  'orange_cash',
  'etisalat_cash',
  'instapay',
  'bank_account',
  'usdt',
  'paypal',
  'other',
];

export function isWalletPairAllowed(
  fromService: PortalServiceDoc | undefined,
  toType: PortalTransferType
): boolean {
  if (!fromService) return true;
  if (fromService.shortCode === toType) return false;
  if (!Array.isArray(fromService.allowedTargetTypes)) return true;
  return fromService.allowedTargetTypes.includes(toType);
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function parseAvailableAmountFromText(text?: string): number | null {
  if (!text) return null;
  const normalized = text
    .replace(/[٠-٩]/g, (ch) => String(ARABIC_INDIC_DIGITS.indexOf(ch)))
    .replace(/[,،\s](?=\d{3}\b)/g, '');
  const match = normalized.match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

export function getServiceAvailableLimit(svc: PortalServiceDoc | undefined): number | null {
  if (!svc) return null;
  if (typeof svc.availableAmountValue === 'number' && Number.isFinite(svc.availableAmountValue) && svc.availableAmountValue >= 0) {
    return svc.availableAmountValue;
  }
  return parseAvailableAmountFromText(svc.availableAmountText);
}

export interface PortalPublicFeedDoc {
  id: string;
  maskedNumber: string;
  fromServiceName: string;
  toServiceName: string;
  amountValue: number;
  currency: PortalCurrency;
  completedAtCairo: string;
  completedAtMs: number;
  isPaused?: boolean;
}

export interface PortalReviewDoc {
  id: string;
  requestId: string;
  refCode: string;
  ownerUid: string;
  reviewerName: string;
  fromServiceName: string;
  toServiceName: string;
  amountSummary: string;
  rating: number;
  comment: string;
  isApproved: boolean;
  source?: 'verified' | 'admin';
  createdAtCairo: string;
  createdAtMs: number;
}

export function maskAccountIdentifier(raw: string): string {
  const clean = (raw || '').trim();
  if (!clean) return '****';
  if (clean.includes('@')) {
    const [local, domain] = clean.split('@');
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}***@${domain || ''}`;
  }
  const digitsOnly = clean.replace(/\s+/g, '');
  if (digitsOnly.length <= 5) {
    return `${digitsOnly.slice(0, 1)}***${digitsOnly.slice(-1)}`;
  }
  const startLen = Math.min(3, Math.max(2, Math.floor(digitsOnly.length / 4)));
  const endLen = Math.min(3, Math.max(2, Math.floor(digitsOnly.length / 4)));
  const maskLen = Math.max(3, digitsOnly.length - startLen - endLen);
  return `${digitsOnly.slice(0, startLen)}${'*'.repeat(Math.min(5, maskLen))}${digitsOnly.slice(-endLen)}`;
}

export function maskReviewerName(raw: string): string {
  const clean = (raw || '').trim();
  if (!clean) return 'عميل موثق';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 32);
  return `${parts[0]} ${parts[1][0]}.`.slice(0, 48);
}


