export type PermissionCategory = 'view' | 'operations' | 'finance' | 'admin';

export type PermissionKey =
  | 'view.dashboard'
  | 'view.incoming'
  | 'view.outgoing'
  | 'view.profits'
  | 'view.wallets'
  | 'view.wallets_banks'
  | 'view.frozen_funds'
  | 'view.frozen_stats.usdt'
  | 'view.frozen_stats.usd'
  | 'view.frozen_stats.egp'
  | 'view.frozen_stats.paypal_usd'
  | 'view.reconciliation'
  | 'view.reports'
  | 'view.monthly_stats'
  | 'view.magdy_statement'
  | 'view.notebook'
  | 'view.audit'
  | 'op.incoming.create'
  | 'op.incoming.approve'
  | 'op.incoming.edit_pending'
  | 'op.outgoing.create'
  | 'op.outgoing.approve'
  | 'op.profit.collect'
  | 'op.recipient.manage'
  | 'op.attachments.upload'
  | 'op.notebook.manage'
  | 'fin.profit.set'
  | 'fin.profit.edit_method'
  | 'fin.tx.correct'
  | 'fin.reversal.create'
  | 'fin.adjustment.approve'
  | 'fin.wallets.manage'
  | 'fin.wallets_banks.manage'
  | 'fin.frozen_funds.manage'
  | 'fin.profits.view_totals'
  | 'admin.users.create'
  | 'admin.users.permissions'
  | 'admin.users.toggle'
  | 'admin.settings'
  | 'admin.backups';

export interface PermissionDef {
  key: PermissionKey;
  label: string;
  category: PermissionCategory;
  categoryLabel: string;
  sensitive?: boolean;
}

