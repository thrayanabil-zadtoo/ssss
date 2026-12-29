import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Bell,
  BellOff,
  BellRing,
  CalendarDays,
  Check,
  CheckCheck,
  Copy,
  Download,
  Heart,
  ImagePlus,
  Loader2,
  Lock,
  MessageCircle,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  emitNotificationsChanged,
  showAppNotification,
  subscribeToAppNotificationsState,
} from '../lib/appNotifications.ts';
import { auth } from '../lib/firebase.ts';
import {
  CHAT_MAX_TEXT_LENGTH,
  compressChatImage,
  deleteChatMessage,
  fetchAllThreadDaysForAdmin,
  fetchArchivedDayMessages,
  formatArabicDayLabel,
  formatDayReferenceCode,
  getMessageDayKey,
  isChatSoundEnabled,
  isDayArchived,
  isDayUnreadForRole,
  isThreadUnreadForRole,
  markChatMessagesSeen,
  markDayRead,
  markThreadRead,
  playChatBellChime,
  sendChatMessage,
  setChatSoundEnabled,
  setDayArchiveStatus,
  subscribeToChatThreadsForAdmin,
  subscribeToSingleThread,
  subscribeToThreadDays,
  subscribeToThreadMessages,
  toggleChatMessageLike,
  type ChatDayArchive,
  type ChatMessage,
  type ChatThread,
  type ChatThreadTarget,
} from '../lib/firestoreChat.ts';
import { getCairoNow } from '../shared/money.ts';
import type { AuthUser } from '../shared/types.ts';

interface FloatingChatWidgetProps {
  user: AuthUser;
}

interface ToastAlert {
  id: string;
  threadUid: string;
  senderName: string;
  preview: string;
  hasImage: boolean;
}

interface InboxItem {
  target: ChatThreadTarget;
  thread: ChatThread | null;
  unread: boolean;
  isActiveAccount: boolean;
}

type ThreadViewMode = 'today' | 'archive' | 'archive_day';

function formatMsgTime(cairoDateTime: string): string {
  const parts = (cairoDateTime || '').split(' ');
  const timePart = parts[1] || '';
  return timePart ? timePart.slice(0, 5) : cairoDateTime;
}

function formatThreadTime(cairoDateTime: string, todayCairo: string): string {
  if (!cairoDateTime) return '';
  const [datePart = '', timePart = ''] = cairoDateTime.split(' ');
  if (datePart === todayCairo) return timePart ? timePart.slice(0, 5) : 'اليوم';
  return datePart.slice(5) || datePart;
}

