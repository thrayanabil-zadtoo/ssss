import { ArrowRight, Loader2, MessageCircle, Search, Send, ShieldCheck, User } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  markPortalThreadRead,
  sendPortalMessage,
  subscribeAllPortalThreads,
  subscribePortalThreadMessages,
} from './portalService';
import type { PortalMessageDoc, PortalThreadDoc, PortalUserDoc } from './types';

interface PortalChatPanelProps {
  mode: 'member' | 'staff';
  currentUser: PortalUserDoc;
  memberThread?: PortalThreadDoc | null;
}

function formatMessageTime(cairoStamp: string): string {
  if (!cairoStamp) return '';
  if (cairoStamp.length >= 16) {
    return `${cairoStamp.slice(5, 10)} ${cairoStamp.slice(11, 16)}`;
  }
  return cairoStamp;
}

export const PortalChatPanel: React.FC<PortalChatPanelProps> = ({
  mode,
  currentUser,
  memberThread,
}) => {
  const isStaff = mode === 'staff';

  // Staff thread list state
  const [threads, setThreads] = useState<PortalThreadDoc[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(isStaff);
  const [threadSearch, setThreadSearch] = useState('');
  const [selectedUid, setSelectedUid] = useState<string | null>(
    isStaff ? null : currentUser.uid
  );

  // Active thread messages state
  const [messages, setMessages] = useState<PortalMessageDoc[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isStaff) {
      setSelectedUid(currentUser.uid);
      return;
    }
    setLoadingThreads(true);
    const unsub = subscribeAllPortalThreads(
      (list) => {
        setThreads(list);
        setLoadingThreads(false);
      },
      (err) => {
        console.warn('Could not subscribe portalThreads:', err);
        setLoadingThreads(false);
        setError('تعذر تحميل رسائل الأعضاء. تحقق من صلاحياتك.');
      }
    );
    return () => unsub();
  }, [isStaff, currentUser.uid]);

  const activeThread = useMemo<PortalThreadDoc | null>(() => {
    if (!isStaff) return memberThread ?? null;
    if (!selectedUid) return null;
    return threads.find((t) => t.memberUid === selectedUid) ?? null;
  }, [isStaff, memberThread, selectedUid, threads]);

  useEffect(() => {
    const targetUid = isStaff ? selectedUid : currentUser.uid;
    if (!targetUid) {
      setMessages([]);
      setLoadingMsgs(false);
      return;
    }
    setLoadingMsgs(true);
    setError(null);
    const unsub = subscribePortalThreadMessages(
      targetUid,
      (list) => {
        setMessages(list);
        setLoadingMsgs(false);
      },
      (err) => {
        console.warn('Could not subscribe portal messages:', err);
        setLoadingMsgs(false);
        setError('تعذر تحميل الرسائل حالياً.');
      }
    );
    return () => unsub();
  }, [isStaff, selectedUid, currentUser.uid]);

  // Mark unread messages as read whenever the active thread has unread items for this role
  useEffect(() => {
    if (!isStaff) {
      if (memberThread && memberThread.unreadByMember > 0) {
        void markPortalThreadRead(currentUser.uid, 'member');
      }
    } else if (activeThread && activeThread.unreadByStaff > 0) {
      void markPortalThreadRead(activeThread.memberUid, 'staff');
    }
  }, [isStaff, currentUser.uid, memberThread?.unreadByMember, activeThread?.memberUid, activeThread?.unreadByStaff]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedUid]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.memberName.toLowerCase().includes(q) ||
        t.memberEmail.toLowerCase().includes(q) ||
        t.lastMessageText.toLowerCase().includes(q)
    );
  }, [threads, threadSearch]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const targetUid = isStaff ? selectedUid : currentUser.uid;
    const clean = draft.trim();
    if (!targetUid || !clean || sending) return;

    const targetName = isStaff
      ? activeThread?.memberName || 'عضو'
      : currentUser.displayName;
    const targetEmail = isStaff
      ? activeThread?.memberEmail || ''
      : currentUser.email;

    setSending(true);
    setError(null);
    try {
      await sendPortalMessage({
        memberUid: targetUid,
        memberName: targetName,
        memberEmail: targetEmail,
        sender: currentUser,
        senderRole: isStaff ? 'staff' : 'member',
        text: clean,
      });
      setDraft('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(
        msg.startsWith('{')
          ? 'تعذر إرسال الرسالة حالياً. يرجى إعادة المحاولة.'
          : msg
      );
    } finally {
      setSending(false);
    }
  };

  const renderConversation = () => {
    const targetUid = isStaff ? selectedUid : currentUser.uid;
    if (!targetUid) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500 min-h-[340px]">
          <MessageCircle className="w-10 h-10 text-slate-300 dark:text-slate-600 mb-3" />
          <div className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            اختر محادثة عضو للرد عليها
          </div>
          <p className="text-xs text-slate-500 mt-1 max-w-xs">
            تظهر هنا جميع الرسائل الداخلية المرسلة من الأعضاء المسجلين في البوابة.
          </p>
        </div>
      );
    }

    return (
      <div className="flex flex-col flex-1 min-h-[420px] max-h-[68vh]">
        {/* Chat header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 flex items-center gap-3 shrink-0">
          {isStaff && (
            <button
              type="button"
              onClick={() => setSelectedUid(null)}
              className="md:hidden p-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer"
              aria-label="العودة للمحادثات"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
          <div className="w-9 h-9 rounded-full bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            {isStaff ? <User className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {isStaff ? activeThread?.memberName || 'عضو' : 'مراسلة المشرف والإدارة'}
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              {isStaff ? (
                <span className="font-mono-num" dir="ltr">
                  {activeThread?.memberEmail}
                </span>
              ) : (
                'تواصل مباشر وسري داخل البوابة — يصلك الرد هنا مباشرة'
              )}
            </div>
          </div>
        </div>

        {/* Messages body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/40 dark:bg-slate-950/40">
          {loadingMsgs ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
              جارٍ تحميل الرسائل...
            </div>
          ) : messages.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <MessageCircle className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                لا توجد رسائل بعد
              </div>
              <p className="text-[11px] text-slate-500">
                {isStaff
                  ? 'ابدأ بإرسال رسالة لهذا العضو.'
                  : 'اكتب استفسارك أو رقم طلبك وسيقوم المشرف بالرد عليك هنا.'}
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = isStaff ? msg.senderRole === 'staff' : msg.senderRole === 'member';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isMine ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                      isMine
                        ? 'bg-teal-700 text-white rounded-br-sm'
                        : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-bl-sm'
                    }`}
                  >
                    <div
                      className={`text-[10px] font-semibold mb-0.5 ${
                        isMine ? 'text-teal-100' : 'text-teal-700 dark:text-teal-400'
                      }`}
                    >
                      {msg.senderRole === 'staff' ? `المشرف · ${msg.senderName}` : msg.senderName}
                    </div>
                    <div>{msg.text}</div>
                  </div>
                  <span className="text-[10px] font-mono-num text-slate-400 mt-1 px-1">
                    {formatMessageTime(msg.createdAtCairo)}
                  </span>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {error && (
          <div className="mx-4 mt-2 p-2.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs">
            {error}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="p-3 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-end gap-2 shrink-0"
        >
          <textarea
            rows={1}
            maxLength={2000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={isStaff ? 'اكتب ردك للعضو...' : 'اكتب رسالتك للمشرف...'}
            className="flex-1 min-h-[42px] max-h-32 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 resize-none focus:outline-none focus:border-teal-600"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>إرسال</span>
          </button>
        </form>
      </div>
    );
  };

  if (!isStaff) {
    return (
      <div className="max-w-3xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden shadow-sm">
        {renderConversation()}
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[460px]">
      {/* Thread list sidebar */}
      <div
        className={`md:col-span-4 border-b md:border-b-0 md:border-l border-slate-200 dark:border-slate-700 flex flex-col max-h-[68vh] ${
          selectedUid ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="p-3 border-b border-slate-200 dark:border-slate-700 space-y-2">
          <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
            محادثات الأعضاء ({threads.length})
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="بحث باسم العضو أو البريد..."
              className="w-full h-9 pr-8 pl-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {loadingThreads ? (
            <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
              جارٍ التحميل...
            </div>
          ) : filteredThreads.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              لا توجد محادثات بعد.
            </div>
          ) : (
            filteredThreads.map((t) => {
              const active = selectedUid === t.memberUid;
              return (
                <button
                  key={t.memberUid}
                  type="button"
                  onClick={() => setSelectedUid(t.memberUid)}
                  className={`w-full text-right p-3.5 transition cursor-pointer flex items-start justify-between gap-2 ${
                    active
                      ? 'bg-teal-50/90 dark:bg-teal-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                        {t.memberName}
                      </span>
                      {t.unreadByStaff > 0 && (
                        <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold font-mono-num shrink-0">
                          {t.unreadByStaff}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {t.lastSenderRole === 'staff' ? 'أنت: ' : ''}
                      {t.lastMessageText}
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-400">
                      {formatMessageTime(t.lastMessageAtCairo)}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Active thread view */}
      <div className={`md:col-span-8 flex flex-col ${!selectedUid ? 'hidden md:flex' : 'flex'}`}>
        {renderConversation()}
      </div>
    </div>
  );
};
