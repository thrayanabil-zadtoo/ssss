import {
  Bell,
  Check,
  ClipboardList,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  MessageCircle,
  MessageSquareQuote,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  Shield,
  Star,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { PortalChatPanel } from './PortalChatPanel';
import { PortalWalletsManager } from './PortalWalletsManager';
import {
  createAdminPortalReview,
  deletePortalRequest,
  deletePortalPublicFeed,
  deletePortalReview,
  deletePortalService,
  fetchAllPortalUsers,
  savePortalService,
  savePortalSettings,
  seedDefaultPortalServices,
  setPortalPublicFeedPaused,
  setPortalReviewApproved,
  subscribeAllPortalPublicFeed,
  subscribeAllPortalRequests,
  subscribeAllPortalReviews,
  subscribeAllPortalThreads,
  updatePortalRequestStaff,
  updatePortalUserAdmin,
} from './portalService';
import {
  BANK_PALESTINE_COMMISSION_PERCENT,
  DEFAULT_COMMISSION_PERCENT,
  DEFAULT_DISCLAIMER_TEXT,
  DEFAULT_MIN_AMOUNT_EGP,
  DEFAULT_MIN_COMMISSION_EGP,
  PORTAL_BOOT_ADMIN_EMAIL,
  PORTAL_BOP_METHOD_LABELS,
  PORTAL_DIRECTION_LABELS,
  PORTAL_PERMISSION_META,
  PORTAL_PERMISSIONS,
  PORTAL_ROLE_LABELS,
  PORTAL_STATUS_META,
  PORTAL_TRANSFER_TYPE_LABELS,
  WALLET_TO_INSTAPAY_COMMISSION_PERCENT,
  WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP,
  WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP,
  formatReceiverAccountsText,
  getRequestReceivers,
  hasPortalPermission,
  type PortalPermission,
  type PortalPublicFeedDoc,
  type PortalRequestDirection,
  type PortalRequestDoc,
  type PortalRequestStatus,
  type PortalReviewDoc,
  type PortalRole,
  type PortalServiceDoc,
  type PortalSettingsDoc,
  type PortalThreadDoc,
  type PortalTransferType,
  type PortalUserDoc,
} from './types';

interface PortalAdminPanelProps {
  currentUser: PortalUserDoc;
  services: PortalServiceDoc[];
  servicesFromFirestore: boolean;
  settings: PortalSettingsDoc;
  onServicesUpdated: (services: PortalServiceDoc[], fromFirestore: boolean) => void;
  onSettingsUpdated: (settings: PortalSettingsDoc) => void;
  onPreviewToast?: () => void;
}

type AdminTab = 'requests' | 'messages' | 'users' | 'services' | 'reviews' | 'settings';

export const PortalAdminPanel: React.FC<PortalAdminPanelProps> = ({
  currentUser,
  services,
  servicesFromFirestore,
  settings,
  onServicesUpdated,
  onSettingsUpdated,
  onPreviewToast,
}) => {
  const canViewRequests = hasPortalPermission(currentUser, 'portal.requests.view');
  const canManageStatus = hasPortalPermission(currentUser, 'portal.requests.manage_status');
  const canReply = hasPortalPermission(currentUser, 'portal.requests.reply');
  const canDeleteReq = hasPortalPermission(currentUser, 'portal.requests.delete');
  const canManageServices = hasPortalPermission(currentUser, 'portal.services.manage');
  const canViewUsers = hasPortalPermission(currentUser, 'portal.users.view');
  const canManageUsers = hasPortalPermission(currentUser, 'portal.users.manage');
  const canManageSettings = hasPortalPermission(currentUser, 'portal.settings.manage');
  const canModerateReviews =
    currentUser.role === 'admin' || canManageStatus || canManageSettings;
  const canManageFeed =
    currentUser.role === 'admin' || canManageStatus || canManageSettings;
  const canAccessMessages =
    currentUser.role === 'admin' || canViewRequests || canReply || canManageStatus;

  const availableTabs = useMemo<Array<{ id: AdminTab; label: string; icon: React.ElementType }>>(() => {
    const list: Array<{ id: AdminTab; label: string; icon: React.ElementType }> = [];
    if (canViewRequests || canManageStatus || canReply || canDeleteReq) {
      list.push({ id: 'requests', label: 'الطلبات', icon: ClipboardList });
    }
    if (canAccessMessages) {
      list.push({ id: 'messages', label: 'رسائل الأعضاء', icon: MessageCircle });
    }
    if (canViewUsers || canManageUsers) {
      list.push({ id: 'users', label: 'الأعضاء والصلاحيات', icon: Users });
    }
    if (canManageServices) {
      list.push({ id: 'services', label: 'المحافظ والربط', icon: Wallet });
    }
    if (canModerateReviews) {
      list.push({ id: 'reviews', label: 'التعليقات', icon: MessageSquareQuote });
    }
    if (canManageSettings) {
      list.push({ id: 'settings', label: 'إعدادات البوابة', icon: Settings });
    }
    return list;
  }, [
    canViewRequests,
    canManageStatus,
    canReply,
    canDeleteReq,
    canAccessMessages,
    canViewUsers,
    canManageUsers,
    canManageServices,
    canModerateReviews,
    canManageSettings,
  ]);

  const [activeTab, setActiveTab] = useState<AdminTab>(availableTabs[0]?.id || 'requests');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Requests state
  const [requests, setRequests] = useState<PortalRequestDoc[]>([]);
  const [loadingReqs, setLoadingReqs] = useState(false);
  const [reqSearch, setReqSearch] = useState('');
  const [reqStatusFilter, setReqStatusFilter] = useState<'all' | PortalRequestStatus>('all');
  const [reqServiceFilter, setReqServiceFilter] = useState<'all' | PortalTransferType>('all');
  const [selectedReq, setSelectedReq] = useState<PortalRequestDoc | null>(null);
  const [copiedAdminKey, setCopiedAdminKey] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<PortalRequestStatus>('pending');
  const [draftAssignee, setDraftAssignee] = useState('');
  const [draftReply, setDraftReply] = useState('');
  const [savingReq, setSavingReq] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  // Users state
  const [usersList, setUsersList] = useState<PortalUserDoc[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [editingUser, setEditingUser] = useState<PortalUserDoc | null>(null);
  const [draftRole, setDraftRole] = useState<PortalRole>('member');
  const [draftActive, setDraftActive] = useState(true);
  const [draftPerms, setDraftPerms] = useState<PortalPermission[]>([]);
  const [savingUser, setSavingUser] = useState(false);

  // Services state
  const [editingService, setEditingService] = useState<PortalServiceDoc | null>(null);
  const [isNewService, setIsNewService] = useState(false);
  const [savingService, setSavingService] = useState(false);

  // Settings state
  const [settingsDraft, setSettingsDraft] = useState<PortalSettingsDoc>(settings);
  const [savingSettings, setSavingSettings] = useState(false);

  // Reviews moderation state
  const [reviewsList, setReviewsList] = useState<PortalReviewDoc[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [confirmDeleteReviewId, setConfirmDeleteReviewId] = useState<string | null>(null);
  const [togglingReviewId, setTogglingReviewId] = useState<string | null>(null);
  const [showAddReviewModal, setShowAddReviewModal] = useState(false);
  const [newReviewName, setNewReviewName] = useState('');
  const [newReviewRating, setNewReviewRating] = useState(5);
  const [newReviewFrom, setNewReviewFrom] = useState('فودافون كاش');
  const [newReviewTo, setNewReviewTo] = useState('إنستاباي');
  const [newReviewAmount, setNewReviewAmount] = useState('');
  const [newReviewComment, setNewReviewComment] = useState('');
  const [newReviewApproved, setNewReviewApproved] = useState(true);
  const [savingNewReview, setSavingNewReview] = useState(false);

  // Side-toast feed moderation state
  const [feedItems, setFeedItems] = useState<PortalPublicFeedDoc[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [feedBusyId, setFeedBusyId] = useState<string | null>(null);
  const [confirmDeleteFeedId, setConfirmDeleteFeedId] = useState<string | null>(null);

  // Unread member messages count for tab badge
  const [threadItems, setThreadItems] = useState<PortalThreadDoc[]>([]);
  const unreadMessagesCount = useMemo(
    () => threadItems.reduce((sum, t) => sum + (t.unreadByStaff || 0), 0),
    [threadItems]
  );

  useEffect(() => {
    setSettingsDraft(settings);
  }, [settings]);

  useEffect(() => {
    if (!availableTabs.some((t) => t.id === activeTab) && availableTabs.length > 0) {
      setActiveTab(availableTabs[0].id);
    }
  }, [availableTabs, activeTab]);

  // Subscribe all requests when permitted
  useEffect(() => {
    if (!canViewRequests) return;
    setLoadingReqs(true);
    const unsub = subscribeAllPortalRequests(
      (list) => {
        setRequests(list);
        setLoadingReqs(false);
      },
      (err) => {
        console.error('Failed to subscribe portalRequests:', err);
        setLoadingReqs(false);
        setNotice({ type: 'err', text: 'تعذر تحميل قائمة الطلبات. تحقق من صلاحياتك.' });
      }
    );
    return () => unsub();
  }, [canViewRequests]);

  // Subscribe all reviews when permitted for moderation
  useEffect(() => {
    if (!canModerateReviews) return;
    setLoadingReviews(true);
    const unsub = subscribeAllPortalReviews(
      (list) => {
        setReviewsList(list);
        setLoadingReviews(false);
      },
      (err) => {
        console.warn('Failed to subscribe portalReviews:', err);
        setLoadingReviews(false);
      }
    );
    return () => unsub();
  }, [canModerateReviews]);

  // Subscribe all side-toast feed items (including paused) for moderation
  useEffect(() => {
    if (!canManageFeed) return;
    setLoadingFeed(true);
    const unsub = subscribeAllPortalPublicFeed(
      (list) => {
        setFeedItems(list);
        setLoadingFeed(false);
      },
      (err) => {
        console.warn('Failed to subscribe portalPublicFeed:', err);
        setLoadingFeed(false);
      }
    );
    return () => unsub();
  }, [canManageFeed]);

  // Subscribe portal threads strictly for staff unread counter badge
  useEffect(() => {
    if (!canAccessMessages) return;
    const unsub = subscribeAllPortalThreads(
      (list) => setThreadItems(list),
      (err) => console.warn('Failed to subscribe portalThreads badge:', err)
    );
    return () => unsub();
  }, [canAccessMessages]);

  const handleToggleFeedPaused = async (item: PortalPublicFeedDoc) => {
    if (!canManageFeed) return;
    setFeedBusyId(item.id);
    setNotice(null);
    try {
      await setPortalPublicFeedPaused(item.id, !item.isPaused);
      setNotice({
        type: 'ok',
        text: item.isPaused
          ? 'تم إعادة إظهار الإشعار للزوار.'
          : 'تم تعليق الإشعار وإخفاؤه مؤقتاً عن الزوار.',
      });
    } catch {
      setNotice({ type: 'err', text: 'تعذر تحديث حالة الإشعار الجانبي.' });
    } finally {
      setFeedBusyId(null);
    }
  };

  const handleDeleteFeed = async (feedId: string) => {
    if (!canManageFeed) return;
    setFeedBusyId(feedId);
    setNotice(null);
    try {
      await deletePortalPublicFeed(feedId);
      setConfirmDeleteFeedId(null);
      setNotice({ type: 'ok', text: 'تم حذف الإشعار الجانبي نهائياً.' });
    } catch {
      setNotice({ type: 'err', text: 'تعذر حذف الإشعار الجانبي.' });
    } finally {
      setFeedBusyId(null);
    }
  };

  const loadUsers = async () => {
    if (!canViewUsers && !canManageUsers) return;
    setLoadingUsers(true);
    setNotice(null);
    try {
      const list = await fetchAllPortalUsers();
      setUsersList(list);
    } catch {
      setNotice({ type: 'err', text: 'تعذر تحميل قائمة الأعضاء.' });
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'users' && usersList.length === 0) {
      void loadUsers();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const filteredRequests = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (reqStatusFilter !== 'all' && r.status !== reqStatusFilter) return false;
      if (reqServiceFilter !== 'all' && r.serviceType !== reqServiceFilter) return false;
      if (!q) return true;
      const receiverMatch = getRequestReceivers(r).some(
        (rec) =>
          rec.account.toLowerCase().includes(q) ||
          rec.partyName.toLowerCase().includes(q)
      );
      return (
        r.refCode.toLowerCase().includes(q) ||
        r.ownerName.toLowerCase().includes(q) ||
        r.ownerEmail.toLowerCase().includes(q) ||
        r.ownerPhone.toLowerCase().includes(q) ||
        r.accountOrWallet.toLowerCase().includes(q) ||
        r.referenceNumber.toLowerCase().includes(q) ||
        receiverMatch
      );
    });
  }, [requests, reqSearch, reqStatusFilter, reqServiceFilter]);

  const reqCounts = useMemo(() => {
    const pending = requests.filter((r) => r.status === 'pending').length;
    const reviewing = requests.filter((r) => r.status === 'reviewing' || r.status === 'approved').length;
    const completed = requests.filter((r) => r.status === 'completed').length;
    return { total: requests.length, pending, reviewing, completed };
  }, [requests]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return usersList;
    return usersList.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q)
    );
  }, [usersList, userSearch]);

  const openRequestEditor = (req: PortalRequestDoc) => {
    setSelectedReq(req);
    setDraftStatus(req.status);
    setDraftAssignee(req.assignedToName || currentUser.displayName);
    setDraftReply(req.adminReply);
    setNotice(null);
  };

  const handleSaveRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReq) return;
    const patch: { status?: PortalRequestStatus; adminReply?: string; assignedToName?: string } = {};
    if (canManageStatus) {
      patch.status = draftStatus;
      patch.assignedToName = draftAssignee;
    }
    if (canReply) {
      patch.adminReply = draftReply;
    }
    if (Object.keys(patch).length === 0) return;

    setSavingReq(true);
    setNotice(null);
    try {
      await updatePortalRequestStaff(currentUser, selectedReq.id, patch, selectedReq);
      setSelectedReq(null);
      setNotice({ type: 'ok', text: 'تم تحديث حالة الطلب والرد بنجاح.' });
    } catch {
      setNotice({ type: 'err', text: 'تعذر تحديث الطلب. تأكد من الصلاحيات الممنوحة لحسابك.' });
    } finally {
      setSavingReq(false);
    }
  };

  const handleDeleteRequest = async (reqId: string) => {
    setNotice(null);
    try {
      await deletePortalRequest(reqId);
      setConfirmDeleteId(null);
      if (selectedReq?.id === reqId) setSelectedReq(null);
      setNotice({ type: 'ok', text: 'تم حذف الطلب نهائياً.' });
    } catch {
      setNotice({ type: 'err', text: 'تعذر حذف الطلب.' });
    }
  };

  const handleExportExcel = () => {
    const rows = filteredRequests.map((r) => ({
      'الرقم المرجعي': r.refCode,
      'الحالة': PORTAL_STATUS_META[r.status].label,
      'العضو': r.ownerName,
      'البريد الإلكتروني': r.ownerEmail,
      'الهاتف': r.ownerPhone,
      'القناة': r.serviceName,
      'نوع العملية': PORTAL_DIRECTION_LABELS[r.direction],
      'المبلغ': r.amountValue,
      'العملة': r.currency,
      'نسبة العمولة %': r.feePercent ?? 0,
      'قيمة العمولة': r.feeAmount ?? 0,
      'صافي المستلم': r.netAmount ?? r.amountValue,
      'المحفظة / الحساب': r.accountOrWallet,
      'اسم المُحوّل منه': r.partyName,
      'القناة البديلة': r.targetServiceType ? PORTAL_TRANSFER_TYPE_LABELS[r.targetServiceType] : '',
      'الحساب البديل': formatReceiverAccountsText(getRequestReceivers(r), r.currency),
      'اسم المستفيد المستقبل': getRequestReceivers(r).map((x) => x.partyName).filter(Boolean).join(' | '),
      'مرفق إيصال': r.proofImageData ? 'نعم' : 'لا',
      'مرجع التحويل': r.referenceNumber,
      'الملاحظات': r.notes,
      'رد المشرف': r.adminReply,
      'المسؤول': r.assignedToName,
      'تاريخ الإنشاء': r.createdAtCairo,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'طلبات الزوار');
    XLSX.writeFile(wb, `visitor-requests-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const openUserEditor = (target: PortalUserDoc) => {
    setEditingUser(target);
    setDraftRole(target.role);
    setDraftActive(target.isActive);
    setDraftPerms(target.role === 'admin' ? [...PORTAL_PERMISSIONS] : [...target.permissions]);
    setNotice(null);
  };

  const toggleDraftPerm = (perm: PortalPermission) => {
    setDraftPerms((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingUser(true);
    setNotice(null);
    try {
      const permsToSave =
        draftRole === 'admin'
          ? [...PORTAL_PERMISSIONS]
          : draftRole === 'member'
          ? []
          : draftPerms;
      await updatePortalUserAdmin(editingUser.uid, {
        role: draftRole,
        isActive: draftActive,
        permissions: permsToSave,
      });
      setUsersList((prev) =>
        prev.map((u) =>
          u.uid === editingUser.uid
            ? { ...u, role: draftRole, isActive: draftActive, permissions: permsToSave }
            : u
        )
      );
      setEditingUser(null);
      setNotice({ type: 'ok', text: 'تم تحديث دور وصلاحيات العضو بنجاح.' });
    } catch {
      setNotice({ type: 'err', text: 'تعذر حفظ تعديلات العضو. قد لا تملك الصلاحية لهذا الدور.' });
    } finally {
      setSavingUser(false);
    }
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingService) return;
    const cleanId = editingService.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) {
      setNotice({ type: 'err', text: 'معرف الخدمة يجب أن يحتوي على أحرف إنجليزية أو أرقام.' });
      return;
    }
    setSavingService(true);
    setNotice(null);
    try {
      if (!servicesFromFirestore) {
        await seedDefaultPortalServices();
      }
      const saved = await savePortalService({ ...editingService, id: cleanId });
      const nextList = services.some((s) => s.id === saved.id)
        ? services.map((s) => (s.id === saved.id ? saved : s))
        : [...services, saved];
      nextList.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ar'));
      onServicesUpdated(nextList, true);
      setEditingService(null);
      setIsNewService(false);
      setNotice({ type: 'ok', text: 'تم حفظ بيانات المحفظة والربط بنجاح.' });
    } catch {
      setNotice({ type: 'err', text: 'تعذر حفظ بيانات الخدمة.' });
    } finally {
      setSavingService(false);
    }
  };

  const handleDeleteService = async (svcId: string) => {
    setNotice(null);
    try {
      await deletePortalService(svcId);
      onServicesUpdated(
        services.filter((s) => s.id !== svcId),
        true
      );
      setNotice({ type: 'ok', text: 'تم حذف الخدمة من البوابة.' });
    } catch {
      setNotice({ type: 'err', text: 'تعذر حذف الخدمة.' });
    }
  };

  const handleToggleReview = async (rev: PortalReviewDoc) => {
    setTogglingReviewId(rev.id);
    setNotice(null);
    try {
      await setPortalReviewApproved(rev.id, !rev.isApproved);
      setNotice({
        type: 'ok',
        text: rev.isApproved ? 'تم إخفاء التعليق عن الزوار.' : 'تم إظهار التعليق للزوار.',
      });
    } catch {
      setNotice({ type: 'err', text: 'تعذر تحديث حالة التعليق.' });
    } finally {
      setTogglingReviewId(null);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    setNotice(null);
    try {
      await deletePortalReview(reviewId);
      setConfirmDeleteReviewId(null);
      setNotice({ type: 'ok', text: 'تم حذف التعليق نهائياً.' });
    } catch {
      setNotice({ type: 'err', text: 'تعذر حذف التعليق.' });
    }
  };

  const openAddReviewModal = () => {
    setNewReviewName('');
    setNewReviewRating(5);
    setNewReviewFrom(services[0]?.name || 'فودافون كاش');
    setNewReviewTo(services[1]?.name || services[0]?.name || 'إنستاباي');
    setNewReviewAmount('');
    setNewReviewComment('');
    setNewReviewApproved(true);
    setShowAddReviewModal(true);
    setNotice(null);
  };

  const handleCreateAdminReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingNewReview(true);
    setNotice(null);
    try {
      await createAdminPortalReview(currentUser, {
        reviewerName: newReviewName,
        rating: newReviewRating,
        fromServiceName: newReviewFrom,
        toServiceName: newReviewTo,
        amountSummary: newReviewAmount,
        comment: newReviewComment,
        isApproved: newReviewApproved,
      });
      setShowAddReviewModal(false);
      setNotice({ type: 'ok', text: 'تم إضافة التعليق بنجاح بوسم «مُضاف بواسطة الإدارة».' });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'تعذر حفظ التعليق حالياً.',
      });
    } finally {
      setSavingNewReview(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setNotice(null);
    try {
      const saved = await savePortalSettings({
        portalTitle: settingsDraft.portalTitle,
        welcomeMessage: settingsDraft.welcomeMessage,
        workingHours: settingsDraft.workingHours,
        contactWhatsApp: settingsDraft.contactWhatsApp,
        contactPhone: settingsDraft.contactPhone,
        noticeBanner: settingsDraft.noticeBanner,
        isOpen: settingsDraft.isOpen,
        defaultCommissionPercent: settingsDraft.defaultCommissionPercent ?? DEFAULT_COMMISSION_PERCENT,
        defaultMinCommissionEgp: Math.max(
          0,
          Math.min(100000, Number(settingsDraft.defaultMinCommissionEgp ?? DEFAULT_MIN_COMMISSION_EGP) || 0)
        ),
        defaultMinAmountEgp: settingsDraft.defaultMinAmountEgp ?? DEFAULT_MIN_AMOUNT_EGP,
        disclaimerText: settingsDraft.disclaimerText ?? DEFAULT_DISCLAIMER_TEXT,
        showLiveFeedToasts: settingsDraft.showLiveFeedToasts !== false,
        liveFeedIntervalSec: Math.max(15, Math.min(600, Math.round(Number(settingsDraft.liveFeedIntervalSec ?? 45) || 45))),
        liveFeedSoundEnabled: settingsDraft.liveFeedSoundEnabled !== false,
        adibIban: (settingsDraft.adibIban ?? '').trim(),
        adibBeneficiaryName: (settingsDraft.adibBeneficiaryName ?? '').trim(),
        bopAccountIls: (settingsDraft.bopAccountIls ?? '').trim(),
        bopAccountUsd: (settingsDraft.bopAccountUsd ?? '').trim(),
        bopPhone: (settingsDraft.bopPhone ?? '').trim(),
        bopBeneficiaryName: (settingsDraft.bopBeneficiaryName ?? '').trim(),
        bankPalestineCommissionPercent: Math.max(
          0,
          Math.min(50, Number(settingsDraft.bankPalestineCommissionPercent ?? BANK_PALESTINE_COMMISSION_PERCENT) || 0)
        ),
        walletToInstapayCommissionPercent: Math.max(
          0,
          Math.min(50, Number(settingsDraft.walletToInstapayCommissionPercent ?? WALLET_TO_INSTAPAY_COMMISSION_PERCENT) || 0)
        ),
        walletToInstapayMinAmountEgp: Math.max(
          0,
          Math.min(1000000, Number(settingsDraft.walletToInstapayMinAmountEgp ?? WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP) || 0)
        ),
        walletToInstapayMinCommissionEgp: Math.max(
          0,
          Math.min(100000, Number(settingsDraft.walletToInstapayMinCommissionEgp ?? WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP) || 0)
        ),
        useLiveFxRates: settingsDraft.useLiveFxRates !== false,
        usdToEgpRate: Math.max(0, Math.min(10000, Number(settingsDraft.usdToEgpRate ?? 0) || 0)),
        ilsToEgpRate: Math.max(0, Math.min(10000, Number(settingsDraft.ilsToEgpRate ?? 0) || 0)),
      });
      onSettingsUpdated(saved);
      setNotice({ type: 'ok', text: 'تم حفظ إعدادات البوابة بنجاح.' });
    } catch {
      setNotice({ type: 'err', text: 'تعذر حفظ الإعدادات.' });
    } finally {
      setSavingSettings(false);
    }
  };

  if (availableTabs.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
        <Shield className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-900">لا توجد صلاحيات إدارية مفعّلة</h3>
        <p className="text-sm text-slate-500 mt-1">
          تواصل مع المدير العام لمنح حسابك الصلاحيات المطلوبة.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Admin sub-navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">لوحة إدارة البوابة</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            الدور الحالي: <span className="font-semibold text-slate-700">{PORTAL_ROLE_LABELS[currentUser.role]}</span>
            <span aria-hidden="true"> · </span>
            الصلاحيات المفعّلة:{' '}
            <span className="font-mono-num text-slate-700">
              {currentUser.role === 'admin' ? PORTAL_PERMISSIONS.length : currentUser.permissions.length}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {availableTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {tab.id === 'messages' && unreadMessagesCount > 0 && (
                  <span
                    className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold font-mono-num ${
                      active ? 'bg-white text-teal-800' : 'bg-rose-600 text-white'
                    }`}
                  >
                    {unreadMessagesCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-lg border text-sm flex items-center justify-between gap-2 ${
            notice.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================== REQUESTS TAB ==================== */}
      {activeTab === 'requests' && (
        <div className="space-y-4">
          {!canViewRequests ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
              تحتاج إلى صلاحية «عرض جميع الطلبات» للاطلاع على القائمة.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-x divide-x-reverse divide-slate-200">
                <div className="p-4">
                  <div className="text-xs text-slate-500">إجمالي الطلبات</div>
                  <div className="text-2xl font-bold font-mono-num text-slate-900 mt-1">{reqCounts.total}</div>
                </div>
                <div className="p-4">
                  <div className="text-xs text-slate-500">قيد الانتظار</div>
                  <div className="text-2xl font-bold font-mono-num text-amber-700 dark:text-amber-400 mt-1">
                    {reqCounts.pending}
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-xs text-slate-500">جاري التنفيذ</div>
                  <div className="text-2xl font-bold font-mono-num text-sky-700 dark:text-sky-400 mt-1">
                    {reqCounts.reviewing}
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-xs text-slate-500">مكتمل</div>
                  <div className="text-2xl font-bold font-mono-num text-emerald-700 dark:text-emerald-400 mt-1">
                    {reqCounts.completed}
                  </div>
                </div>
              </div>

              <div className="flex flex-col md:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={reqSearch}
                    onChange={(e) => setReqSearch(e.target.value)}
                    placeholder="بحث بالمرجع أو الاسم أو البريد أو المحفظة..."
                    className="w-full h-10 pr-9 pl-3 rounded-lg border border-slate-200 bg-white text-sm"
                  />
                </div>
                <select
                  value={reqStatusFilter}
                  onChange={(e) => setReqStatusFilter(e.target.value as 'all' | PortalRequestStatus)}
                  className="h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm"
                >
                  <option value="all">كل الحالات</option>
                  {(Object.keys(PORTAL_STATUS_META) as PortalRequestStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {PORTAL_STATUS_META[st].label}
                    </option>
                  ))}
                </select>
                <select
                  value={reqServiceFilter}
                  onChange={(e) => setReqServiceFilter(e.target.value as 'all' | PortalTransferType)}
                  className="h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm"
                >
                  <option value="all">كل القنوات</option>
                  {(Object.keys(PORTAL_TRANSFER_TYPE_LABELS) as PortalTransferType[]).map((t) => (
                    <option key={t} value={t}>
                      {PORTAL_TRANSFER_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={filteredRequests.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  تصدير Excel
                </button>
              </div>

              {loadingReqs ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  جارٍ تحميل الطلبات...
                </div>
              ) : filteredRequests.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                  لا توجد طلبات مطابقة للبحث.
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-sm text-right">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="py-3 px-4 font-semibold whitespace-nowrap">المرجع</th>
                        <th className="py-3 px-4 font-semibold whitespace-nowrap">العضو</th>
                        <th className="py-3 px-4 font-semibold whitespace-nowrap">القناة والعملية</th>
                        <th className="py-3 px-4 font-semibold whitespace-nowrap">المبلغ</th>
                        <th className="py-3 px-4 font-semibold whitespace-nowrap">الحالة</th>
                        <th className="py-3 px-4 font-semibold whitespace-nowrap">التاريخ</th>
                        <th className="py-3 px-4 font-semibold whitespace-nowrap">إجراء</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRequests.map((req) => {
                        const st = PORTAL_STATUS_META[req.status];
                        return (
                          <tr key={req.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                              {req.refCode}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900 whitespace-nowrap">{req.ownerName}</div>
                              <div className="text-xs text-slate-500 font-mono-num truncate max-w-[180px]">
                                {req.ownerPhone || req.ownerEmail}
                              </div>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="text-slate-900">{req.serviceName}</div>
                              <div className="text-xs text-slate-500">{PORTAL_DIRECTION_LABELS[req.direction]}</div>
                            </td>
                            <td className="py-3 px-4 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                              <div>{req.amountValue.toLocaleString('en-US')} {req.currency}</div>
                              {req.proofImageData && (
                                <div className="text-[11px] font-sans font-medium text-teal-700 mt-0.5">
                                  مرفق إيصال
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${st.textClass}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                                {st.label}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                              {req.createdAtCairo}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openRequestEditor(req)}
                                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer"
                                >
                                  معالجة
                                </button>
                                {canDeleteReq &&
                                  (confirmDeleteId === req.id ? (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteRequest(req.id)}
                                      className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium cursor-pointer"
                                    >
                                      تأكيد
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(req.id)}
                                      className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                                      title="حذف الطلب"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== MESSAGES TAB ==================== */}
      {activeTab === 'messages' && canAccessMessages && (
        <PortalChatPanel mode="staff" currentUser={currentUser} />
      )}

      {/* ==================== USERS & PERMISSIONS TAB ==================== */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="بحث بالاسم أو البريد أو الهاتف..."
                className="w-full h-10 pr-9 pl-3 rounded-lg border border-slate-200 bg-white text-sm"
              />
            </div>
            <button
              type="button"
              onClick={loadUsers}
              disabled={loadingUsers}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
              تحديث القائمة
            </button>
          </div>

          {loadingUsers ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              جارٍ تحميل الأعضاء...
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              لا يوجد أعضاء مسجلون بعد.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">العضو</th>
                    <th className="py-3 px-4 font-semibold">البريد الإلكتروني</th>
                    <th className="py-3 px-4 font-semibold">الدور</th>
                    <th className="py-3 px-4 font-semibold">الحالة</th>
                    <th className="py-3 px-4 font-semibold">الصلاحيات</th>
                    <th className="py-3 px-4 font-semibold">آخر دخول</th>
                    {canManageUsers && <th className="py-3 px-4 font-semibold">إجراء</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => {
                    const isRootAdmin = u.email.toLowerCase() === PORTAL_BOOT_ADMIN_EMAIL.toLowerCase();
                    const canEditTarget =
                      canManageUsers &&
                      !isRootAdmin &&
                      (currentUser.role === 'admin' || u.role !== 'admin');
                    return (
                      <tr key={u.uid} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-medium text-slate-900">{u.displayName}</div>
                          {u.phone && <div className="text-xs font-mono-num text-slate-500">{u.phone}</div>}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-xs text-slate-700 whitespace-nowrap">
                          {u.email}
                        </td>
                        <td className="py-3 px-4 text-xs font-semibold text-slate-800 whitespace-nowrap">
                          {PORTAL_ROLE_LABELS[u.role]}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs">
                          <span className={u.isActive ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                            {u.isActive ? 'نشط' : 'موقوف'}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                          {u.role === 'admin' ? `${PORTAL_PERMISSIONS.length}/${PORTAL_PERMISSIONS.length}` : u.permissions.length}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-xs text-slate-500 whitespace-nowrap">
                          {u.lastLoginCairo || '-'}
                        </td>
                        {canManageUsers && (
                          <td className="py-3 px-4 whitespace-nowrap">
                            {canEditTarget ? (
                              <button
                                type="button"
                                onClick={() => openUserEditor(u)}
                                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer"
                              >
                                الصلاحيات
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">محمي</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== WALLETS & ROUTING TAB ==================== */}
      {activeTab === 'services' && (
        <PortalWalletsManager
          services={services}
          servicesFromFirestore={servicesFromFirestore}
          defaultCommissionPercent={settings.defaultCommissionPercent ?? DEFAULT_COMMISSION_PERCENT}
          defaultMinAmountEgp={settings.defaultMinAmountEgp ?? DEFAULT_MIN_AMOUNT_EGP}
          onServicesUpdated={onServicesUpdated}
          onNotify={setNotice}
          onDeleteService={handleDeleteService}
          onOpenEditService={(svc) => {
            setIsNewService(false);
            setEditingService({ ...svc });
          }}
          onOpenNewService={() => {
            setIsNewService(true);
            setEditingService({
              id: `custom_${Date.now().toString(36)}`,
              name: '',
              shortCode: 'other',
              category: 'other',
              description: '',
              feeLabel: 'عمولة مخصصة',
              minAmountText: '',
              maxAmountText: '',
              processingTime: '',
              instructions: '',
              supportedDirections: ['receive', 'send', 'exchange'],
              isEnabled: true,
              sortOrder: services.length + 1,
              updatedAtCairo: '',
              updatedAtMs: 0,
              availableAmountText: '',
              dailyLimitText: '',
              commissionPercent: settings.defaultCommissionPercent ?? DEFAULT_COMMISSION_PERCENT,
              minAmountValue: settings.defaultMinAmountEgp ?? DEFAULT_MIN_AMOUNT_EGP,
              receivingAccount: '',
              allowedTargetTypes: undefined,
            });
          }}
        />
      )}

      {/* ==================== REVIEWS MODERATION TAB ==================== */}
      {activeTab === 'reviews' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">التعليقات والتقييمات</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                إدارة تعليقات العملاء المرتبطة بالطلبات المكتملة، أو إضافة آراء عملاء حقيقية واردة خارج الموقع (مع توضيح أنها مضافة بواسطة الإدارة).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-mono-num text-slate-600 bg-white border border-slate-200 px-3 py-2 rounded-lg">
                {reviewsList.length} تعليق
              </span>
              <button
                type="button"
                onClick={openAddReviewModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة تعليق
              </button>
            </div>
          </div>

          {loadingReviews ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              جارٍ تحميل التعليقات...
            </div>
          ) : reviewsList.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              لا توجد تعليقات حتى الآن.
            </div>
          ) : (
            <div className="space-y-3">
              {reviewsList.map((rev) => (
                <div
                  key={rev.id}
                  className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                >
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <span className="font-bold text-slate-900">{rev.reviewerName}</span>
                      <span className="font-mono-num text-slate-500">{rev.refCode}</span>
                      <span
                        className={`text-[11px] font-medium ${
                          rev.source === 'admin'
                            ? 'text-slate-600'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {rev.source === 'admin' ? 'مُضاف بواسطة الإدارة' : 'عملية مكتملة موثقة'}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            className={`w-3.5 h-3.5 ${
                              s <= rev.rating
                                ? 'fill-amber-400 text-amber-500'
                                : 'text-slate-200 dark:text-slate-700'
                            }`}
                          />
                        ))}
                      </span>
                      <span
                        className={`font-semibold ${
                          rev.isApproved
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {rev.isApproved ? 'ظاهر للزوار' : 'مخفي'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                      {rev.comment}
                    </p>
                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                      <span>
                        {rev.fromServiceName}
                        {rev.toServiceName && rev.toServiceName !== rev.fromServiceName
                          ? ` ← ${rev.toServiceName}`
                          : ''}
                      </span>
                      {rev.amountSummary && <span className="font-mono-num">{rev.amountSummary}</span>}
                      <span className="font-mono-num">{rev.createdAtCairo}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={togglingReviewId === rev.id}
                      onClick={() => handleToggleReview(rev)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      {rev.isApproved ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      {rev.isApproved ? 'إخفاء' : 'إظهار'}
                    </button>
                    {confirmDeleteReviewId === rev.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeleteReview(rev.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          تأكيد
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteReviewId(null)}
                          className="px-2 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs cursor-pointer"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteReviewId(rev.id)}
                        className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                        title="حذف التعليق"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== SETTINGS TAB ==================== */}
      {activeTab === 'settings' && (
        <div className="space-y-6 max-w-2xl">
        <form
          onSubmit={handleSaveSettings}
          className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div>
              <div className="text-sm font-semibold text-slate-900">استقبال طلبات التحويل</div>
              <div className="text-xs text-slate-500 mt-0.5">
                عند الإغلاق سيظهر للزوار أن الخدمة متوقفة مؤقتاً مع إمكانية متابعة الطلبات السابقة.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800">
              <input
                type="checkbox"
                checked={settingsDraft.isOpen}
                onChange={(e) => setSettingsDraft((d) => ({ ...d, isOpen: e.target.checked }))}
                className="w-4 h-4 accent-teal-700"
              />
              {settingsDraft.isOpen ? 'مفتوح' : 'مغلق'}
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">اسم البوابة</label>
            <input
              type="text"
              required
              maxLength={120}
              value={settingsDraft.portalTitle}
              onChange={(e) => setSettingsDraft((d) => ({ ...d, portalTitle: e.target.value }))}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">الرسالة الترحيبية</label>
            <textarea
              rows={2}
              maxLength={500}
              value={settingsDraft.welcomeMessage}
              onChange={(e) => setSettingsDraft((d) => ({ ...d, welcomeMessage: e.target.value }))}
              className="w-full p-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">مواعيد العمل</label>
            <input
              type="text"
              maxLength={200}
              value={settingsDraft.workingHours}
              onChange={(e) => setSettingsDraft((d) => ({ ...d, workingHours: e.target.value }))}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">رقم واتساب (اختياري)</label>
              <input
                type="tel"
                maxLength={40}
                value={settingsDraft.contactWhatsApp}
                onChange={(e) => setSettingsDraft((d) => ({ ...d, contactWhatsApp: e.target.value }))}
                placeholder="201xxxxxxxxx"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">رقم هاتف التواصل (اختياري)</label>
              <input
                type="tel"
                maxLength={40}
                value={settingsDraft.contactPhone}
                onChange={(e) => setSettingsDraft((d) => ({ ...d, contactPhone: e.target.value }))}
                placeholder="01xxxxxxxxx"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">شريط تنبيه للزوار (اختياري)</label>
            <input
              type="text"
              maxLength={400}
              value={settingsDraft.noticeBanner}
              onChange={(e) => setSettingsDraft((d) => ({ ...d, noticeBanner: e.target.value }))}
              placeholder="مثال: سرعة التنفيذ اليوم قد تتأخر قليلاً بسبب تحديثات البنوك"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                نسبة العمولة الافتراضية (%)
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={50}
                value={settingsDraft.defaultCommissionPercent ?? DEFAULT_COMMISSION_PERCENT}
                onChange={(e) =>
                  setSettingsDraft((d) => ({
                    ...d,
                    defaultCommissionPercent: Number(e.target.value),
                  }))
                }
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                الحد الأدنى للعمولة (ج.م)
              </label>
              <input
                type="number"
                step="1"
                min={0}
                max={100000}
                value={settingsDraft.defaultMinCommissionEgp ?? DEFAULT_MIN_COMMISSION_EGP}
                onChange={(e) =>
                  setSettingsDraft((d) => ({
                    ...d,
                    defaultMinCommissionEgp: Number(e.target.value),
                  }))
                }
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                يُطبّق تلقائياً إذا كانت النسبة أقل من هذا المبلغ.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                أقل مبلغ افتراضي للتحويل (ج.م)
              </label>
              <input
                type="number"
                step="1"
                min={1}
                max={1000000}
                value={settingsDraft.defaultMinAmountEgp ?? DEFAULT_MIN_AMOUNT_EGP}
                onChange={(e) =>
                  setSettingsDraft((d) => ({
                    ...d,
                    defaultMinAmountEgp: Number(e.target.value),
                  }))
                }
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-4">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                إعدادات البنوك (أبوظبي الإسلامي / بنك فلسطين) والعمولات الثابتة وأسعار الصرف
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                تظهر بيانات بنك أبوظبي الإسلامي (IBAN) عند اختيار الجنيه المصري، وبيانات بنك فلسطين (حساب شيكل / دولار أو رقم هاتف) عند اختيار الشيكل أو الدولار.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              <div className="sm:col-span-2 text-xs font-bold text-slate-800">
                بنك أبوظبي الإسلامي (ADIB) — جنيه مصري (EGP)
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  رقم الآيبان (IBAN)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  dir="ltr"
                  placeholder="EG..."
                  value={settingsDraft.adibIban ?? ''}
                  onChange={(e) => setSettingsDraft((d) => ({ ...d, adibIban: e.target.value }))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  اسم المستفيد (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={settingsDraft.adibBeneficiaryName ?? ''}
                  onChange={(e) => setSettingsDraft((d) => ({ ...d, adibBeneficiaryName: e.target.value }))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              <div className="sm:col-span-2 text-xs font-bold text-slate-800">
                بنك فلسطين — شيكل (ILS) أو دولار (USD)
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  رقم الحساب بالشيكل (ILS)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  dir="ltr"
                  value={settingsDraft.bopAccountIls ?? ''}
                  onChange={(e) => setSettingsDraft((d) => ({ ...d, bopAccountIls: e.target.value }))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  رقم الحساب بالدولار (USD)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  dir="ltr"
                  value={settingsDraft.bopAccountUsd ?? ''}
                  onChange={(e) => setSettingsDraft((d) => ({ ...d, bopAccountUsd: e.target.value }))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  رقم هاتف التحويل لبنك فلسطين
                </label>
                <input
                  type="text"
                  maxLength={40}
                  dir="ltr"
                  placeholder="059..."
                  value={settingsDraft.bopPhone ?? ''}
                  onChange={(e) => setSettingsDraft((d) => ({ ...d, bopPhone: e.target.value }))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  اسم المستفيد (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={settingsDraft.bopBeneficiaryName ?? ''}
                  onChange={(e) => setSettingsDraft((d) => ({ ...d, bopBeneficiaryName: e.target.value }))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  عمولة بنك فلسطين (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={50}
                  value={settingsDraft.bankPalestineCommissionPercent ?? BANK_PALESTINE_COMMISSION_PERCENT}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      bankPalestineCommissionPercent: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  ثابتة في الاتجاهين (تُخصم بعملة الإرسال).
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  محافظ ← إنستا باي (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={50}
                  value={settingsDraft.walletToInstapayCommissionPercent ?? WALLET_TO_INSTAPAY_COMMISSION_PERCENT}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      walletToInstapayCommissionPercent: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  الحد الأدنى محافظ ← إنستا باي (ج.م)
                </label>
                <input
                  type="number"
                  step="1"
                  min={0}
                  max={1000000}
                  value={settingsDraft.walletToInstapayMinAmountEgp ?? WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      walletToInstapayMinAmountEgp: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  أقل عمولة محافظ ← إنستا باي (ج.م)
                </label>
                <input
                  type="number"
                  step="1"
                  min={0}
                  max={100000}
                  value={settingsDraft.walletToInstapayMinCommissionEgp ?? WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      walletToInstapayMinCommissionEgp: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end bg-teal-50/40 border border-teal-200/70 rounded-lg p-3.5">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer pb-2">
                <input
                  type="checkbox"
                  checked={settingsDraft.useLiveFxRates !== false}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      useLiveFxRates: e.target.checked,
                    }))
                  }
                  className="w-4 h-4 accent-teal-700"
                />
                استخدام سعر الصرف الفوري المباشر
              </label>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  تثبيت سعر الدولار (EGP) — اختياري
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={10000}
                  value={settingsDraft.usdToEgpRate ?? 0}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      usdToEgpRate: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  اتركه 0 لاستخدام السعر المباشر تلقائياً.
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  تثبيت سعر الشيكل (EGP) — اختياري
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={10000}
                  value={settingsDraft.ilsToEgpRate ?? 0}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      ilsToEgpRate: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  اتركه 0 لاستخدام السعر المباشر تلقائياً.
                </p>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              نص التنويه وإخلاء المسؤولية
            </label>
            <textarea
              rows={3}
              maxLength={1000}
              value={settingsDraft.disclaimerText ?? DEFAULT_DISCLAIMER_TEXT}
              onChange={(e) => setSettingsDraft((d) => ({ ...d, disclaimerText: e.target.value }))}
              className="w-full p-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900">إشعارات العمليات المكتملة الجانبية</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                تعرض للزوار العمليات المكتملة فعلياً فقط مع تشفير الأرقام بالنجوم وتكرار لطيف بين حين وآخر.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer text-xs font-semibold text-slate-800">
                <input
                  type="checkbox"
                  checked={settingsDraft.showLiveFeedToasts !== false}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, showLiveFeedToasts: e.target.checked }))
                  }
                  className="w-4 h-4 accent-teal-700"
                />
                تفعيل إشعارات العمليات المكتملة الجانبية
              </label>

              <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer text-xs font-semibold text-slate-800">
                <input
                  type="checkbox"
                  checked={settingsDraft.liveFeedSoundEnabled !== false}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, liveFeedSoundEnabled: e.target.checked }))
                  }
                  className="w-4 h-4 accent-teal-700"
                />
                تشغيل صوت خفيف عند ظهور الإشعار
              </label>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="sm:w-64">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  مدة التكرار بين الإشعارات (بالثواني)
                </label>
                <input
                  type="number"
                  min={15}
                  max={600}
                  step={5}
                  value={settingsDraft.liveFeedIntervalSec ?? 45}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      liveFeedIntervalSec: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
              {onPreviewToast && (
                <button
                  type="button"
                  onClick={onPreviewToast}
                  className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-teal-700/40 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100/70 text-xs font-semibold cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5" />
                  معاينة شكل وصوت الإشعار
                </button>
              )}
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {savingSettings ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              حفظ الإعدادات
            </button>
          </div>
        </form>

        {/* Side-toast feed moderation card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                إدارة الإشعارات الجانبية الظاهرة ({feedItems.length})
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                يمكنك تعليق أي إشعار مؤقتاً لإخفائه عن الزوار، أو إعادة تفعيله، أو حذفه نهائياً.
              </p>
            </div>
            {loadingFeed && <Loader2 className="w-4 h-4 animate-spin text-teal-700" />}
          </div>

          {!loadingFeed && feedItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 py-8 text-center text-xs text-slate-500">
              لا توجد إشعارات جانبية مسجلة حالياً.
            </div>
          ) : (
            <div className="space-y-2.5">
              {feedItems.map((item) => {
                const isBusy = feedBusyId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-lg border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      item.isPaused
                        ? 'border-amber-200 bg-amber-50/40'
                        : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="min-w-0 space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num font-bold text-slate-900" dir="ltr">
                          {item.maskedNumber}
                        </span>
                        <span className="font-mono-num font-semibold text-teal-800">
                          {item.amountValue.toLocaleString('en-US')} {item.currency}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                            item.isPaused
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {item.isPaused ? 'معلّق' : 'ظاهر للزوار'}
                        </span>
                      </div>
                      <div className="text-slate-600">
                        من <strong className="text-slate-800">{item.fromServiceName}</strong> إلى{' '}
                        <strong className="text-slate-800">{item.toServiceName}</strong>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {item.completedAtCairo}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleFeedPaused(item)}
                        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-50 ${
                          item.isPaused
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : item.isPaused ? (
                          <Play className="w-3.5 h-3.5" />
                        ) : (
                          <Pause className="w-3.5 h-3.5" />
                        )}
                        {item.isPaused ? 'تفعيل' : 'تعليق'}
                      </button>

                      {confirmDeleteFeedId === item.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteFeed(item.id)}
                            className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            تأكيد
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteFeedId(null)}
                            className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteFeedId(item.id)}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          حذف
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        </div>
      )}

      {/* ==================== REQUEST EDITOR MODAL ==================== */}
      {selectedReq && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRequest}
            className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  معالجة الطلب <span className="font-mono-num">{selectedReq.refCode}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedReq.ownerName} · {selectedReq.ownerEmail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReq(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-1.5 text-slate-700">
              <div className="flex flex-wrap justify-between gap-2">
                <span>
                  الخدمة: <strong className="text-slate-900">{selectedReq.serviceName}</strong> ({PORTAL_DIRECTION_LABELS[selectedReq.direction]})
                </span>
                <span className="font-mono-num font-bold text-slate-900">
                  {selectedReq.amountValue.toLocaleString('en-US')} {selectedReq.currency}
                </span>
              </div>
              {Boolean(selectedReq.feeAmount && selectedReq.feeAmount > 0) && (
                <div className="flex flex-wrap justify-between gap-2 text-teal-800 dark:text-teal-300 font-medium">
                  <span>
                    العمولة ({selectedReq.feePercent ?? 0}%):{' '}
                    <span className="font-mono-num">{selectedReq.feeAmount?.toLocaleString('en-US')}</span>{' '}
                    {selectedReq.currency}
                  </span>
                  <span>
                    صافي المستحق للزائر:{' '}
                    <span className="font-mono-num font-bold">
                      {(selectedReq.netAmount ?? selectedReq.amountValue).toLocaleString('en-US')} {selectedReq.currency}
                    </span>
                  </span>
                </div>
              )}
              {selectedReq.targetCurrency &&
                selectedReq.targetCurrency !== selectedReq.currency &&
                typeof selectedReq.convertedNetAmount === 'number' &&
                selectedReq.convertedNetAmount > 0 && (
                  <div className="flex flex-wrap justify-between gap-2 rounded-md border border-teal-200 bg-teal-50/70 px-2.5 py-2 text-teal-900">
                    <span>
                      صافي التسليم بعد الصرف:{' '}
                      <strong className="font-mono-num">
                        {selectedReq.convertedNetAmount.toLocaleString('en-US')} {selectedReq.targetCurrency}
                      </strong>
                    </span>
                    {typeof selectedReq.exchangeRate === 'number' && selectedReq.exchangeRate > 0 && (
                      <span className="text-[11px] text-slate-700">
                        سعر الصرف:{' '}
                        <span className="font-mono-num font-semibold">
                          1 {selectedReq.targetCurrency === 'EGP' ? selectedReq.currency : selectedReq.targetCurrency} ≈{' '}
                          {selectedReq.exchangeRate.toLocaleString('en-US', { maximumFractionDigits: 4 })} EGP
                        </span>
                        {selectedReq.exchangeRateSource === 'manual'
                          ? ' (يدوي من الإدارة)'
                          : selectedReq.exchangeRateSource === 'live'
                            ? ' (مباشر فوري)'
                            : ''}
                      </span>
                    )}
                  </div>
                )}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-2">
                <div className="min-w-0">
                  {(selectedReq.fromBankName || selectedReq.fromBankCurrency || selectedReq.fromBankMethod) && (
                    <div className="text-[11px] font-semibold text-teal-800 mb-0.5">
                      {selectedReq.fromBankName || 'بنك'}
                      {selectedReq.fromBankCurrency ? ` (${selectedReq.fromBankCurrency})` : ''}
                      {selectedReq.fromBankMethod ? ` — ${PORTAL_BOP_METHOD_LABELS[selectedReq.fromBankMethod]}` : ''}
                    </div>
                  )}
                  <span className="text-slate-600">المُحوّل منه: </span>
                  <span className="font-mono-num font-semibold text-slate-900 break-all">
                    {selectedReq.accountOrWallet}
                  </span>
                  {selectedReq.partyName ? (
                    <span className="text-slate-600"> — باسم: {selectedReq.partyName}</span>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const srcKey = `adm-src-${selectedReq.id}`;
                    navigator.clipboard?.writeText(selectedReq.accountOrWallet).catch(() => {});
                    setCopiedAdminKey(srcKey);
                    setTimeout(() => setCopiedAdminKey((k) => (k === srcKey ? null : k)), 1500);
                  }}
                  className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedAdminKey === `adm-src-${selectedReq.id}` ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      تم النسخ
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      نسخ
                    </>
                  )}
                </button>
              </div>
              {selectedReq.direction === 'exchange' && selectedReq.targetServiceType && (() => {
                const recvList = getRequestReceivers(selectedReq);
                const receiveCurrency = selectedReq.targetCurrency || selectedReq.currency;
                return (
                  <div className="space-y-1.5 pt-1">
                    <div className="font-semibold text-slate-800">
                      المُستقبَل عليه ({selectedReq.toBankName || PORTAL_TRANSFER_TYPE_LABELS[selectedReq.targetServiceType]}
                      {selectedReq.toBankCurrency ? ` — ${selectedReq.toBankCurrency}` : ''}
                      {selectedReq.toBankMethod ? ` — ${PORTAL_BOP_METHOD_LABELS[selectedReq.toBankMethod]}` : ''})
                      {recvList.length > 1 ? ` — ${recvList.length} أرقام` : ''}
                    </div>
                    <div className="space-y-1.5">
                      {recvList.map((rec, idx) => {
                        const copyKey = `adm-rec-${selectedReq.id}-${idx}`;
                        return (
                          <div
                            key={copyKey}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-2"
                          >
                            <div className="min-w-0">
                              <div className="font-mono-num text-slate-900 font-semibold break-all">
                                {recvList.length > 1 ? `#${idx + 1}: ` : ''}
                                {rec.account}
                              </div>
                              <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2">
                                {rec.partyName && <span>باسم: {rec.partyName}</span>}
                                {typeof rec.amount === 'number' && rec.amount > 0 && (
                                  <span className="font-mono-num font-bold text-teal-800 dark:text-teal-300">
                                    {rec.amount.toLocaleString('en-US')} {receiveCurrency}
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(rec.account).catch(() => {});
                                setCopiedAdminKey(copyKey);
                                setTimeout(() => setCopiedAdminKey((k) => (k === copyKey ? null : k)), 1500);
                              }}
                              className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              {copiedAdminKey === copyKey ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600" />
                                  تم النسخ
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  نسخ
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
              {selectedReq.ownerPhone && (
                <div>
                  الهاتف: <span className="font-mono-num">{selectedReq.ownerPhone}</span>
                </div>
              )}
              {selectedReq.referenceNumber && (
                <div>
                  الرقم المرجعي: <span className="font-mono-num">{selectedReq.referenceNumber}</span>
                </div>
              )}
              {selectedReq.proofSummary && <div>إثبات التحويل: {selectedReq.proofSummary}</div>}
              {selectedReq.notes && <div>ملاحظات العضو: {selectedReq.notes}</div>}
              {selectedReq.proofImageData && (
                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                  <div className="font-semibold text-slate-800">
                    صورة إيصال التحويل المرفقة
                    {selectedReq.proofUploadedAtCairo && (
                      <span className="font-mono-num font-normal text-slate-500 mr-2">
                        ({selectedReq.proofUploadedAtCairo})
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setLightboxImage(selectedReq.proofImageData || null)}
                    className="block rounded-lg overflow-hidden border border-slate-200 bg-white hover:opacity-90 cursor-pointer"
                  >
                    <img
                      src={selectedReq.proofImageData}
                      alt="إيصال التحويل"
                      className="max-h-48 w-auto object-contain"
                    />
                  </button>
                  <div className="text-[11px] text-slate-500">اضغط على الصورة لعرضها بالحجم الكامل</div>
                </div>
              )}
            </div>

            {canManageStatus && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">حالة الطلب</label>
                  <select
                    value={draftStatus}
                    onChange={(e) => setDraftStatus(e.target.value as PortalRequestStatus)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  >
                    {(Object.keys(PORTAL_STATUS_META) as PortalRequestStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {PORTAL_STATUS_META[st].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">المشرف المسؤول</label>
                  <input
                    type="text"
                    maxLength={120}
                    value={draftAssignee}
                    onChange={(e) => setDraftAssignee(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>
            )}

            {canReply && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  رد المشرف (يظهر مباشرة للعضو)
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={draftReply}
                  onChange={(e) => setDraftReply(e.target.value)}
                  placeholder="اكتب تعليمات التحويل أو تأكيد التنفيذ أو سبب الرفض..."
                  className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedReq(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
              >
                إغلاق
              </button>
              {(canManageStatus || canReply) && (
                <button
                  type="submit"
                  disabled={savingReq}
                  className="px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingReq ? 'جارٍ الحفظ...' : 'حفظ التحديث'}
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* ==================== USER PERMISSIONS MODAL ==================== */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveUser}
            className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">صلاحيات العضو: {editingUser.displayName}</h3>
                <p className="text-xs font-mono-num text-slate-500 mt-0.5">{editingUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الدور</label>
                <select
                  value={draftRole}
                  onChange={(e) => {
                    const next = e.target.value as PortalRole;
                    setDraftRole(next);
                    if (next === 'admin') setDraftPerms([...PORTAL_PERMISSIONS]);
                    else if (next === 'member') setDraftPerms([]);
                  }}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                >
                  <option value="member">عضو (تقديم ومتابعة طلباته فقط)</option>
                  <option value="supervisor">مشرف خدمات (صلاحيات مخصصة)</option>
                  {currentUser.role === 'admin' && <option value="admin">مدير عام (كامل الصلاحيات)</option>}
                </select>
              </div>
              <div className="flex items-end">
                <label className="flex items-center gap-2.5 h-10 px-3.5 w-full rounded-lg border border-slate-200 bg-slate-50 cursor-pointer text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={draftActive}
                    onChange={(e) => setDraftActive(e.target.checked)}
                    className="w-4 h-4 accent-teal-700"
                  />
                  حساب نشط (مسموح له باستخدام البوابة)
                </label>
              </div>
            </div>

            {draftRole === 'supervisor' && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-800">الصلاحيات التفصيلية</div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {PORTAL_PERMISSIONS.map((perm) => {
                    const meta = PORTAL_PERMISSION_META[perm];
                    const checked = draftPerms.includes(perm);
                    return (
                      <label
                        key={perm}
                        className="flex items-start gap-3 p-3 bg-white hover:bg-slate-50 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDraftPerm(perm)}
                          className="mt-0.5 w-4 h-4 accent-teal-700"
                        />
                        <div className="text-xs">
                          <div className="font-semibold text-slate-900">{meta.label}</div>
                          <div className="text-slate-500 mt-0.5">{meta.description}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {draftRole === 'admin' && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                المدير العام يحصل تلقائياً على جميع صلاحيات الإدارة والطلبات والأعضاء والخدمات والإعدادات.
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingUser}
                className="px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingUser ? 'جارٍ الحفظ...' : 'حفظ الصلاحيات'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== SERVICE EDITOR MODAL ==================== */}
      {editingService && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveService}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-bold text-slate-900 text-base">
                {isNewService ? 'إضافة قناة تحويل جديدة' : `تعديل: ${editingService.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingService(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">اسم القناة</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={editingService.name}
                  onChange={(e) => setEditingService((s) => (s ? { ...s, name: e.target.value } : s))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">النوع</label>
                <select
                  value={editingService.shortCode}
                  onChange={(e) =>
                    setEditingService((s) => (s ? { ...s, shortCode: e.target.value as PortalTransferType } : s))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                >
                  {(Object.keys(PORTAL_TRANSFER_TYPE_LABELS) as PortalTransferType[]).map((t) => (
                    <option key={t} value={t}>
                      {PORTAL_TRANSFER_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">وصف مختصر</label>
              <textarea
                rows={2}
                maxLength={400}
                value={editingService.description}
                onChange={(e) => setEditingService((s) => (s ? { ...s, description: e.target.value } : s))}
                className="w-full p-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">وصف الرسوم</label>
                <input
                  type="text"
                  maxLength={120}
                  value={editingService.feeLabel}
                  onChange={(e) => setEditingService((s) => (s ? { ...s, feeLabel: e.target.value } : s))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">زمن التنفيذ</label>
                <input
                  type="text"
                  maxLength={100}
                  value={editingService.processingTime}
                  onChange={(e) => setEditingService((s) => (s ? { ...s, processingTime: e.target.value } : s))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الحد الأدنى</label>
                <input
                  type="text"
                  maxLength={80}
                  value={editingService.minAmountText}
                  onChange={(e) => setEditingService((s) => (s ? { ...s, minAmountText: e.target.value } : s))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الحد الأقصى</label>
                <input
                  type="text"
                  maxLength={80}
                  value={editingService.maxAmountText}
                  onChange={(e) => setEditingService((s) => (s ? { ...s, maxAmountText: e.target.value } : s))}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">المتوفر الحالي (نص للعرض)</label>
                <input
                  type="text"
                  maxLength={120}
                  value={editingService.availableAmountText || ''}
                  onChange={(e) =>
                    setEditingService((s) => (s ? { ...s, availableAmountText: e.target.value } : s))
                  }
                  placeholder="مثال: 25,000 ج.م متاح الآن"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  الرصيد المتوفر الرقمي (حد أقصى يمنع تجاوزه)
                </label>
                <input
                  type="number"
                  step="any"
                  min={0}
                  max={100000000}
                  value={
                    typeof editingService.availableAmountValue === 'number'
                      ? editingService.availableAmountValue
                      : ''
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditingService((s) =>
                      s
                        ? {
                            ...s,
                            availableAmountValue: val === '' ? undefined : Number(val),
                          }
                        : s
                    );
                  }}
                  placeholder="مثال: 25000 (اتركه فارغاً للقراءة من النص)"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الحد المسموح المتوفر</label>
                <input
                  type="text"
                  maxLength={120}
                  value={editingService.dailyLimitText || ''}
                  onChange={(e) =>
                    setEditingService((s) => (s ? { ...s, dailyLimitText: e.target.value } : s))
                  }
                  placeholder="مثال: 40,000 ج.م متبقي اليوم"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نسبة العمولة (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={50}
                  value={editingService.commissionPercent ?? DEFAULT_COMMISSION_PERCENT}
                  onChange={(e) =>
                    setEditingService((s) =>
                      s ? { ...s, commissionPercent: Number(e.target.value) } : s
                    )
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  أقل مبلغ للاستلام بهذه المحفظة
                </label>
                <input
                  type="number"
                  step="any"
                  min={0}
                  max={1000000}
                  value={editingService.minAmountValue ?? DEFAULT_MIN_AMOUNT_EGP}
                  onChange={(e) =>
                    setEditingService((s) =>
                      s ? { ...s, minAmountValue: Number(e.target.value) } : s
                    )
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                رقم / عنوان حسابنا لاستلام التحويل من الزائر
              </label>
              <input
                type="text"
                maxLength={240}
                value={editingService.receivingAccount || ''}
                onChange={(e) =>
                  setEditingService((s) => (s ? { ...s, receivingAccount: e.target.value } : s))
                }
                placeholder="مثال: 010xxxxxxxx أو yourname@instapay"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-800">
                  المحافظ المرتبطة للتحويل إليها (عند الدفع من {editingService.name || 'هذه المحفظة'})
                </label>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      setEditingService((s) =>
                        s
                          ? {
                              ...s,
                              allowedTargetTypes: services
                                .filter((other) => other.shortCode !== s.shortCode)
                                .map((other) => other.shortCode),
                            }
                          : s
                      )
                    }
                    className="text-teal-700 font-semibold hover:underline cursor-pointer"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingService((s) => (s ? { ...s, allowedTargetTypes: [] } : s))
                    }
                    className="text-rose-700 font-semibold hover:underline cursor-pointer"
                  >
                    إلغاء الكل
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {services
                  .filter((other) => other.shortCode !== editingService.shortCode)
                  .map((other) => {
                    const checked = Array.isArray(editingService.allowedTargetTypes)
                      ? editingService.allowedTargetTypes.includes(other.shortCode)
                      : true;
                    return (
                      <label
                        key={`pair-${other.id}`}
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setEditingService((s) => {
                              if (!s) return s;
                              const base = Array.isArray(s.allowedTargetTypes)
                                ? s.allowedTargetTypes
                                : services
                                    .filter((o) => o.shortCode !== s.shortCode)
                                    .map((o) => o.shortCode);
                              const next = checked
                                ? base.filter((code) => code !== other.shortCode)
                                : Array.from(new Set([...base, other.shortCode]));
                              return { ...s, allowedTargetTypes: next };
                            })
                          }
                          className="accent-teal-700"
                        />
                        <span className="truncate">{other.name}</span>
                      </label>
                    );
                  })}
              </div>
              <p className="text-[11px] text-slate-500">
                أزل علامة الصح عن أي محفظة لمنع التحويل إليها من هذه المحفظة فقط دون التأثير على الاتجاه المعاكس.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">العمليات المتاحة</label>
              <div className="flex flex-wrap gap-3 text-xs">
                {(['receive', 'send', 'exchange'] as PortalRequestDirection[]).map((dir) => {
                  const active = editingService.supportedDirections.includes(dir);
                  return (
                    <label key={dir} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={() =>
                          setEditingService((s) => {
                            if (!s) return s;
                            const next = active
                              ? s.supportedDirections.filter((d) => d !== dir)
                              : [...s.supportedDirections, dir];
                            return { ...s, supportedDirections: next.length > 0 ? next : [dir] };
                          })
                        }
                        className="accent-teal-700"
                      />
                      {PORTAL_DIRECTION_LABELS[dir]}
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">إرشادات للزائر</label>
              <textarea
                rows={2}
                maxLength={600}
                value={editingService.instructions}
                onChange={(e) => setEditingService((s) => (s ? { ...s, instructions: e.target.value } : s))}
                className="w-full p-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                الترتيب:
                <input
                  type="number"
                  min={0}
                  max={999}
                  value={editingService.sortOrder}
                  onChange={(e) =>
                    setEditingService((s) => (s ? { ...s, sortOrder: Number(e.target.value || 0) } : s))
                  }
                  className="w-16 h-8 px-2 rounded border border-slate-300 font-mono-num text-center"
                />
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingService(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingService}
                  className="px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingService ? 'جارٍ الحفظ...' : 'حفظ'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* ==================== FULL-SIZE RECEIPT LIGHTBOX ==================== */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-w-3xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-3 -left-3 w-8 h-8 rounded-full bg-white text-slate-800 shadow flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={lightboxImage}
              alt="صورة إيصال التحويل"
              className="max-h-[85vh] rounded-xl bg-white object-contain border border-slate-200"
            />
          </div>
        </div>
      )}

      {/* ==================== ADD ADMIN-ATTRIBUTED REVIEW MODAL ==================== */}
      {showAddReviewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAdminReview}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">إضافة تعليق باسم عميل</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  يُنشر بوسم «مُضاف بواسطة الإدارة» — يرجى إضافة آراء العملاء الحقيقية فقط.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddReviewModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">اسم العميل *</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={newReviewName}
                  onChange={(e) => setNewReviewName(e.target.value)}
                  placeholder="مثال: أحمد م."
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">ملخص المبلغ (اختياري)</label>
                <input
                  type="text"
                  maxLength={60}
                  value={newReviewAmount}
                  onChange={(e) => setNewReviewAmount(e.target.value)}
                  placeholder="مثال: 1,500 EGP"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">من قناة</label>
                <input
                  type="text"
                  list="portal-review-services-from"
                  maxLength={120}
                  value={newReviewFrom}
                  onChange={(e) => setNewReviewFrom(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
                <datalist id="portal-review-services-from">
                  {services.map((s) => (
                    <option key={`from-${s.id}`} value={s.name} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">إلى قناة</label>
                <input
                  type="text"
                  list="portal-review-services-to"
                  maxLength={120}
                  value={newReviewTo}
                  onChange={(e) => setNewReviewTo(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
                <datalist id="portal-review-services-to">
                  {services.map((s) => (
                    <option key={`to-${s.id}`} value={s.name} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">التقييم</div>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setNewReviewRating(star)}
                    aria-label={`${star} نجوم`}
                    className="p-0.5 cursor-pointer transition-transform hover:scale-110"
                  >
                    <Star
                      className={`w-6 h-6 ${
                        star <= newReviewRating
                          ? 'fill-amber-400 text-amber-500'
                          : 'text-slate-300 dark:text-slate-700'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">نص التعليق *</label>
              <textarea
                rows={4}
                required
                minLength={2}
                maxLength={400}
                value={newReviewComment}
                onChange={(e) => setNewReviewComment(e.target.value)}
                placeholder="اكتب نص رأي العميل..."
                className="w-full p-3 rounded-lg border border-slate-300 text-sm"
              />
              <div className="text-[11px] text-slate-400 text-left font-mono-num mt-1">
                {newReviewComment.length}/400
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={newReviewApproved}
                onChange={(e) => setNewReviewApproved(e.target.checked)}
                className="w-4 h-4 accent-teal-700"
              />
              إظهار التعليق مباشرة للزوار على الصفحة الرئيسية
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddReviewModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingNewReview || !newReviewName.trim() || newReviewComment.trim().length < 2}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingNewReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                حفظ التعليق
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
