export type PermissionCategory = 'view' | 'operations' | 'finance' | 'admin';

export type PermissionKey =
  | 'view.dashboard'
  | 'view.incoming'
  | 'view.outgoing'
  | 'view.profits'
  | 'view.wallets'
  | 'view.reports'
  | 'view.audit'
  | 'op.incoming.create'
  | 'op.incoming.approve'
  | 'op.incoming.edit_pending'
  | 'op.outgoing.create'
  | 'op.outgoing.approve'
  | 'op.profit.collect'
  | 'op.recipient.manage'
  | 'op.attachments.upload'
  | 'fin.profit.set'
  | 'fin.profit.edit_method'
  | 'fin.tx.correct'
  | 'fin.reversal.create'
  | 'fin.adjustment.approve'
  | 'fin.wallets.manage'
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
  { key: 'view.reports', label: 'مشاهدة التقارير والتصدير', category: 'view', categoryLabel: 'صلاحيات الاطلاع' },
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

  // 3. صلاحيات الإدارة المالية الحساسة
  { key: 'fin.profit.set', label: 'تحديد نسبة الربح أو مبلغ الربح لكل عملية', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.profit.edit_method', label: 'تعديل طريقة احتساب ربح عملية وارد بعد اعتمادها', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.tx.correct', label: 'تعديل أو تصحيح عملية مالية بعد اعتمادها', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.reversal.create', label: 'إنشاء قيد عكسي أو تسوية', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.adjustment.approve', label: 'اعتماد التسويات والتصحيحات', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.wallets.manage', label: 'إدارة المحافظ والحسابات وتعديل أرصدتها الافتتاحية', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },
  { key: 'fin.profits.view_totals', label: 'الاطلاع على إجمالي الأرباح المحصلة وغير المحصلة', category: 'finance', categoryLabel: 'صلاحيات الإدارة المالية الحساسة', sensitive: true },

  // 4. صلاحيات الإدارة
  { key: 'admin.users.create', label: 'إضافة مشرفين أو مستخدمين', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
  { key: 'admin.users.permissions', label: 'تعديل صلاحيات المشرفين', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
  { key: 'admin.users.toggle', label: 'إيقاف أو تفعيل الحسابات', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
  { key: 'admin.settings', label: 'تغيير إعدادات البرنامج', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
  { key: 'admin.backups', label: 'إدارة النسخ الاحتياطية', category: 'admin', categoryLabel: 'صلاحيات الإدارة', sensitive: true },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSIONS.map((p) => p.key);

export interface RoleTemplate {
  id: string;
  label: string;
  description: string;
  permissions: PermissionKey[];
}

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    id: 'view_only',
    label: 'مشرف عرض فقط',
    description: 'اطلاع على لوحة التحكم والعمليات والأرباح والمحافظ والتقارير دون تنفيذ أي حركة مالية.',
    permissions: ['view.dashboard', 'view.incoming', 'view.outgoing', 'view.profits', 'view.wallets', 'view.reports'],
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
      'fin.profits.view_totals',
    ],
  },
  {
    id: 'reports_supervisor',
    label: 'مشرف تقارير وتدقيق',
    description: 'عرض شامل للأرباح والتقارير والتصدير وسجل التدقيق دون تعديل أو اعتماد.',
    permissions: ['view.dashboard', 'view.incoming', 'view.outgoing', 'view.profits', 'view.wallets', 'view.reports', 'view.audit', 'fin.profits.view_totals'],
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
      'fin.profits.view_totals',
    ],
  },
];