function getInitials(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'م';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0] || ''}${parts[1][0] || ''}`;
  }
  return clean.slice(0, 2);
}

function formatMsgCountLabel(count: number): string {
  if (count <= 0) return 'لا رسائل';
  if (count === 1) return 'رسالة واحدة';
  if (count === 2) return 'رسالتان';
  if (count <= 10) return `${count} رسائل`;
  return `${count} رسالة`;
}

export const FloatingChatWidget: React.FC<FloatingChatWidgetProps> = ({ user }) => {
  const myUid = auth.currentUser?.uid || user.uid || '';
  const myDisplayName = (user.fullName || user.username || 'مستخدم').trim();
  const isSuperAdmin = Boolean(user.isSuperAdmin);

  const [open, setOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isChatSoundEnabled());

  // Admin inbox state
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(isSuperAdmin);
  const [directoryUsers, setDirectoryUsers] = useState<AuthUser[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [inboxSearch, setInboxSearch] = useState('');
  const [adminInboxTab, setAdminInboxTab] = useState<'supervisors' | 'archive'>('supervisors');
  const [globalArchiveDays, setGlobalArchiveDays] = useState<ChatDayArchive[]>([]);
  const [globalArchiveLoading, setGlobalArchiveLoading] = useState(false);
  const [globalArchiveSearch, setGlobalArchiveSearch] = useState('');
  const [openedFromGlobalArchive, setOpenedFromGlobalArchive] = useState(false);
  const [activeThreadTarget, setActiveThreadTarget] = useState<ChatThreadTarget | null>(null);

  // Sub-supervisor single thread metadata
  const [myThread, setMyThread] = useState<ChatThread | null>(null);

  // Active thread view mode: today's live chat | daily archive list | specific archived day
  const [threadMode, setThreadMode] = useState<ThreadViewMode>('today');
  const [selectedArchiveDayKey, setSelectedArchiveDayKey] = useState<string>('');
  const [archiveSearch, setArchiveSearch] = useState('');
  const [copiedRef, setCopiedRef] = useState<string | null>(null);
  const [updatingArchiveStatus, setUpdatingArchiveStatus] = useState(false);

  // Daily archive docs & messages state
  const activeThreadUid = isSuperAdmin ? activeThreadTarget?.threadUid || '' : myUid;
  const [threadDays, setThreadDays] = useState<ChatDayArchive[]>([]);
  const [daysLoading, setDaysLoading] = useState(false);
  const [recentMessages, setRecentMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [archivedDayMessages, setArchivedDayMessages] = useState<ChatMessage[]>([]);
  const [archivedDayLoading, setArchivedDayLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Composer state
  const [draft, setDraft] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [processingImage, setProcessingImage] = useState(false);
  const [sending, setSending] = useState(false);

  // Alerts & UI overlays
  const [toast, setToast] = useState<ToastAlert | null>(null);
  const [pulseBadge, setPulseBadge] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; senderName: string; at: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [infoPopover, setInfoPopover] = useState<{ msgId: string; type: 'likes' | 'seen' } | null>(null);
  const [likingIds, setLikingIds] = useState<Record<string, boolean>>({});

  // Refs
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const openRef = useRef(open);
  const activeThreadUidRef = useRef(activeThreadUid);
  const threadModeRef = useRef(threadMode);
  const originalTitleRef = useRef<string>(typeof document !== 'undefined' ? document.title : 'تحويلات');
  const toastTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const initialAdminThreadsDoneRef = useRef(false);
  const lastAdminThreadMsRef = useRef<Record<string, number>>({});
  const initialMessagesDoneRef = useRef(false);
  const knownMessageIdsRef = useRef<Set<string>>(new Set());
  const markedSeenIdsRef = useRef<Set<string>>(new Set());
  const lastMarkedThreadReadRef = useRef<Record<string, number>>({});
  const lastMarkedDayReadRef = useRef<Record<string, number>>({});

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    activeThreadUidRef.current = activeThreadUid;
  }, [activeThreadUid]);

  useEffect(() => {
    threadModeRef.current = threadMode;
  }, [threadMode]);

  const todayCairo = useMemo(
    () => getCairoNow().cairoDate,
    [recentMessages.length, threadDays.length, threads.length, open, threadMode]
  );

  useEffect(() => {
    return subscribeToAppNotificationsState(() => {
      setSoundEnabled(isChatSoundEnabled());
    });
  }, []);

  const showAlertBanner = useCallback((alert: ToastAlert) => {
    playChatBellChime();
    void showAppNotification({
      title: `رسالة جديدة من ${alert.senderName}`,
      body: alert.preview || 'رسالة جديدة في الدردشة الداخلية',
      tag: `amwal-chat-${alert.threadUid}`,
      url: '/',
    });
    setPulseBadge(true);
    if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => setPulseBadge(false), 3500);

    setToast(alert);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 6500);
  }, []);

  // Load main sub-supervisors directory for Super Admin inbox
  const refreshSupervisorDirectory = useCallback(async () => {
    if (!isSuperAdmin) return;
    setDirectoryLoading(true);
    try {
      const res = await api.listUsers();
      const eligible = (res.users || []).filter(
        (u) =>
          Boolean(u.uid) &&
          !u.isSuperAdmin &&
          !u.isBranchOwner &&
          u.accountScope === 'shared_main' &&
          u.workspaceId === 1 &&
          u.isActive
      );
      setDirectoryUsers(eligible);
    } catch {
      // Keep any existing directory users; thread listener still shows active conversations
    } finally {
      setDirectoryLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    void refreshSupervisorDirectory();
  }, [isSuperAdmin, refreshSupervisorDirectory]);

  useEffect(() => {
    if (isSuperAdmin && open && !activeThreadTarget) {
      void refreshSupervisorDirectory();
    }
  }, [isSuperAdmin, open, activeThreadTarget, refreshSupervisorDirectory]);

  // Super Admin: subscribe to all private 1-to-1 threads in ws_1
  useEffect(() => {
    if (!isSuperAdmin || !myUid) return;
    initialAdminThreadsDoneRef.current = false;
    lastAdminThreadMsRef.current = {};
    setThreadsLoading(true);

    const unsubscribe = subscribeToChatThreadsForAdmin(
      (nextThreads) => {
        setThreadsLoading(false);
        setThreads(nextThreads);

        if (!initialAdminThreadsDoneRef.current) {
          initialAdminThreadsDoneRef.current = true;
          const map: Record<string, number> = {};
          for (const t of nextThreads) {
            map[t.threadUid] = t.lastMessageAtMs;
          }
          lastAdminThreadMsRef.current = map;
          return;
        }

        let newestAlert: ToastAlert | null = null;
        let newestMs = 0;

        for (const t of nextThreads) {
          const prevMs = lastAdminThreadMsRef.current[t.threadUid] || 0;
          if (t.lastMessageAtMs > prevMs) {
            lastAdminThreadMsRef.current[t.threadUid] = t.lastMessageAtMs;
            const viewingTodayHere =
              openRef.current &&
              activeThreadUidRef.current === t.threadUid &&
              threadModeRef.current === 'today' &&
              document.visibilityState === 'visible';
            if (!t.lastSenderIsSuperAdmin && !viewingTodayHere && t.lastMessageAtMs >= newestMs) {
              newestMs = t.lastMessageAtMs;
              newestAlert = {
                id: `${t.threadUid}_${t.lastMessageAtMs}`,
                threadUid: t.threadUid,
                senderName: t.supervisorName || t.supervisorUsername,
                preview: t.lastMessageText || 'رسالة جديدة',
                hasImage: t.lastMessageText.includes('صورة مرفقة'),
              };
            }
          }
        }

        if (newestAlert) {
          showAlertBanner(newestAlert);
        }
      },
      (msg) => {
        setThreadsLoading(false);
        setError(msg);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [isSuperAdmin, myUid, showAlertBanner]);

  // Sub-supervisor: subscribe to their single private support thread doc
  useEffect(() => {
    if (isSuperAdmin || !myUid) return;
    const unsubscribe = subscribeToSingleThread(
      myUid,
      (nextThread) => {
        setMyThread(nextThread);
      },
      (msg) => {
        setError(msg);
      }
    );
    return () => unsubscribe();
  }, [isSuperAdmin, myUid]);

  // Subscribe to daily archive index inside active thread
  useEffect(() => {
    if (!myUid || !activeThreadUid) {
      setThreadDays([]);
      setDaysLoading(false);
      return;
    }
    setDaysLoading(true);
    const unsubscribe = subscribeToThreadDays(
      activeThreadUid,
      (days) => {
        setDaysLoading(false);
        setThreadDays(days);
      },
      (msg) => {
        setDaysLoading(false);
        setError(msg);
      }
    );
    return () => unsubscribe();
  }, [myUid, activeThreadUid]);

  // Subscribe to recent messages of the active 1-to-1 thread (powers Today + legacy fallback + sub-supervisor live alerts)
  useEffect(() => {
    if (!myUid) return;
    if (isSuperAdmin && !activeThreadUid) {
      setRecentMessages([]);
      setMessagesLoading(false);
      return;
    }

    const threadUidToListen = activeThreadUid;
    initialMessagesDoneRef.current = false;
    knownMessageIdsRef.current = new Set();
    markedSeenIdsRef.current = new Set();
    setMessagesLoading(true);
    setError(null);
    setConfirmDeleteId(null);
    setInfoPopover(null);

    const unsubscribe = subscribeToThreadMessages(
      threadUidToListen,
      (nextMessages) => {
        setMessagesLoading(false);
        setRecentMessages(nextMessages);

        if (!initialMessagesDoneRef.current) {
          initialMessagesDoneRef.current = true;
          for (const m of nextMessages) knownMessageIdsRef.current.add(m.id);
          return;
        }

        const freshIncoming: ChatMessage[] = [];
        for (const m of nextMessages) {
          if (!knownMessageIdsRef.current.has(m.id)) {
            knownMessageIdsRef.current.add(m.id);
            if (m.senderUid !== myUid) {
              freshIncoming.push(m);
            }
          }
        }

        if (freshIncoming.length > 0) {
          const latest = freshIncoming[freshIncoming.length - 1];
          const isViewingToday =
            openRef.current &&
            threadModeRef.current === 'today' &&
            document.visibilityState === 'visible';
          if (!isSuperAdmin) {
            if (isViewingToday) {
              playChatBellChime();
            } else {
              showAlertBanner({
                id: latest.id,
                threadUid: myUid,
                senderName: latest.senderName || 'المدير العام',
                preview: latest.text ? latest.text.slice(0, 90) : 'أرسل صورة جديدة',
                hasImage: Boolean(latest.imageData),
              });
            }
          } else if (isViewingToday) {
            playChatBellChime();
          }
        }
      },
      (msg) => {
        setMessagesLoading(false);
        setError(msg);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [isSuperAdmin, myUid, activeThreadUid, showAlertBanner]);

  // Fetch specific archived day messages when user opens an archived day
  useEffect(() => {
    if (threadMode !== 'archive_day' || !activeThreadUid || !selectedArchiveDayKey) {
      setArchivedDayMessages([]);
      setArchivedDayLoading(false);
      return;
    }

    let cancelled = false;
    setArchivedDayLoading(true);
    setError(null);
    void fetchArchivedDayMessages(activeThreadUid, selectedArchiveDayKey)
      .then((fetched) => {
        if (cancelled) return;
        setArchivedDayMessages(fetched);
      })
      .catch(() => {
        if (cancelled) return;
        // Fallback to any matching legacy messages from recentMessages
        setArchivedDayMessages([]);
      })
      .finally(() => {
        if (!cancelled) setArchivedDayLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [threadMode, activeThreadUid, selectedArchiveDayKey]);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const currentThreadTarget = useMemo<ChatThreadTarget | null>(() => {
    if (isSuperAdmin) return activeThreadTarget;
    if (!myUid) return null;
    return {
      threadUid: myUid,
      supervisorUserId: user.id,
      supervisorUsername: user.username,
      supervisorName: myDisplayName,
    };
  }, [isSuperAdmin, activeThreadTarget, myUid, user.id, user.username, myDisplayName]);

  // Merge stored daily archive docs + any legacy pre-upgrade messages grouped by Cairo day
  const allDays = useMemo<ChatDayArchive[]>(() => {
    if (!activeThreadUid || !currentThreadTarget) return [];
    const byDay = new Map<string, ChatDayArchive>();

    for (const d of threadDays) {
      byDay.set(d.dayKey, d);
    }

    // Derive virtual day entries for any pre-upgrade messages lacking a day doc
    const legacyByDay = new Map<string, ChatMessage[]>();
    for (const m of recentMessages) {
      const dk = getMessageDayKey(m);
      if (!dk || byDay.has(dk)) continue;
      const arr = legacyByDay.get(dk);
      if (arr) arr.push(m);
      else legacyByDay.set(dk, [m]);
    }

    for (const [dk, msgs] of legacyByDay.entries()) {
      const lastMsg = msgs[msgs.length - 1];
      const preview = lastMsg.text
        ? lastMsg.text.replace(/\s+/g, ' ').slice(0, 150)
        : '📷 صورة مرفقة';
      const mySeen = msgs.every((m) => m.senderUid === myUid || myUid in m.seenBy);
      byDay.set(dk, {
        dayKey: dk,
        referenceCode:
          lastMsg.referenceCode || formatDayReferenceCode(dk, currentThreadTarget.supervisorUserId),
        threadUid: activeThreadUid,
        workspaceId: 1,
        supervisorUserId: currentThreadTarget.supervisorUserId,
        supervisorUsername: currentThreadTarget.supervisorUsername,
        supervisorName: currentThreadTarget.supervisorName,
        status: dk < todayCairo ? 'archived' : 'active',
        messageCount: msgs.length,
        lastMessageText: preview,
        lastSenderUid: lastMsg.senderUid,
        lastSenderIsSuperAdmin: lastMsg.senderIsSuperAdmin,
        lastMessageAtCairo: lastMsg.createdAtCairo,
        lastMessageAtMs: lastMsg.createdAtMs,
        lastAdminReadMs: isSuperAdmin && mySeen ? lastMsg.createdAtMs : 0,
        lastSupervisorReadMs: !isSuperAdmin && mySeen ? lastMsg.createdAtMs : 0,
        createdAtCairo: msgs[0].createdAtCairo,
        isLegacyDerived: true,
      });
    }

    return Array.from(byDay.values()).sort((a, b) => b.dayKey.localeCompare(a.dayKey));
  }, [activeThreadUid, currentThreadTarget, threadDays, recentMessages, todayCairo, myUid, isSuperAdmin]);

  const filteredArchiveDays = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return allDays;
    return allDays.filter(
      (d) =>
        d.dayKey.toLowerCase().includes(q) ||
        d.referenceCode.toLowerCase().includes(q) ||
        formatArabicDayLabel(d.dayKey, todayCairo).toLowerCase().includes(q) ||
        d.lastMessageText.toLowerCase().includes(q)
    );
  }, [allDays, archiveSearch, todayCairo]);

  // Determine the currently visible dayKey, day doc, and messages list
  const displayedDayKey = threadMode === 'archive_day' ? selectedArchiveDayKey : todayCairo;
  const displayedDayDoc = useMemo(
    () => allDays.find((d) => d.dayKey === displayedDayKey) || null,
    [allDays, displayedDayKey]
  );
  const displayedRefCode = useMemo(() => {
    if (displayedDayDoc?.referenceCode) return displayedDayDoc.referenceCode;
    if (!currentThreadTarget) return '';
    return formatDayReferenceCode(displayedDayKey, currentThreadTarget.supervisorUserId);
  }, [displayedDayDoc, currentThreadTarget, displayedDayKey]);

  const displayedDayIsArchived = useMemo(() => {
    if (threadMode === 'archive_day') return true;
    return isDayArchived(displayedDayDoc, todayCairo);
  }, [threadMode, displayedDayDoc, todayCairo]);

  const displayedMessages = useMemo<ChatMessage[]>(() => {
    if (threadMode === 'today') {
      return recentMessages.filter((m) => getMessageDayKey(m) === todayCairo);
    }
    if (threadMode === 'archive_day' && selectedArchiveDayKey) {
      const merged = new Map<string, ChatMessage>();
      for (const m of recentMessages) {
        if (getMessageDayKey(m) === selectedArchiveDayKey) {
          merged.set(m.id, m);
        }
      }
      for (const m of archivedDayMessages) {
        merged.set(m.id, m);
      }
      return Array.from(merged.values()).sort((a, b) => a.createdAtMs - b.createdAtMs);
    }
    return [];
  }, [threadMode, recentMessages, todayCairo, selectedArchiveDayKey, archivedDayMessages]);

  // Build merged Super Admin inbox items (directory supervisors + existing threads)
  const inboxItems = useMemo<InboxItem[]>(() => {
    if (!isSuperAdmin) return [];
    const byUid = new Map<string, InboxItem>();

    for (const u of directoryUsers) {
      if (!u.uid) continue;
      byUid.set(u.uid, {
        target: {
          threadUid: u.uid,
          supervisorUserId: u.id,
          supervisorUsername: u.username,
          supervisorName: u.fullName || u.username,
        },
        thread: null,
        unread: false,
        isActiveAccount: true,
      });
    }

    for (const t of threads) {
      const existing = byUid.get(t.threadUid);
      const unread = isThreadUnreadForRole(t, true);
      if (existing) {
        existing.thread = t;
        existing.unread = unread;
      } else {
        byUid.set(t.threadUid, {
          target: {
            threadUid: t.threadUid,
            supervisorUserId: t.supervisorUserId,
            supervisorUsername: t.supervisorUsername,
            supervisorName: t.supervisorName || t.supervisorUsername,
          },
          thread: t,
          unread,
          isActiveAccount: false,
        });
      }
    }

    const q = inboxSearch.trim().toLowerCase();
    const list = Array.from(byUid.values()).filter((item) => {
      if (!q) return true;
      const lastDate = (item.thread?.lastMessageAtCairo || '').slice(0, 10);
      const lastRef = lastDate ? formatDayReferenceCode(lastDate, item.target.supervisorUserId) : '';
      return (
        item.target.supervisorName.toLowerCase().includes(q) ||
        item.target.supervisorUsername.toLowerCase().includes(q) ||
        (item.thread?.lastMessageText || '').toLowerCase().includes(q) ||
        lastDate.includes(q) ||
        lastRef.toLowerCase().includes(q)
      );
    });

    return list.sort((a, b) => {
      if (a.unread !== b.unread) return a.unread ? -1 : 1;
      const timeDiff = (b.thread?.lastMessageAtMs || 0) - (a.thread?.lastMessageAtMs || 0);
      if (timeDiff !== 0) return timeDiff;
      return a.target.supervisorName.localeCompare(b.target.supervisorName, 'ar');
    });
  }, [isSuperAdmin, directoryUsers, threads, inboxSearch]);

  // All known thread targets (active directory + existing threads) for global Super Admin archive fetch
  const allAdminTargets = useMemo<ChatThreadTarget[]>(() => {
    if (!isSuperAdmin) return [];
    const byUid = new Map<string, ChatThreadTarget>();
    for (const u of directoryUsers) {
      if (!u.uid) continue;
      byUid.set(u.uid, {
        threadUid: u.uid,
        supervisorUserId: u.id,
        supervisorUsername: u.username,
        supervisorName: u.fullName || u.username,
      });
    }
    for (const t of threads) {
      if (!byUid.has(t.threadUid)) {
        byUid.set(t.threadUid, {
          threadUid: t.threadUid,
          supervisorUserId: t.supervisorUserId,
          supervisorUsername: t.supervisorUsername,
          supervisorName: t.supervisorName || t.supervisorUsername,
        });
      }
    }
    return Array.from(byUid.values());
  }, [isSuperAdmin, directoryUsers, threads]);

  // Load global daily archive across all shared_main sub-supervisors when Super Admin opens the archive tab
  useEffect(() => {
    if (!isSuperAdmin || !open || activeThreadTarget || adminInboxTab !== 'archive') return;
    if (allAdminTargets.length === 0) {
      setGlobalArchiveDays([]);
      return;
    }
    let cancelled = false;
    setGlobalArchiveLoading(true);
    void fetchAllThreadDaysForAdmin(allAdminTargets, todayCairo)
      .then((days) => {
        if (!cancelled) setGlobalArchiveDays(days);
      })
      .finally(() => {
        if (!cancelled) setGlobalArchiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, open, activeThreadTarget, adminInboxTab, allAdminTargets, todayCairo]);

  const filteredGlobalArchiveDays = useMemo(() => {
    const q = globalArchiveSearch.trim().toLowerCase();
    if (!q) return globalArchiveDays;
    return globalArchiveDays.filter(
      (d) =>
        d.supervisorName.toLowerCase().includes(q) ||
        d.supervisorUsername.toLowerCase().includes(q) ||
        d.dayKey.toLowerCase().includes(q) ||
        d.referenceCode.toLowerCase().includes(q) ||
        formatArabicDayLabel(d.dayKey, todayCairo).toLowerCase().includes(q) ||
        d.lastMessageText.toLowerCase().includes(q)
    );
  }, [globalArchiveDays, globalArchiveSearch, todayCairo]);

  const globalArchivedCount = useMemo(
    () => globalArchiveDays.filter((d) => isDayArchived(d, todayCairo)).length,
    [globalArchiveDays, todayCairo]
  );

  // Unread messages & badge counts
  const unreadMessagesInView = useMemo(() => {
    if (!myUid || !activeThreadUid || threadMode === 'archive') return [];
    return displayedMessages.filter((m) => m.senderUid !== myUid && !(myUid in m.seenBy));
  }, [displayedMessages, myUid, activeThreadUid, threadMode]);

  const totalUnreadBadge = useMemo(() => {
    if (isSuperAdmin) {
      return threads.filter((t) => isThreadUnreadForRole(t, true)).length;
    }
    const recentUnread = recentMessages.filter((m) => m.senderUid !== myUid && !(myUid in m.seenBy)).length;
    if (recentUnread > 0) return recentUnread;
    return isThreadUnreadForRole(myThread, false) ? 1 : 0;
  }, [isSuperAdmin, threads, recentMessages, myUid, myThread]);

  const archivedDaysCount = useMemo(
    () => allDays.filter((d) => isDayArchived(d, todayCairo)).length,
    [allDays, todayCairo]
  );

  // Update browser tab title when closed with unread messages
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (totalUnreadBadge > 0 && !open) {
      document.title = `(${totalUnreadBadge}) ${originalTitleRef.current}`;
    } else {
      document.title = originalTitleRef.current;
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.title = originalTitleRef.current;
      }
    };
  }, [totalUnreadBadge, open]);

  const activeThreadObj = useMemo(() => {
    if (!activeThreadUid) return null;
    if (isSuperAdmin) return threads.find((t) => t.threadUid === activeThreadUid) || null;
    return myThread;
  }, [activeThreadUid, isSuperAdmin, threads, myThread]);

  // Mark visible messages seen + thread & day read markers
  useEffect(() => {
    if (!open || !myUid || !activeThreadUid || threadMode === 'archive') return;

    const flushReadReceipts = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;

      const toMark = unreadMessagesInView
        .map((m) => m.id)
        .filter((id) => !markedSeenIdsRef.current.has(id));
      if (toMark.length > 0) {
        for (const id of toMark) markedSeenIdsRef.current.add(id);
        void markChatMessagesSeen({
          threadUid: activeThreadUid,
          messageIds: toMark,
          userDisplayName: myDisplayName,
        }).catch(() => {
          for (const id of toMark) markedSeenIdsRef.current.delete(id);
        });
      }

      if (
        displayedDayDoc &&
        !displayedDayDoc.isLegacyDerived &&
        isDayUnreadForRole(displayedDayDoc, isSuperAdmin)
      ) {
        const dayKeyId = `${activeThreadUid}_${displayedDayDoc.dayKey}`;
        const readTargetMs = Math.max(Date.now(), displayedDayDoc.lastMessageAtMs);
        const alreadyMarkedMs = lastMarkedDayReadRef.current[dayKeyId] || 0;
        if (readTargetMs > alreadyMarkedMs && displayedDayDoc.lastMessageAtMs > alreadyMarkedMs) {
          lastMarkedDayReadRef.current[dayKeyId] = readTargetMs;
          void markDayRead({
            threadUid: activeThreadUid,
            dayKey: displayedDayDoc.dayKey,
            isSuperAdmin,
            readMs: readTargetMs,
          }).catch(() => {
            lastMarkedDayReadRef.current[dayKeyId] = alreadyMarkedMs;
          });
        }
      }

      if (
        threadMode === 'today' &&
        activeThreadObj &&
        isThreadUnreadForRole(activeThreadObj, isSuperAdmin)
      ) {
        const readTargetMs = Math.max(Date.now(), activeThreadObj.lastMessageAtMs);
        const alreadyMarkedMs = lastMarkedThreadReadRef.current[activeThreadUid] || 0;
        if (readTargetMs > alreadyMarkedMs && activeThreadObj.lastMessageAtMs > alreadyMarkedMs) {
          lastMarkedThreadReadRef.current[activeThreadUid] = readTargetMs;
          void markThreadRead({
            threadUid: activeThreadUid,
            isSuperAdmin,
            readMs: readTargetMs,
          }).catch(() => {
            lastMarkedThreadReadRef.current[activeThreadUid] = alreadyMarkedMs;
          });
        }
      }
    };

    flushReadReceipts();
    document.addEventListener('visibilitychange', flushReadReceipts);
    return () => document.removeEventListener('visibilitychange', flushReadReceipts);
  }, [
    open,
    myUid,
    activeThreadUid,
    threadMode,
    unreadMessagesInView,
    displayedDayDoc,
    activeThreadObj,
    isSuperAdmin,
    myDisplayName,
  ]);

  // Auto-scroll to bottom on Today view when messages arrive or drawer opens
  useEffect(() => {
    if (!open || !activeThreadUid || threadMode !== 'today') return;
    if (!scrollContainerRef.current) return;
    const timer = window.setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, activeThreadUid, threadMode, displayedMessages.length]);

  // Keyboard Escape handling
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lightboxImage) {
        setLightboxImage(null);
      } else if (infoPopover) {
        setInfoPopover(null);
      } else if (confirmDeleteId) {
        setConfirmDeleteId(null);
      } else if (open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxImage, infoPopover, confirmDeleteId, open]);

  const handleOpenFromToast = (alert: ToastAlert) => {
    setToast(null);
    setPulseBadge(false);
    if (isSuperAdmin) {
      const matched = inboxItems.find((i) => i.target.threadUid === alert.threadUid);
      if (matched) {
        setActiveThreadTarget(matched.target);
      } else {
        const th = threads.find((t) => t.threadUid === alert.threadUid);
        if (th) {
          setActiveThreadTarget({
            threadUid: th.threadUid,
            supervisorUserId: th.supervisorUserId,
            supervisorUsername: th.supervisorUsername,
            supervisorName: th.supervisorName || th.supervisorUsername,
          });
        }
      }
    }
    setThreadMode('today');
    setSelectedArchiveDayKey('');
    setOpen(true);
  };

  const handleSelectThread = (target: ChatThreadTarget) => {
    setError(null);
    setDraft('');
    setPendingImage(null);
    setArchiveSearch('');
    setSelectedArchiveDayKey('');
    setOpenedFromGlobalArchive(false);
    setThreadMode('today');
    setActiveThreadTarget(target);
  };

  const handleOpenGlobalArchiveDay = (day: ChatDayArchive) => {
    setError(null);
    setDraft('');
    setPendingImage(null);
    setInfoPopover(null);
    setConfirmDeleteId(null);
    setOpenedFromGlobalArchive(true);
    setActiveThreadTarget({
      threadUid: day.threadUid,
      supervisorUserId: day.supervisorUserId,
      supervisorUsername: day.supervisorUsername,
      supervisorName: day.supervisorName || day.supervisorUsername,
    });
    if (day.dayKey === todayCairo) {
      setSelectedArchiveDayKey('');
      setThreadMode('today');
    } else {
      setSelectedArchiveDayKey(day.dayKey);
      setThreadMode('archive_day');
    }
  };

  const handleOpenArchiveDay = (dayKey: string) => {
    setError(null);
    setInfoPopover(null);
    setConfirmDeleteId(null);
    setOpenedFromGlobalArchive(false);
    setSelectedArchiveDayKey(dayKey);
    setThreadMode(dayKey === todayCairo ? 'today' : 'archive_day');
  };

  const handleHeaderBack = () => {
    setError(null);
    setConfirmDeleteId(null);
    setInfoPopover(null);
    if (openedFromGlobalArchive && isSuperAdmin) {
      setActiveThreadTarget(null);
      setSelectedArchiveDayKey('');
      setThreadMode('today');
      setOpenedFromGlobalArchive(false);
      setAdminInboxTab('archive');
      return;
    }
    if (threadMode === 'archive_day') {
      setSelectedArchiveDayKey('');
      setThreadMode('archive');
      return;
    }
    if (isSuperAdmin && activeThreadTarget) {
      setActiveThreadTarget(null);
      setThreadMode('today');
      setSelectedArchiveDayKey('');
      setDraft('');
      setPendingImage(null);
      setArchiveSearch('');
    }
  };

  const handleCopyRef = async (refCode: string) => {
    if (!refCode) return;
    try {
      await navigator.clipboard.writeText(refCode);
      setCopiedRef(refCode);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedRef(null), 1800);
    } catch {
      // Clipboard blocked in some contexts; ignore silently
    }
  };

  const handleToggleDayArchive = async () => {
    if (!isSuperAdmin || !activeThreadUid || !displayedDayDoc || displayedDayDoc.isLegacyDerived) return;
    const nextStatus = displayedDayDoc.status === 'archived' ? 'active' : 'archived';
    setUpdatingArchiveStatus(true);
    setError(null);
    try {
      await setDayArchiveStatus({
        threadUid: activeThreadUid,
        dayKey: displayedDayDoc.dayKey,
        status: nextStatus,
      });
    } catch {
      setError('تعذر تحديث حالة أرشفة هذه المحادثة.');
    } finally {
      setUpdatingArchiveStatus(false);
    }
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setChatSoundEnabled(next);
    emitNotificationsChanged();
    if (next) {
      setTimeout(() => playChatBellChime(), 40);
    }
  };

  const handlePickImageFile = useCallback(async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setProcessingImage(true);
    try {
      const compressed = await compressChatImage(file);
      setPendingImage(compressed);
    } catch (err: any) {
      setError(err?.message || 'تعذر تجهيز الصورة.');
    } finally {
      setProcessingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, []);

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handlePickImageFile(file);
          }
          break;
        }
      }
    },
    [handlePickImageFile]
  );

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (sending || processingImage || !currentThreadTarget || threadMode !== 'today') return;
    if (!isSuperAdmin && displayedDayDoc?.status === 'archived') {
      setError('تمت أرشفة محادثة اليوم من قِبل المدير العام.');
      return;
    }
    const cleanText = draft.trim();
    if (!cleanText && !pendingImage) return;

    setError(null);
    setSending(true);
    try {
      await sendChatMessage({
        user,
        threadTarget: currentThreadTarget,
        text: cleanText,
        imageData: pendingImage,
      });
      setDraft('');
      setPendingImage(null);
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }, 60);
    } catch (err: any) {
      setError(err?.message || 'تعذر إرسال الرسالة، يرجى المحاولة مرة أخرى.');
    } finally {
      setSending(false);
    }
  };

  const handleToggleLike = async (msg: ChatMessage) => {
    if (!myUid || !activeThreadUid || likingIds[msg.id]) return;
    const currentlyLiked = myUid in msg.likedBy;
    setLikingIds((prev) => ({ ...prev, [msg.id]: true }));
    setError(null);
    try {
      await toggleChatMessageLike({
        threadUid: activeThreadUid,
        messageId: msg.id,
        userDisplayName: myDisplayName,
        currentlyLiked,
      });
      if (threadMode === 'archive_day') {
        setArchivedDayMessages((prev) =>
          prev.map((m) => {
            if (m.id !== msg.id) return m;
            const nextLiked = { ...m.likedBy };
            if (currentlyLiked) delete nextLiked[myUid];
            else nextLiked[myUid] = myDisplayName;
            return { ...m, likedBy: nextLiked };
          })
        );
      }
    } catch {
      setError('تعذر تحديث الإعجاب بالرسالة.');
    } finally {
      setLikingIds((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
    }
  };

  const handleDelete = async (msg: ChatMessage) => {
    if (!activeThreadUid) return;
    setDeletingId(msg.id);
    setError(null);
    try {
      await deleteChatMessage({
        threadUid: activeThreadUid,
        dayKey: getMessageDayKey(msg),
        messageId: msg.id,
      });
      setArchivedDayMessages((prev) => prev.filter((m) => m.id !== msg.id));
      setConfirmDeleteId(null);
      if (infoPopover?.msgId === msg.id) setInfoPopover(null);
    } catch {
      setError('تعذر حذف الرسالة، قد لا تملك صلاحية الحذف.');
    } finally {
      setDeletingId(null);
    }
  };

  const showAdminInbox = isSuperAdmin && !activeThreadTarget;
  const showBackButton =
    threadMode === 'archive_day' || (isSuperAdmin && Boolean(activeThreadTarget));
  const isViewingMessages = !showAdminInbox && threadMode !== 'archive';
  const activeViewLoading =
    threadMode === 'archive_day' ? archivedDayLoading && displayedMessages.length === 0 : messagesLoading;

  return (
    <>
      {/* Live Toast Alert when a new private message arrives */}
      {toast &&
        (!open ||
          (isSuperAdmin && activeThreadUid !== toast.threadUid) ||
          threadMode !== 'today') && (
          <div
            role="alert"
            className="no-print fixed bottom-[148px] lg:bottom-24 left-4 sm:left-6 z-50 w-[calc(100vw-2rem)] max-w-xs bg-slate-900 text-white border border-amber-400/40 rounded-2xl shadow-xl p-3 flex items-start gap-2.5 cursor-pointer hover:bg-slate-800 transition-colors"
            onClick={() => handleOpenFromToast(toast)}
          >
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 text-amber-300 flex items-center justify-center shrink-0">
              <BellRing className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0 flex-1 text-right">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-200 truncate">{toast.senderName}</span>
                <button
                  type="button"
                  aria-label="إغلاق التنبيه"
                  onClick={(e) => {
                    e.stopPropagation();
                    setToast(null);
                  }}
                  className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-xs text-slate-200 truncate mt-0.5">
                {toast.hasImage && !toast.preview ? '📷 صورة جديدة' : toast.preview}
              </p>
            </div>
          </div>
        )}

      {/* Floating Chat Toggle Button */}
      {!open && (
        <button
          type="button"
          onClick={() => {
            setToast(null);
            setPulseBadge(false);
            setOpen(true);
          }}
          aria-label={
            totalUnreadBadge > 0
              ? `فتح الدعم والمراسلات (${totalUnreadBadge} غير مقروء)`
              : 'فتح الدعم والمراسلات'
          }
          title={isSuperAdmin ? 'صندوق دعم ومراسلات المشرفين' : 'مراسلة المدير العام (دعم خاص)'}
          className="no-print fixed bottom-20 lg:bottom-6 left-4 sm:left-6 z-40 w-14 h-14 rounded-full bg-slate-900 hover:bg-slate-800 text-white border-2 border-amber-300/60 shadow-lg flex items-center justify-center transition-transform active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          {pulseBadge && (
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full border-2 border-rose-400 animate-ping opacity-75 pointer-events-none"
            />
          )}
          <MessageCircle className="w-6 h-6 text-amber-300" />
          {totalUnreadBadge > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[22px] h-[22px] px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-extrabold font-mono-num flex items-center justify-center ring-2 ring-white shadow-sm">
              {totalUnreadBadge > 99 ? '99+' : totalUnreadBadge}
            </span>
          )}
        </button>
      )}

      {/* Chat / Support Drawer */}
      {open && (
        <div
          role="dialog"
          aria-label={isSuperAdmin ? 'صندوق دعم المشرفين' : 'الدعم والمراسلة مع المدير العام'}
          className="no-print fixed inset-3 sm:inset-auto sm:bottom-6 sm:left-6 z-50 sm:w-[425px] sm:h-[630px] sm:max-h-[calc(100vh-3rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Executive Dark Header */}
          <div className="px-3.5 py-3 bg-gradient-to-l from-slate-950 via-slate-900 to-slate-800 text-white flex items-center justify-between gap-2 shrink-0 border-b border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              {showBackButton ? (
                <button
                  type="button"
                  onClick={handleHeaderBack}
                  title={threadMode === 'archive_day' ? 'العودة لأرشيف الأيام' : 'العودة لقائمة المشرفين'}
                  aria-label={threadMode === 'archive_day' ? 'العودة لأرشيف الأيام' : 'العودة لقائمة المشرفين'}
                  className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                >
                  <ArrowRight className="w-4.5 h-4.5" />
                </button>
              ) : (
                <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-300/35 text-amber-300 flex items-center justify-center shrink-0">
                  {isSuperAdmin ? (
                    <Users className="w-4.5 h-4.5" />
                  ) : (
                    <ShieldCheck className="w-4.5 h-4.5" />
                  )}
                </div>
              )}

              <div className="min-w-0">
                {showAdminInbox ? (
                  <>
                    <div className="text-sm font-extrabold leading-tight truncate flex items-center gap-1.5">
                      <span>دعم ومراسلات المشرفين</span>
                      {totalUnreadBadge > 0 && (
                        <span className="text-[10px] font-bold font-mono-num bg-rose-500 text-white px-1.5 py-0.5 rounded-full leading-none">
                          {totalUnreadBadge}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-300 truncate">
                      محادثات فردية بنظام الأيام ومرجع يومي مؤرشَف
                    </div>
                  </>
                ) : threadMode === 'archive_day' ? (
                  <>
                    <div className="text-sm font-extrabold leading-tight truncate">
                      {isSuperAdmin && activeThreadTarget
                        ? `${activeThreadTarget.supervisorName} · أرشيف`
                        : 'أرشيف المحادثة اليومية'}
                    </div>
                    <div className="text-[11px] text-amber-200 truncate font-mono-num">
                      {selectedArchiveDayKey} · {displayedRefCode}
                    </div>
                  </>
                ) : isSuperAdmin && activeThreadTarget ? (
                  <>
                    <div className="text-sm font-extrabold leading-tight truncate">
                      {activeThreadTarget.supervisorName}
                    </div>
                    <div className="text-[11px] text-slate-300 truncate flex items-center gap-1">
                      <Lock className="w-3 h-3 text-amber-300 shrink-0" />
                      <span className="font-mono-num">@{activeThreadTarget.supervisorUsername}</span>
                      <span>· محادثة خاصة</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-sm font-extrabold leading-tight truncate flex items-center gap-1.5">
                      <span>الدعم والمراسلات</span>
                      {totalUnreadBadge > 0 && (
                        <span className="text-[10px] font-bold font-mono-num bg-rose-500 text-white px-1.5 py-0.5 rounded-full leading-none">
                          {totalUnreadBadge}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-300 truncate flex items-center gap-1">
                      <Lock className="w-3 h-3 text-amber-300 shrink-0" />
                      <span>تواصل مباشر وسري مع المدير العام</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleToggleSound}
                title={soundEnabled ? 'كتم جرس التنبيه' : 'تفعيل جرس التنبيه'}
                aria-label={soundEnabled ? 'كتم جرس التنبيه' : 'تفعيل جرس التنبيه'}
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  soundEnabled ? 'text-amber-300 hover:bg-white/10' : 'text-slate-400 hover:bg-white/10'
                }`}
              >
                {soundEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="إغلاق الدردشة"
                aria-label="إغلاق الدردشة"
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>
          </div>

          {/* Privacy Guarantee Strip */}
          <div className="px-3.5 py-1.5 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200/70 dark:border-amber-800/50 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-1.5 shrink-0">
            <Lock className="w-3 h-3 shrink-0" />
            <span className="truncate">
              {isSuperAdmin
                ? 'كل مشرف معزول تماماً ولا يرى أي مشرف محادثات مشرف آخر.'
                : 'مراسلاتك وأرشيفك اليومي خاص بك وبالمشرف العام فقط.'}
            </span>
          </div>

          {/* SUPER ADMIN: Conversations Inbox View + Global Days Archive */}
          {showAdminInbox ? (
            <div className="flex-1 flex flex-col min-h-0 bg-slate-50 dark:bg-slate-950/60">
              {/* Top-level Tabs for Super Admin: Supervisors | Days Archive */}
              <div className="px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setAdminInboxTab('supervisors');
                  }}
                  className={`py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    adminInboxTab === 'supervisors'
                      ? 'bg-slate-900 text-amber-300 dark:bg-amber-400 dark:text-slate-950'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>المشرفون</span>
                  {totalUnreadBadge > 0 && (
                    <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded-full leading-none bg-rose-500 text-white">
                      {totalUnreadBadge}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setAdminInboxTab('archive');
                  }}
                  className={`py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    adminInboxTab === 'archive'
                      ? 'bg-slate-900 text-amber-300 dark:bg-amber-400 dark:text-slate-950'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>أرشيف الأيام</span>
                  {globalArchivedCount > 0 && (
                    <span
                      className={`text-[10px] font-mono-num px-1.5 py-0.5 rounded-full leading-none ${
                        adminInboxTab === 'archive'
                          ? 'bg-white/20 text-white dark:bg-slate-900/20 dark:text-slate-950'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {globalArchivedCount}
                    </span>
                  )}
                </button>
              </div>

              {adminInboxTab === 'archive' ? (
                <>
                  <div className="p-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={globalArchiveSearch}
                        onChange={(e) => setGlobalArchiveSearch(e.target.value)}
                        placeholder="ابحث بالمشرف أو التاريخ أو رقم المرجع..."
                        className="w-full pr-9 pl-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-3 space-y-2">
                    {globalArchiveLoading && globalArchiveDays.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>جارٍ تحميل أرشيف الأيام لجميع المشرفين...</span>
                      </div>
                    ) : filteredGlobalArchiveDays.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2">
                        <div className="w-12 h-12 rounded-2xl bg-slate-200/70 dark:bg-slate-800 text-slate-500 flex items-center justify-center">
                          <Archive className="w-6 h-6" />
                        </div>
                        <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                          {globalArchiveSearch.trim()
                            ? 'لا توجد نتائج مطابقة'
                            : 'لا توجد محادثات مؤرشفة بعد'}
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          بمجرد تبادل أي رسائل مع أحد المشرفين التابعين، يُسجَّل اليوم هنا بمرجعه اليومي المستقل ويُؤرشف تلقائياً.
                        </p>
                      </div>
                    ) : (
                      filteredGlobalArchiveDays.map((day) => {
                        const archived = isDayArchived(day, todayCairo);
                        const unread = isDayUnreadForRole(day, true);
                        const isToday = day.dayKey === todayCairo;
                        const lastByMe = day.lastSenderUid === myUid;
                        return (
                          <button
                            key={`${day.threadUid}_${day.dayKey}`}
                            type="button"
                            onClick={() => handleOpenGlobalArchiveDay(day)}
                            className={`w-full p-3 rounded-xl border text-right transition-colors cursor-pointer space-y-1.5 ${
                              unread
                                ? 'bg-rose-50/70 border-rose-200 hover:bg-rose-50 dark:bg-rose-950/30 dark:border-rose-800'
                                : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/80 dark:bg-slate-900 dark:border-slate-800 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
                                    {day.supervisorName}
                                  </span>
                                  <span className="text-[10px] font-mono-num text-slate-400">
                                    @{day.supervisorUsername}
                                  </span>
                                </div>
                                <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300 truncate mt-0.5">
                                  {formatArabicDayLabel(day.dayKey, todayCairo)}
                                </div>
                                <div className="mt-1 flex items-center flex-wrap gap-1.5">
                                  <span
                                    dir="ltr"
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono-num font-semibold text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700"
                                  >
                                    {day.referenceCode}
                                  </span>
                                  <span className="text-[10px] font-mono-num text-slate-400">
                                    {day.dayKey}
                                  </span>
                                </div>
                              </div>

                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    isToday && !archived
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                  }`}
                                >
                                  {isToday && !archived ? 'نشطة اليوم' : 'مؤرشفة'}
                                </span>
                                {unread && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[9px] font-bold">
                                    غير مقروء
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                                {lastByMe && <span className="text-slate-400">أنت: </span>}
                                {day.lastMessageText || '—'}
                              </p>
                              <span className="text-[10px] font-semibold text-slate-500 shrink-0 whitespace-nowrap">
                                {formatMsgCountLabel(day.messageCount)}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="p-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={inboxSearch}
                        onChange={(e) => setInboxSearch(e.target.value)}
                        placeholder="ابحث بالمشرف أو التاريخ أو رقم المرجع..."
                        className="w-full pr-9 pl-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800">
                    {threadsLoading && inboxItems.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>جارٍ تحميل قائمة المشرفين...</span>
                  </div>
                ) : inboxItems.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2">
                    <div className="w-12 h-12 rounded-2xl bg-slate-200/70 dark:bg-slate-800 text-slate-500 flex items-center justify-center">
                      <Users className="w-6 h-6" />
                    </div>
                    <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                      {inboxSearch.trim() ? 'لا توجد نتائج مطابقة' : 'لا يوجد مشرفون تابعون حالياً'}
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {inboxSearch.trim()
                        ? 'جرّب البحث باسم أو مرجع آخر.'
                        : 'تظهر هنا محادثات الدعم الخاصة بالمشرفين التابعين للخزنة الرئيسية فقط.'}
                    </p>
                    {directoryLoading && (
                      <div className="text-[11px] text-slate-400 inline-flex items-center gap-1 pt-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>جارٍ التحديث...</span>
                      </div>
                    )}
                  </div>
                ) : (
                  inboxItems.map((item) => {
                    const lastText = item.thread?.lastMessageText || '';
                    const lastByMe = Boolean(item.thread?.lastSenderIsSuperAdmin);
                    const lastDate = (item.thread?.lastMessageAtCairo || '').slice(0, 10);
                    const lastRefCode = lastDate
                      ? formatDayReferenceCode(lastDate, item.target.supervisorUserId)
                      : '';
                    return (
                      <button
                        key={item.target.threadUid}
                        type="button"
                        onClick={() => handleSelectThread(item.target)}
                        className={`w-full px-3.5 py-3 flex items-center gap-3 text-right transition-colors cursor-pointer ${
                          item.unread
                            ? 'bg-rose-50/70 hover:bg-rose-50 dark:bg-rose-950/25 dark:hover:bg-rose-950/40'
                            : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div
                          className={`relative w-11 h-11 rounded-full flex items-center justify-center text-sm font-extrabold shrink-0 ${
                            item.unread
                              ? 'bg-slate-900 text-amber-300 ring-2 ring-rose-500/70'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <span>{getInitials(item.target.supervisorName)}</span>
                          {item.unread && (
                            <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-rose-600 ring-2 ring-white dark:ring-slate-900" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-sm truncate ${
                                item.unread
                                  ? 'font-extrabold text-slate-950 dark:text-white'
                                  : 'font-bold text-slate-800 dark:text-slate-100'
                              }`}
                            >
                              {item.target.supervisorName}
                            </span>
                            {item.thread?.lastMessageAtCairo && (
                              <span
                                className={`text-[10px] font-mono-num shrink-0 ${
                                  item.unread
                                    ? 'font-bold text-rose-600 dark:text-rose-400'
                                    : 'text-slate-400'
                                }`}
                              >
                                {formatThreadTime(item.thread.lastMessageAtCairo, todayCairo)}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p
                              className={`text-xs truncate ${
                                item.unread
                                  ? 'font-semibold text-slate-800 dark:text-slate-100'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {lastText ? (
                                <>
                                  {lastByMe && <span className="text-slate-400">أنت: </span>}
                                  {lastText}
                                </>
                              ) : (
                                <span className="text-slate-400">
                                  @{item.target.supervisorUsername} · اضغط لبدء محادثة اليوم
                                </span>
                              )}
                            </p>

                            {item.unread ? (
                              <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold shrink-0">
                                جديد
                              </span>
                            ) : !item.isActiveAccount ? (
                              <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-medium shrink-0">
                                معطل
                              </span>
                            ) : null}
                          </div>

                          {lastRefCode && (
                            <div className="mt-1 flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono-num text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700">
                                <CalendarDays className="w-2.5 h-2.5" />
                                {lastRefCode}
                              </span>
                              {lastDate && lastDate < todayCairo && (
                                <span className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold">
                                  مؤرشفة
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
                  </div>
                </>
              )}

              {error && (
                <div className="px-3.5 py-2 bg-rose-50 dark:bg-rose-950/70 border-t border-rose-200 dark:border-rose-800 flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-200 shrink-0">
                  <span className="leading-snug">{error}</span>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    className="p-0.5 text-rose-500 hover:text-rose-800 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* INSIDE A SINGLE 1-TO-1 PRIVATE THREAD */
            <>
              {/* Mode Tabs: Today vs Daily Archive */}
              {threadMode !== 'archive_day' && (
                <div className="px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setThreadMode('today');
                      setSelectedArchiveDayKey('');
                    }}
                    className={`py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      threadMode === 'today'
                        ? 'bg-slate-900 text-amber-300 dark:bg-amber-400 dark:text-slate-950'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <CalendarDays className="w-3.5 h-3.5" />
                    <span>محادثة اليوم</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setThreadMode('archive');
                    }}
                    className={`py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      threadMode === 'archive'
                        ? 'bg-slate-900 text-amber-300 dark:bg-amber-400 dark:text-slate-950'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>أرشيف الأيام</span>
                    {archivedDaysCount > 0 && (
                      <span
                        className={`text-[10px] font-mono-num px-1.5 py-0.5 rounded-full leading-none ${
                          threadMode === 'archive'
                            ? 'bg-white/20 text-white dark:bg-slate-900/20 dark:text-slate-950'
                            : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {archivedDaysCount}
                      </span>
                    )}
                  </button>
                </div>
              )}

              {/* VIEW A: DAILY ARCHIVE LIST */}
              {threadMode === 'archive' ? (
                <div className="flex-1 flex flex-col min-h-0 bg-slate-50 dark:bg-slate-950/60">
                  <div className="p-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={archiveSearch}
                        onChange={(e) => setArchiveSearch(e.target.value)}
                        placeholder="ابحث بالتاريخ أو المرجع اليومي (مثل CHAT-2026...)..."
                        className="w-full pr-9 pl-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-3 space-y-2">
                    {daysLoading && allDays.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>جارٍ تحميل الأرشيف اليومي...</span>
                      </div>
                    ) : filteredArchiveDays.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2">
                        <div className="w-12 h-12 rounded-2xl bg-slate-200/70 dark:bg-slate-800 text-slate-500 flex items-center justify-center">
                          <Archive className="w-6 h-6" />
                        </div>
                        <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                          {archiveSearch.trim()
                            ? 'لا توجد أيام مطابقة للبحث'
                            : 'لا توجد محادثات مؤرشفة بعد'}
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          يُنشأ لكل يوم فيه مراسلات مرجع يومي مستقل تلقائياً ويُؤرشف فور انتهاء اليوم.
                        </p>
                      </div>
                    ) : (
                      filteredArchiveDays.map((day) => {
                        const archived = isDayArchived(day, todayCairo);
                        const unread = isDayUnreadForRole(day, isSuperAdmin);
                        const isToday = day.dayKey === todayCairo;
                        const lastByMe = day.lastSenderUid === myUid;
                        return (
                          <button
                            key={day.dayKey}
                            type="button"
                            onClick={() => handleOpenArchiveDay(day.dayKey)}
                            className={`w-full p-3 rounded-xl border text-right transition-colors cursor-pointer space-y-1.5 ${
                              unread
                                ? 'bg-rose-50/70 border-rose-200 hover:bg-rose-50 dark:bg-rose-950/30 dark:border-rose-800'
                                : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/80 dark:bg-slate-900 dark:border-slate-800 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
                                  {formatArabicDayLabel(day.dayKey, todayCairo)}
                                </div>
                                <div className="mt-1 flex items-center flex-wrap gap-1.5">
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono-num font-semibold text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                                    {day.referenceCode}
                                  </span>
                                  <span className="text-[10px] font-mono-num text-slate-400">
                                    {day.dayKey}
                                  </span>
                                </div>
                              </div>

                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    isToday && !archived
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                  }`}
                                >
                                  {isToday && !archived ? 'نشطة اليوم' : 'مؤرشفة'}
                                </span>
                                {unread && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[9px] font-bold">
                                    غير مقروء
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                                {lastByMe && <span className="text-slate-400">أنت: </span>}
                                {day.lastMessageText || '—'}
                              </p>
                              <span className="text-[10px] font-semibold text-slate-500 shrink-0 whitespace-nowrap">
                                {formatMsgCountLabel(day.messageCount)}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                /* VIEW B: TODAY'S ACTIVE CONVERSATION OR A SPECIFIC ARCHIVED DAY */
                <>
                  {/* Daily Reference & Status Strip */}
                  <div className="px-3 py-2 bg-slate-100/90 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 shrink-0">
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-bold text-slate-800 dark:text-slate-100 truncate">
                        {formatArabicDayLabel(displayedDayKey, todayCairo)}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                          <span>المرجع:</span>
                          <span dir="ltr" className="font-mono-num whitespace-nowrap">
                            {displayedRefCode}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyRef(displayedRefCode)}
                          title="نسخ المرجع اليومي"
                          aria-label="نسخ المرجع اليومي"
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
                        >
                          {copiedRef === displayedRefCode ? (
                            <>
                              <Check className="w-2.5 h-2.5 text-emerald-600" />
                              <span className="text-emerald-700 dark:text-emerald-400">نُسخ</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-2.5 h-2.5" />
                              <span>نسخ</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          displayedDayIsArchived
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                        }`}
                      >
                        {displayedDayIsArchived ? 'مؤرشفة' : 'نشطة'}
                      </span>

                      {isSuperAdmin &&
                        threadMode === 'today' &&
                        displayedDayDoc &&
                        !displayedDayDoc.isLegacyDerived && (
                          <button
                            type="button"
                            disabled={updatingArchiveStatus}
                            onClick={() => void handleToggleDayArchive()}
                            title={
                              displayedDayDoc.status === 'archived'
                                ? 'إعادة فتح محادثة اليوم'
                                : 'أرشفة محادثة اليوم يدوياً'
                            }
                            aria-label={
                              displayedDayDoc.status === 'archived'
                                ? 'إعادة فتح محادثة اليوم'
                                : 'أرشفة محادثة اليوم'
                            }
                            className="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 hover:border-slate-400 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {updatingArchiveStatus ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : displayedDayDoc.status === 'archived' ? (
                              <ArchiveRestore className="w-3.5 h-3.5" />
                            ) : (
                              <Archive className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                    </div>
                  </div>

                  {/* Messages List */}
                  <div
                    ref={scrollContainerRef}
                    onClick={() => {
                      if (infoPopover) setInfoPopover(null);
                    }}
                    className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-slate-50 dark:bg-slate-950/60"
                  >
                    {activeViewLoading ? (
                      <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>جارٍ تحميل رسائل اليوم...</span>
                      </div>
                    ) : displayedMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2">
                        <div className="w-12 h-12 rounded-2xl bg-slate-200/70 dark:bg-slate-800 text-slate-500 flex items-center justify-center">
                          <MessageCircle className="w-6 h-6" />
                        </div>
                        <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                          {threadMode === 'archive_day'
                            ? 'لا توجد رسائل في هذا اليوم'
                            : 'لا توجد رسائل اليوم بعد'}
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          {threadMode === 'archive_day' ? (
                            'هذا السجل اليومي فارغ أو تم مسح رسائله.'
                          ) : isSuperAdmin ? (
                            <>
                              بإرسال أول رسالة سيتم فتح محادثة اليوم برقم مرجع{' '}
                              <span dir="ltr" className="inline-block font-mono-num font-semibold whitespace-nowrap">
                                ({displayedRefCode})
                              </span>{' '}
                              مع {activeThreadTarget?.supervisorName || 'المشرف'}.
                            </>
                          ) : (
                            <>
                              بإرسال أول رسالة سيتم فتح محادثة اليوم برقم مرجع{' '}
                              <span dir="ltr" className="inline-block font-mono-num font-semibold whitespace-nowrap">
                                ({displayedRefCode})
                              </span>{' '}
                              بشكل خاص مع المدير العام.
                            </>
                          )}
                        </p>
                      </div>
                    ) : (
                      displayedMessages.map((msg) => {
                        const isMine = msg.senderUid === myUid;
                        const canDelete = isMine || isSuperAdmin;
                        const likedEntries = Object.entries(msg.likedBy);
                        const isLikedByMe = myUid in msg.likedBy;
                        const likeCount = likedEntries.length;

                        const readerEntries = Object.entries(msg.seenBy).filter(
                          ([uid]) => uid !== msg.senderUid
                        );
                        const isSeenByOther = readerEntries.length > 0;

                        const showLikesPopover =
                          infoPopover?.msgId === msg.id && infoPopover.type === 'likes';
                        const showSeenPopover =
                          infoPopover?.msgId === msg.id && infoPopover.type === 'seen';

                        return (
                          <div
                            key={msg.id}
                            className={`flex flex-col ${isMine ? 'items-start' : 'items-end'}`}
                          >
                            <div className="max-w-[85%] space-y-1">
                              {!isMine && (
                                <div className="flex items-center gap-1.5 px-1 justify-end">
                                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 truncate">
                                    {msg.senderName}
                                  </span>
                                  {msg.senderIsSuperAdmin && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 leading-none">
                                      المدير العام
                                    </span>
                                  )}
                                </div>
                              )}

                              <div
                                onDoubleClick={() => void handleToggleLike(msg)}
                                className={`relative rounded-2xl px-3 py-2 shadow-xs border ${
                                  isMine
                                    ? 'bg-slate-900 text-white border-slate-800 rounded-tr-sm'
                                    : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700 rounded-tl-sm'
                                }`}
                              >
                                {msg.imageData && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxImage({
                                        src: msg.imageData!,
                                        senderName: msg.senderName,
                                        at: msg.createdAtCairo,
                                      })
                                    }
                                    className="block w-full mb-1.5 overflow-hidden rounded-xl border border-black/10 cursor-zoom-in"
                                    title="اضغط لعرض الصورة بالحجم الكامل"
                                  >
                                    <img
                                      src={msg.imageData}
                                      alt="صورة في المحادثة"
                                      className="max-h-56 w-full object-cover"
                                    />
                                  </button>
                                )}

                                {msg.text && (
                                  <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                                    {msg.text}
                                  </p>
                                )}

                                <div
                                  className={`mt-1.5 flex items-center justify-between gap-3 text-[10px] ${
                                    isMine ? 'text-slate-300' : 'text-slate-400'
                                  }`}
                                >
                                  <span className="font-mono-num">
                                    {formatMsgTime(msg.createdAtCairo)}
                                  </span>

                                  {isMine && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setInfoPopover(
                                          showSeenPopover ? null : { msgId: msg.id, type: 'seen' }
                                        );
                                      }}
                                      title={isSeenByOther ? 'تمت القراءة' : 'تم الإرسال'}
                                      className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 transition-colors cursor-pointer ${
                                        isSeenByOther
                                          ? 'text-sky-300 hover:bg-white/10'
                                          : 'text-slate-400 hover:bg-white/10'
                                      }`}
                                    >
                                      {isSeenByOther ? (
                                        <>
                                          <CheckCheck className="w-3.5 h-3.5" />
                                          <span className="text-[10px] font-semibold">
                                            تمت القراءة
                                          </span>
                                        </>
                                      ) : (
                                        <Check className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div
                                className={`flex items-center gap-1 px-1 ${
                                  isMine ? 'justify-start' : 'justify-end'
                                }`}
                              >
                                <button
                                  type="button"
                                  disabled={Boolean(likingIds[msg.id])}
                                  onClick={() => void handleToggleLike(msg)}
                                  aria-label={isLikedByMe ? 'إلغاء الإعجاب' : 'إعجاب بالرسالة'}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                                    isLikedByMe
                                      ? 'bg-rose-50 text-rose-600 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                                      : 'bg-white dark:bg-slate-800 text-slate-500 border-slate-200 dark:border-slate-700 hover:text-rose-600 hover:border-rose-200'
                                  }`}
                                >
                                  <Heart className={`w-3 h-3 ${isLikedByMe ? 'fill-current' : ''}`} />
                                  {likeCount > 0 && <span className="font-mono-num">{likeCount}</span>}
                                </button>

                                {likeCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setInfoPopover(
                                        showLikesPopover ? null : { msgId: msg.id, type: 'likes' }
                                      );
                                    }}
                                    className="px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                  >
                                    من أعجب؟
                                  </button>
                                )}

                                {canDelete &&
                                  (confirmDeleteId === msg.id ? (
                                    <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-full px-2 py-0.5">
                                      <button
                                        type="button"
                                        disabled={deletingId === msg.id}
                                        onClick={() => void handleDelete(msg)}
                                        className="text-[10px] font-bold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer disabled:opacity-50"
                                      >
                                        {deletingId === msg.id ? 'جارٍ المسح...' : 'تأكيد المسح'}
                                      </button>
                                      <span className="text-rose-300">·</span>
                                      <button
                                        type="button"
                                        disabled={deletingId === msg.id}
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="text-[10px] text-slate-600 dark:text-slate-300 cursor-pointer"
                                      >
                                        إلغاء
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(msg.id)}
                                      title="مسح الرسالة"
                                      aria-label="مسح الرسالة"
                                      className="p-1 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  ))}
                              </div>

                              {showLikesPopover && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-md text-[11px] space-y-1"
                                >
                                  <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center justify-between">
                                    <span className="inline-flex items-center gap-1">
                                      <Heart className="w-3 h-3 text-rose-500 fill-current" />
                                      <span>المعجبون ({likeCount})</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setInfoPopover(null)}
                                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                  <div className="flex flex-wrap gap-1 pt-0.5">
                                    {likedEntries.map(([uid, name]) => (
                                      <span
                                        key={uid}
                                        className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-200 font-medium"
                                      >
                                        {name}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {showSeenPopover && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-md text-[11px] space-y-1.5"
                                >
                                  <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center justify-between">
                                    <span className="inline-flex items-center gap-1">
                                      <CheckCheck className="w-3.5 h-3.5 text-sky-500" />
                                      <span>حالة القراءة</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setInfoPopover(null)}
                                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                  {readerEntries.length === 0 ? (
                                    <div className="text-slate-500">لم تُقرأ بعد.</div>
                                  ) : (
                                    <ul className="space-y-1">
                                      {readerEntries.map(([uid, name]) => (
                                        <li
                                          key={uid}
                                          className="flex items-center justify-between gap-2 text-slate-700 dark:text-slate-200"
                                        >
                                          <span className="font-medium truncate">{name}</span>
                                          <span className="font-mono-num text-[10px] text-slate-400 shrink-0">
                                            {formatMsgTime(msg.seenAt[uid] || '')}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={messagesEndRef} />
                  </div>

                  {/* Inline Error Banner */}
                  {error && (
                    <div className="px-3.5 py-2 bg-rose-50 dark:bg-rose-950/70 border-t border-rose-200 dark:border-rose-800 flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-200 shrink-0">
                      <span className="leading-snug">{error}</span>
                      <button
                        type="button"
                        onClick={() => setError(null)}
                        className="p-0.5 text-rose-500 hover:text-rose-800 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Footer: Read-only Archive Banner OR Active Composer */}
                  {threadMode === 'archive_day' ? (
                    <div className="p-3 bg-amber-50/90 dark:bg-amber-950/35 border-t border-amber-200 dark:border-amber-800 flex items-center justify-between gap-2 shrink-0">
                      <div className="text-xs text-amber-900 dark:text-amber-200 flex items-center gap-1.5 min-w-0">
                        <Archive className="w-4 h-4 shrink-0" />
                        <span className="truncate font-semibold">محادثة مؤرشفة للرجوع إليها فقط</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedArchiveDayKey('');
                          setThreadMode('today');
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-amber-300 text-xs font-bold shrink-0 hover:bg-slate-800 cursor-pointer"
                      >
                        محادثة اليوم
                      </button>
                    </div>
                  ) : !isSuperAdmin && displayedDayDoc?.status === 'archived' ? (
                    <div className="p-3 bg-amber-50/90 dark:bg-amber-950/35 border-t border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2 shrink-0">
                      <Archive className="w-4 h-4 shrink-0" />
                      <span>تمت أرشفة محادثة اليوم من قِبل المدير العام. ستفتح محادثة جديدة تلقائياً غداً.</span>
                    </div>
                  ) : (
                    <>
                      {(pendingImage || processingImage) && (
                        <div className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 flex items-center gap-2.5 shrink-0">
                          {processingImage ? (
                            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>جارٍ ضغط الصورة وتجهيزها...</span>
                            </div>
                          ) : (
                            pendingImage && (
                              <>
                                <img
                                  src={pendingImage}
                                  alt="معاينة الصورة"
                                  className="w-12 h-12 rounded-lg object-cover border border-slate-300"
                                />
                                <div className="text-xs text-slate-600 dark:text-slate-300 flex-1 min-w-0">
                                  صورة جاهزة للإرسال
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setPendingImage(null)}
                                  aria-label="إزالة الصورة"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </>
                            )
                          )}
                        </div>
                      )}

                      <form
                        onSubmit={handleSend}
                        className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-700 flex items-end gap-2 shrink-0"
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => void handlePickImageFile(e.target.files?.[0])}
                        />
                        <button
                          type="button"
                          disabled={processingImage || sending}
                          onClick={() => fileInputRef.current?.click()}
                          title="رفع صورة"
                          aria-label="رفع صورة"
                          className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <ImagePlus className="w-5 h-5" />
                        </button>

                        <textarea
                          rows={1}
                          value={draft}
                          maxLength={CHAT_MAX_TEXT_LENGTH}
                          onChange={(e) => setDraft(e.target.value)}
                          onPaste={handlePaste}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void handleSend();
                            }
                          }}
                          placeholder={
                            isSuperAdmin
                              ? `رسالة اليوم إلى ${activeThreadTarget?.supervisorName || 'المشرف'}...`
                              : 'اكتب رسالتك اليوم للمدير العام...'
                          }
                          className="flex-1 max-h-28 min-h-[40px] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                        />

                        <button
                          type="submit"
                          disabled={sending || processingImage || (!draft.trim() && !pendingImage)}
                          title="إرسال"
                          aria-label="إرسال"
                          className="w-10 h-10 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-400 dark:hover:bg-amber-300 dark:text-slate-950 text-amber-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {sending ? (
                            <Loader2 className="w-4.5 h-4.5 animate-spin" />
                          ) : (
                            <Send className="w-4.5 h-4.5" />
                          )}
                        </button>
                      </form>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="عرض الصورة"
          className="no-print fixed inset-0 z-[60] bg-slate-950/90 backdrop-blur-xs flex flex-col p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="flex items-center justify-between gap-3 text-white mb-3 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">{lightboxImage.senderName}</div>
              <div className="text-[11px] font-mono-num text-slate-300">{lightboxImage.at}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={lightboxImage.src}
                download={`chat-image-${Date.now()}.jpg`}
                className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تحميل</span>
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="إغلاق"
                className="p-2 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div
            className="flex-1 flex items-center justify-center min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxImage.src}
              alt="عرض الصورة بالحجم الكامل"
              className="max-w-full max-h-full rounded-xl object-contain shadow-2xl"
            />
          </div>
        </div>
      )}
    </>
  );
};