export const PERMISSIONS: PermissionDef[] = [
  // 1. صلاحيات الاطلاع
  { key: 'view.dashboard', label: 'مشاهدة لوحة التحكم', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.incoming', label: 'مشاهدة الوارد وتفاصيل عملياته', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.outgoing', label: 'مشاهدة الصادر وتفاصيل عملياته', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.profits', label: 'مشاهدة الأرباح وتفاصيلها', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.wallets', label: 'مشاهدة المحافظ والحسابات وأرصدتها', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.wallets_banks', label: 'مشاهدة قسم المحافظ والبنوك (الحد اليومي والشهري المتبقي)', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.frozen_funds', label: 'مشاهدة قسم الأموال المجمدة وPayPal وإحصائياته المنفصلة', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.frozen_stats.usdt', label: 'إحصائيات الأموال المجمدة: المتوفر في USDT', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.frozen_stats.usd', label: 'إحصائيات الأموال المجمدة: المتوفر في الدولار (USD)', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.frozen_stats.egp', label: 'إحصائيات الأموال المجمدة: المتوفر في الجنيه المصري (ج.م)', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.frozen_stats.paypal_usd', label: 'إحصائيات الأموال المجمدة: المتوفر في باي بال دولار (PayPal USD)', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.reconciliation', label: 'مشاهدة المطابقة والتسويات', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.reports', label: 'مشاهدة التقارير والتصدير', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.monthly_stats', label: 'مشاهدة صفحة الإحصائيات الشهرية (دون عرض الأرباح)', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.magdy_statement', label: 'مشاهدة وتصدير بيان مجدي فقط (دون تعديل)', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.notebook', label: 'مشاهدة مفكرتي الخاصة (معزولة وفارغة للمشرف)', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
  { key: 'view.audit', label: 'مشاهدة سجل التدقيق', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },

  // 2. صلاحيات العمليات
  { key: 'op.incoming.create', label: 'إضافة عملية وارد', category: 'operations', categoryLabel: 'صلاحيات العمليات' },
  { key: 'op.incoming.approve', label: 'اعتماد عملية وارد', category: 'operations', categoryLabel: 'صلاحيات العمليات' },
  { key: 'op.incoming.edit_pending', label: 'تعديل بيانات وارد قبل الاعتماد', category: 'operations', categoryLabel: 'صلاحيات العمليات' },
  { key: 'op.outgoing.create', label: 'إضافة عملية صادر', category: 'operations', categoryLabel: 'صلاحيات العمليات' },
  { key: 'op.outgoing.approve', label: 'اعتماد عملية صادر', category: 'operations', categoryLabel: 'صلاحيات العمليات' },
  { key: 'op.profit.collect', label: 'تسجيل تحصيل ربح', category: 'operations', categoryLabel: 'صلاحيات العمليات' },
  { key: 'op.recipient.manage', label: 'إضافة مستلم أو جهة تحويل', category: 'operations', categoryLabel: 'صلاحيات العمليات' },
  { key: 'op.attachments.upload', label: 'رفع الإيصالات والمرفقات', category: 'operations', categoryLabel: 'صلاحيات العمليات' },
  { key: 'op.notebook.manage', label: 'إضافة وتعديل وحذف الملاحظات والجداول في مفكرتي الخاصة فقط', category: 'operations', categoryLabel: 'صلاحيات العمليات' },

  // 3. صلاحيات الإدارة المالية الحساسة
  { key: 'fin.profit.set', label: 'تحديد نسبة الربح أو مبلغ الربح لكل عملية', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.profit.edit_method', label: 'تعديل طريقة احتساب ربح عملية وارد بعد اعتمادها', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.tx.correct', label: 'تعديل أو تصحيح عملية مالية بعد اعتمادها', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.reversal.create', label: 'إنشاء قيد عكسي أو تسوية', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.adjustment.approve', label: 'اعتماد التسويات والتصحيحات', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.wallets.manage', label: 'إدارة المحافظ والحسابات وتعديل أرصدتها الافتتاحية', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.wallets_banks.manage', label: 'إضافة وتعديل وحذف بطاقات المحافظ والبنوك (إنستاباي / USDT / المحافظ)', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.frozen_funds.manage', label: 'إضافة وتعديل وحذف عمليات وتحويلات الأموال المجمدة وPayPal', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.profits.view_totals', label: 'الاطلاع على إجمالي الأرباح المحصلة وغير المحصلة', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },

  // 4. صلاحيات الإدارة
  { key: 'admin.users.create', label: 'إضافة مشرفين أو مستخدمين', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
  { key: 'admin.users.permissions', label: 'تعديل صلاحيات المشرفين', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
  { key: 'admin.users.toggle', label: 'إيقاف أو تفعيل الحسابات', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
  { key: 'admin.settings', label: 'تغيير إعدادات البرنامج', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
  { key: 'admin.backups', label: 'إدارة النسخ الاحتياطية', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSIONS.map((p) => p.key);

export const FROZEN_STATS_PERMISSION_KEYS: PermissionKey[] = [
  'view.frozen_stats.usdt',
  'view.frozen_stats.egp',
  'view.frozen_stats.paypal_usd',
];

export const FROZEN_STATS_PERMISSION_ITEMS: { key: PermissionKey; label: string; shortLabel: string }[] = [
  { key: 'view.frozen_stats.usdt', label: 'المتوفر في USDT', shortLabel: 'USDT' },
  { key: 'view.frozen_stats.egp', label: 'المتوفر في الجنيه المصري', shortLabel: 'الجنيه المصري' },
  { key: 'view.frozen_stats.paypal_usd', label: 'المتوفر في باي بال دولار (PayPal)', shortLabel: 'باي بال دولار' },
];

export interface RoleTemplate {
  id: string;
  label: string;
  description: string;
  permissions: PermissionKey[];
}

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    id: 'magdy_statement_only',
    label: 'مشرف بيان مجدي فقط',
    description: 'اطلاع وتصدير صفحة بيان مجدي فقط دون تعديل ودون عرض اسم المدير العام أو أي إحصائيات أخرى.',
    permissions: ['view.magdy_statement'],
  },
  {
    id: 'view_only',
    label: 'مشرف عرض فقط',
    description: 'اطلاع على لوحة التحكم والعمليات والأرباح والمحافظ والتقارير دون تنفيذ أي حركة مالية.',
    permissions: ['view.dashboard', 'view.incoming', 'view.outgoing', 'view.profits', 'view.wallets', 'view.wallets_banks', 'view.reconciliation', 'view.reports', 'fin.profits.view_totals'],
  },
  {
    id: 'incoming_clerk',
    label: 'مشرف تسجيل وارد',
    description: 'تسجيل عمليات الوارد وتحديد ربح العملية ورفع الإيصالات والاطلاع على المحافظ.',
    permissions: ['view.dashboard', 'view.incoming', 'view.wallets', 'op.incoming.create', 'op.incoming.edit_pending', 'op.attachments.upload', 'fin.profit.set'],
  },
  {
    id: 'cashier',
    label: 'مشرف تسجيل وارد وصادر',
    description: 'إضافة واعتماد الوارد والصادر وإدارة المستلمين وتحصيل الأرباح.',
    permissions: [
      'view.dashboard',
      'view.incoming',
      'view.outgoing',
      'view.wallets',
      'op.incoming.create',
      'op.incoming.approve',
      'op.incoming.edit_pending',
      'op.outgoing.create',
      'op.outgoing.approve',
      'op.recipient.manage',
      'op.attachments.upload',
      'fin.profit.set',
    ],
  },
  {
    id: 'financial_supervisor',
    label: 'مشرف مالي متكامل',
    description: 'جميع الصلاحيات المالية والعمليات والتسويات والقيود العكسية وإدارة المحافظ.',
    permissions: [
      'view.dashboard',
      'view.incoming',
      'view.outgoing',
      'view.profits',
      'view.wallets',
      'view.wallets_banks',
      'view.reconciliation',
      'view.reports',
      'view.audit',
      'op.incoming.create',
      'op.incoming.approve',
      'op.incoming.edit_pending',
      'op.outgoing.create',
      'op.outgoing.approve',
      'op.profit.collect',
      'op.recipient.manage',
      'op.attachments.upload',
      'fin.profit.set',
      'fin.profit.edit_method',
      'fin.tx.correct',
      'fin.reversal.create',
      'fin.adjustment.approve',
      'fin.wallets.manage',
      'fin.wallets_banks.manage',
      'fin.profits.view_totals',
    ],
  },
  {
    id: 'reports_supervisor',
    label: 'مشرف تقارير وتدقيق',
    description: 'عرض شامل للأرباح والتقارير والتصدير وسجل التدقيق دون تعديل أو اعتماد.',
    permissions: ['view.dashboard', 'view.incoming', 'view.outgoing', 'view.profits', 'view.wallets', 'view.wallets_banks', 'view.reconciliation', 'view.reports', 'view.audit', 'fin.profits.view_totals'],
  },
  {
    id: 'branch_full',
    label: 'حساب فرعي مستقل متكامل',
    description: 'كامل صلاحيات التشغيل والمحافظ (البنكية وUSDT) والأرباح والتقارير داخل حسابه الفرعي المستقل فقط.',
    permissions: [
      'view.dashboard',
      'view.incoming',
      'view.outgoing',
      'view.profits',
      'view.wallets',
      'view.wallets_banks',
      'view.reconciliation',
      'view.reports',
      'view.monthly_stats',
      'view.magdy_statement',
      'view.notebook',
      'op.notebook.manage',
      'view.audit',
      'op.incoming.create',
      'op.incoming.approve',
      'op.incoming.edit_pending',
      'op.outgoing.create',
      'op.outgoing.approve',
      'op.profit.collect',
      'op.recipient.manage',
      'op.attachments.upload',
      'fin.profit.set',
      'fin.profit.edit_method',
      'fin.tx.correct',
      'fin.reversal.create',
      'fin.adjustment.approve',
      'fin.wallets.manage',
      'fin.wallets_banks.manage',
      'view.frozen_funds',
      'view.frozen_stats.usdt',
      'view.frozen_stats.usd',
      'view.frozen_stats.egp',
      'view.frozen_stats.paypal_usd',
      'fin.frozen_funds.manage',
      'fin.profits.view_totals',
    ],
  },
];

export type SectionAccessLevel = 'hidden' | 'view' | 'edit';

export type SectionId =
  | 'dashboard'
  | 'incoming'
  | 'outgoing'
  | 'profits'
  | 'wallets'
  | 'wallets_banks'
  | 'frozen_funds'
  | 'frozen_stats'
  | 'reconciliation'
  | 'reports'
  | 'monthly_stats'
  | 'magdy_statement'
  | 'notebook'
  | 'audit';

export interface SectionAccessDef {
  id: SectionId;
  label: string;
  description: string;
  supportsEdit: boolean;
  viewPerms: PermissionKey[];
  editPerms: PermissionKey[];
  sharedEditPerms?: PermissionKey[];
}

export const SECTION_ACCESS_CONFIG: SectionAccessDef[] = [
  {
    id: 'dashboard',
    label: 'لوحة التحكم',
    description: 'الملخص العام ومؤشرات الأداء والأقسام المفعلة للحساب',
    supportsEdit: false,
    viewPerms: ['view.dashboard'],
    editPerms: [],
  },
  {
    id: 'incoming',
    label: 'تفاصيل الوارد',
    description: 'استعراض السجل أو إضافة/تعديل/اعتماد عمليات الوارد وتحديد أرباحها',
    supportsEdit: true,
    viewPerms: ['view.incoming'],
    editPerms: [
      'op.incoming.create',
      'op.incoming.edit_pending',
      'op.incoming.approve',
      'fin.profit.set',
      'fin.profit.edit_method',
      'fin.tx.correct',
    ],
    sharedEditPerms: ['op.attachments.upload'],
  },
  {
    id: 'outgoing',
    label: 'تفاصيل الصادر',
    description: 'استعراض السجل أو إضافة/اعتماد عمليات الصادر وإدارة المستلمين',
    supportsEdit: true,
    viewPerms: ['view.outgoing'],
    editPerms: ['op.outgoing.create', 'op.outgoing.approve', 'op.recipient.manage'],
    sharedEditPerms: ['op.attachments.upload'],
  },
  {
    id: 'profits',
    label: 'الأرباح والتحصيل',
    description: 'عرض إجماليات الأرباح والعمولات البنكية أو تسجيل تحصيل الأرباح',
    supportsEdit: true,
    viewPerms: ['view.profits', 'fin.profits.view_totals'],
    editPerms: ['op.profit.collect'],
  },
  {
    id: 'wallets',
    label: 'المحافظ والحسابات',
    description: 'عرض أرصدة المحافظ والحسابات أو إضافتها وتعديلها وحذفها',
    supportsEdit: true,
    viewPerms: ['view.wallets'],
    editPerms: ['fin.wallets.manage'],
  },
  {
    id: 'wallets_banks',
    label: 'المحافظ والبنوك',
    description: 'عرض المتبقي من الحد اليومي والشهري للمحافظ الإلكترونية وإنستاباي وUSDT والبنوك أو إضافتها وتعديلها',
    supportsEdit: true,
    viewPerms: ['view.wallets_banks'],
    editPerms: ['fin.wallets_banks.manage'],
  },
  {
    id: 'frozen_funds',
    label: 'أموال مجمدة',
    description: 'قسم مستقل تماماً للأموال المجمدة (وارد مع اقتطاع 2%، صادر، تحويل داخلي وتبديل عملات، ومدفوعات PayPal) منفصل عن جميع حسابات البرنامج',
    supportsEdit: true,
    viewPerms: ['view.frozen_funds'],
    editPerms: ['fin.frozen_funds.manage'],
  },
  {
    id: 'frozen_stats',
    label: 'إحصائيات الأموال المجمدة (أرصدة متوفرة فقط)',
    description: 'عرض الأرصدة المتوفرة فقط دون كشف الحساب أو نسبة الاقتطاع أو أي صلاحية تعديل (USDT / الجنيه المصري / باي بال دولار)',
    supportsEdit: false,
    viewPerms: [
      'view.frozen_stats.usdt',
      'view.frozen_stats.egp',
      'view.frozen_stats.paypal_usd',
    ],
    editPerms: [],
  },
  {
    id: 'reconciliation',
    label: 'المطابقة والتسويات',
    description: 'مراجعة الفروقات أو إنشاء واعتماد التسويات والقيود العكسية',
    supportsEdit: true,
    viewPerms: ['view.reconciliation'],
    editPerms: ['fin.reversal.create', 'fin.adjustment.approve'],
  },
  {
    id: 'reports',
    label: 'التقارير والتصدير',
    description: 'عرض وطباعة وتصدير التقارير إلى Excel وPDF',
    supportsEdit: false,
    viewPerms: ['view.reports'],
    editPerms: [],
  },
  {
    id: 'monthly_stats',
    label: 'الإحصائيات الشهرية',
    description: 'مربعات شهرية تشمل الترحيل التلقائي والوارد والصادر والعمولات والمستحق للإرسال دون عرض الأرباح الشهرية (للمشاهدة فقط)',
    supportsEdit: false,
    viewPerms: ['view.monthly_stats'],
    editPerms: [],
  },
  {
    id: 'magdy_statement',
    label: 'بيان مجدي',
    description: 'الاطلاع على تفاصيل بيان مجدي والتصدير والطباعة فقط دون أي تعديل (يظهر وحده دون اسم المدير أو الإحصائيات)',
    supportsEdit: false,
    viewPerms: ['view.magdy_statement'],
    editPerms: [],
  },
  {
    id: 'notebook',
    label: 'مفكرتي',
    description: 'مفكرة خاصة وفارغة لكل مشرف بمفرده (نصوص وجداول مصروفات) — معزولة تماماً عن مفكرة المدير العام وباقي المشرفين',
    supportsEdit: true,
    viewPerms: ['view.notebook'],
    editPerms: ['op.notebook.manage'],
  },
  {
    id: 'audit',
    label: 'سجل التدقيق',
    description: 'متابعة سجل جميع العمليات والتعديلات داخل الحساب',
    supportsEdit: false,
    viewPerms: ['view.audit'],
    editPerms: [],
  },
];

export function getSectionAccessLevel(perms: PermissionKey[], sectionId: SectionId): SectionAccessLevel {
  const section = SECTION_ACCESS_CONFIG.find((s) => s.id === sectionId);
  if (!section) return 'hidden';
  const set = new Set<PermissionKey>(perms);
  if (section.supportsEdit && section.editPerms.some((p) => set.has(p))) return 'edit';
  if (section.viewPerms.some((p) => set.has(p))) return 'view';
  return 'hidden';
}

export function isSectionCustom(perms: PermissionKey[], sectionId: SectionId): boolean {
  const section = SECTION_ACCESS_CONFIG.find((s) => s.id === sectionId);
  if (!section) return false;
  const level = getSectionAccessLevel(perms, sectionId);
  if (level === 'hidden') return false;
  const set = new Set<PermissionKey>(perms);
  if (level === 'view') {
    return section.viewPerms.some((p) => !set.has(p));
  }
  const expected = [...section.viewPerms, ...section.editPerms, ...(section.sharedEditPerms ?? [])];
  return expected.some((p) => !set.has(p));
}

export function setSectionAccessLevel(
  perms: PermissionKey[],
  sectionId: SectionId,
  level: SectionAccessLevel
): PermissionKey[] {
  const target = SECTION_ACCESS_CONFIG.find((s) => s.id === sectionId);
  if (!target) return Array.from(new Set(perms));

  const effectiveLevel: SectionAccessLevel = level === 'edit' && !target.supportsEdit ? 'view' : level;
  const next = new Set<PermissionKey>(perms);

  for (const p of target.viewPerms) next.delete(p);
  for (const p of target.editPerms) next.delete(p);

  if (effectiveLevel === 'view') {
    for (const p of target.viewPerms) next.add(p);
  } else if (effectiveLevel === 'edit') {
    for (const p of target.viewPerms) next.add(p);
    for (const p of target.editPerms) next.add(p);
    for (const p of target.sharedEditPerms ?? []) next.add(p);
  }

  if (effectiveLevel !== 'edit' && target.sharedEditPerms?.length) {
    const currentArr = Array.from(next);
    for (const sharedPerm of target.sharedEditPerms) {
      const stillNeeded = SECTION_ACCESS_CONFIG.some(
        (other) =>
          other.id !== target.id &&
          other.sharedEditPerms?.includes(sharedPerm) &&
          getSectionAccessLevel(currentArr, other.id) === 'edit'
      );
      if (!stillNeeded) {
        next.delete(sharedPerm);
      }
    }
  }

  return Array.from(next);
}

export function applyAllSectionsLevel(level: SectionAccessLevel): PermissionKey[] {
  if (level === 'hidden') return [];
  let result: PermissionKey[] = [];
  for (const section of SECTION_ACCESS_CONFIG) {
    result = setSectionAccessLevel(result, section.id, level);
  }
  return result;
}

export function summarizeSectionAccess(perms: PermissionKey[]): {
  editCount: number;
  viewCount: number;
  hiddenCount: number;
  editLabels: string[];
  viewLabels: string[];
  hiddenLabels: string[];
} {
  const editLabels: string[] = [];
  const viewLabels: string[] = [];
  const hiddenLabels: string[] = [];
  for (const section of SECTION_ACCESS_CONFIG) {
    const level = getSectionAccessLevel(perms, section.id);
    if (level === 'edit') editLabels.push(section.label);
    else if (level === 'view') viewLabels.push(section.label);
    else hiddenLabels.push(section.label);
  }
  return {
    editCount: editLabels.length,
    viewCount: viewLabels.length,
    hiddenCount: hiddenLabels.length,
    editLabels,
    viewLabels,
    hiddenLabels,
  };
}
