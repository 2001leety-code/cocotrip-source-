import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import type { Language } from "@/i18n";
import {
  adminExternalInboxCopy,
  botReplyState,
  botReplyText,
  isForeignText,
  externalInboxAccountId,
  externalInboxChannelKey,
  externalInboxEmailAccountIds,
  externalInboxReplySupported,
  isExternalInboxDetail,
  isExternalInboxOverview,
  isExternalInboxRetention,
  type ExternalInboxBotReply,
  type ExternalInboxMessage,
  type ExternalInboxOverview,
  type ExternalInboxRetention,
} from "@/lib/adminExternalInboxCopy";
import { AdminWhatsAppPrivacy } from "@/components/AdminWhatsAppPrivacy";
import {
  AdminCompanyEmailReply,
  type CompanyEmailReplyTransport,
} from "@/components/AdminCompanyEmailReply";
import { selectInboxMessages } from "@/lib/selectInboxMessages";

interface Props {
  language: Language;
  previewMode?: boolean;
  previewData?: ExternalInboxOverview;
  refreshKey?: number | null;
  retentionAction?: (input: {
    messageId: string;
    expectedRevision: number;
    action: "close" | "reopen" | "protect";
    confirmation?: "ordinary_no_evidence";
  }) => Promise<ExternalInboxRetention>;
  companyEmailReplyTransport?: CompanyEmailReplyTransport;
  whatsappReplyTransport?: CompanyEmailReplyTransport<"whatsapp">;
  lineReplyTransport?: CompanyEmailReplyTransport<"line">;
  /** The inquiry an alert was about. Opened once, when it is in the list. */
  openId?: string;
}
type Account = { uid: string; getIdToken: () => Promise<string> } | null;
const buttonClass =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/20 px-3 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50";
const EMPTY_PREVIEW: ExternalInboxOverview = {
  generatedAtMs: 0,
  channels: [
    {
      channel: "email",
      status: "disabled",
      lastSuccessAtMs: null,
      lastReceivedAtMs: null,
    },
    {
      channel: "whatsapp",
      status: "disabled",
      lastSuccessAtMs: null,
      lastReceivedAtMs: null,
    },
  ],
  messages: [],
  possiblyTruncated: false,
  listStatus: "not_connected",
};

/** Korean first; what was really written or sent stays readable right under it. */
function OriginalText({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-2 border-l-2 border-white/20 pl-3">
      <p className="text-[13px] font-semibold leading-5 text-slate-300">{label}</p>
      <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-slate-300 [overflow-wrap:anywhere]">{text}</p>
    </div>
  );
}

async function accountToken(
  account: NonNullable<Account>,
  signal: AbortSignal,
) {
  if (signal.aborted) throw new Error("ABORTED");
  let onAbort = () => {};
  try {
    return await Promise.race([
      account.getIdToken(),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new Error("ABORTED"));
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function abortable<T>(promise: Promise<T>, signal: AbortSignal) {
  if (signal.aborted) throw new Error("ABORTED");
  let onAbort = () => {};
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new Error("ABORTED"));
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function InboxContent({
  language,
  previewMode = false,
  previewData,
  refreshKey,
  retentionAction,
  companyEmailReplyTransport,
  whatsappReplyTransport,
  lineReplyTransport,
  openId = "",
  account,
}: Props & { account: Account }) {
  const copy = adminExternalInboxCopy[language] || adminExternalInboxCopy.en;
  const accountLabel = (
    item: Pick<ExternalInboxMessage, "channel" | "accountId">,
  ) =>
    item.channel === "email"
      ? copy.emailAccounts[
          externalInboxAccountId(item) === externalInboxEmailAccountIds.secondary
            ? "secondary"
            : "primary"
        ]
      : null;
  const isSecondaryEmail = (
    item: Pick<ExternalInboxMessage, "channel" | "accountId">,
  ) =>
    item.channel === "email" &&
    externalInboxAccountId(item) === externalInboxEmailAccountIds.secondary;
  const titleId = useId();
  const [loaded, setLoaded] = useState<ExternalInboxOverview | null>(null);
  const data = previewMode ? previewData || EMPTY_PREVIEW : loaded;
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [loadedDetail, setDetail] = useState<
    | (ExternalInboxMessage & {
        text: string;
        retention?: ExternalInboxRetention;
        autoReply?: ExternalInboxBotReply;
        textKo?: string;
        notForAi?: boolean;
      })
    | null
  >(null);
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [retentionConfirm, setRetentionConfirm] = useState(false);
  const [retentionConflict, setRetentionConflict] = useState(false);
  const [retentionUncertain, setRetentionUncertain] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [page, setPage] = useState(0);
  const [channelFilter, setChannelFilter] = useState<
    "all" | "email" | "whatsapp" | "instagram" | "line"
  >("all");
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<"newest" | "oldest">("newest");
  const filteredMessages = selectInboxMessages(data?.messages || [], {
    channel: channelFilter,
    query,
    order,
  });
  // An open inquiry keeps its page: newer messages from a refresh must not page its reply box away.
  const selectedIndex = selected
    ? filteredMessages.findIndex((item) => item.id === selected)
    : -1;
  const visiblePage =
    selectedIndex >= 0
      ? Math.floor(selectedIndex / 5)
      : Math.min(page, Math.max(0, Math.ceil(filteredMessages.length / 5) - 1));
  const visibleMessages = filteredMessages.slice(
    visiblePage * 5,
    visiblePage * 5 + 5,
  );
  // The guest took the open message back in LINE: its words leave the screen with the next refresh of the list.
  const detail =
    loadedDetail &&
    data?.messages.some((item) => item.id === loadedDetail.id && item.kind === "unsent")
      ? { ...loadedDetail, text: "", textKo: undefined, notForAi: undefined, kind: "unsent" }
      : loadedDetail;
  const overviewRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const retentionRequest = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const selectedRef = useRef<string | null>(null);
  const lastStart = useRef(0);
  const replyDirty = useRef(false);
  const setReplyDirty = useCallback((dirty: boolean) => {
    replyDirty.current = dirty;
  }, []);
  const discardOk = () =>
    !replyDirty.current || window.confirm(copy.draftDiscardConfirm);

  const load = useCallback(async () => {
    if (previewMode || !account || overviewRequest.current) return;
    const controller = new AbortController();
    overviewRequest.current = controller;
    lastStart.current = Date.now();
    setLoading(true);
    setFailed(false);
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const token = await accountToken(account, controller.signal);
      if (controller.signal.aborted) throw new Error("ABORTED");
      const response = await fetch("/api/admin-external-inbox", {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok || !payload.ok || !isExternalInboxOverview(payload.data))
        throw new Error("INBOX_UNAVAILABLE");
      if (mounted.current && !controller.signal.aborted) {
        const next: ExternalInboxOverview = payload.data;
        setLoaded((prev) => {
          if (!prev) return next;
          // The server answers 200 + listStatus "unknown" + no messages when its list read fails: keep the old list.
          if (next.listStatus === "unknown")
            return {
              ...next,
              messages: prev.messages,
              possiblyTruncated: prev.possiblyTruncated,
            };
          // An open inquiry that fell out of the new list (e.g. pushed past the 100-message window) stays, so its reply box does.
          const open = selectedRef.current;
          const kept =
            open && !next.messages.some((item) => item.id === open)
              ? prev.messages.find((item) => item.id === open)
              : undefined;
          // An Instagram message that is gone from a complete list was taken back by the guest: its words must not stay on the screen.
          return kept && (kept.channel !== "instagram" || next.possiblyTruncated)
            ? { ...next, messages: [...next.messages, kept] }
            : next;
        });
      }
    } catch {
      // Keep the last list, the open inquiry and any typed reply; only report the failed refresh.
      if (mounted.current) setFailed(true);
    } finally {
      window.clearTimeout(timeout);
      if (overviewRequest.current === controller)
        overviewRequest.current = null;
      if (mounted.current) setLoading(false);
    }
  }, [account, previewMode]);

  useEffect(() => {
    mounted.current = true;
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    const foreground = () => {
      if (!document.hidden && Date.now() - lastStart.current >= 1000)
        void load();
    };
    const interval = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 60_000);
    window.addEventListener("focus", foreground);
    document.addEventListener("visibilitychange", foreground);
    return () => {
      mounted.current = false;
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("focus", foreground);
      document.removeEventListener("visibilitychange", foreground);
      overviewRequest.current?.abort();
      detailRequest.current?.abort();
      retentionRequest.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (Date.now() - lastStart.current >= 1000) void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load, refreshKey]);

  async function show(message: ExternalInboxMessage) {
    detailRequest.current?.abort();
    retentionRequest.current?.abort();
    selectedRef.current = message.id;
    replyDirty.current = false;
    setSelected(message.id);
    setDetail(null);
    setDetailFailed(false);
    setDetailLoading(true);
    setRetentionBusy(false);
    setRetentionConfirm(false);
    setRetentionConflict(false);
    setRetentionUncertain(false);
    if (previewMode) {
      setDetail({
        ...message,
        text: (message as { text?: string }).text || "[Synthetic preview message]",
        retention: (
          message as ExternalInboxMessage & {
            retention?: ExternalInboxRetention;
          }
        ).retention,
      });
      setDetailLoading(false);
      return;
    }
    if (!account) {
      setDetailLoading(false);
      setDetailFailed(true);
      return;
    }
    const controller = new AbortController();
    detailRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const token = await accountToken(account, controller.signal);
      if (controller.signal.aborted) throw new Error("ABORTED");
      const response = await fetch(
        `/api/admin-external-inbox?id=${encodeURIComponent(message.id)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
          cache: "no-store",
        },
      );
      const payload = await response.json();
      if (
        !response.ok ||
        !payload.ok ||
        !isExternalInboxDetail(payload.data) ||
        payload.data.id !== message.id
      )
        throw new Error("MESSAGE_NOT_AVAILABLE");
      if (
        mounted.current &&
        !controller.signal.aborted &&
        detailRequest.current === controller
      )
        setDetail(payload.data);
    } catch {
      if (mounted.current && detailRequest.current === controller)
        setDetailFailed(true);
    } finally {
      window.clearTimeout(timeout);
      if (mounted.current && detailRequest.current === controller)
        setDetailLoading(false);
    }
  }

  const openedId = useRef("");
  // "급하지 않은 메일" 알림(?inbox=mail)은 한 통이 아니라 메일 목록을 연다.
  const listRef = useRef<HTMLElement>(null);
  const listReady = openId === "mail" && Boolean(data);
  useEffect(() => {
    if (!listReady || openedId.current === openId) return;
    const timer = window.setTimeout(() => {
      openedId.current = openId;
      if (!selectedRef.current) {
        setPage(0);
        setChannelFilter("email");
      }
      window.setTimeout(
        () => listRef.current?.scrollIntoView?.({ block: "start" }),
        50,
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [listReady, openId]);
  // 알림에서 고른 글은 지금 추려 둔 목록(메일만, 찾은 말)에 없어도 찾는다. 가려져 있으면 추린 것을 풀고 연다.
  const target = openId && openId !== "mail"
    ? data?.messages.find((item) => item.id === openId)
    : undefined;
  const targetHidden = Boolean(target) && !filteredMessages.some((item) => item.id === openId);
  useEffect(() => {
    if (!target || openedId.current === openId) return;
    const timer = window.setTimeout(() => {
      openedId.current = openId;
      if (selectedRef.current === openId || !discardOk()) return;
      if (targetHidden) {
        setChannelFilter("all");
        setQuery("");
      }
      void show(target);
      // The opened inquiry decides its page, so its row is drawn a moment later.
      window.setTimeout(
        () =>
          document
            .getElementById(`${titleId}-${openId}`)
            ?.closest("li")
            ?.scrollIntoView?.({ block: "start" }),
        50,
      );
    }, 0);
    return () => window.clearTimeout(timer);
  });

  function close() {
    detailRequest.current?.abort();
    detailRequest.current = null;
    retentionRequest.current?.abort();
    retentionRequest.current = null;
    selectedRef.current = null;
    replyDirty.current = false;
    setSelected(null);
    setDetail(null);
    setDetailFailed(false);
    setDetailLoading(false);
    setRetentionBusy(false);
    setRetentionConfirm(false);
    setRetentionConflict(false);
    setRetentionUncertain(false);
  }
  async function changeRetention(action: "close" | "reopen" | "protect") {
    if (!detail?.retention || retentionBusy) return;
    if (action === "close" && !retentionConfirm) return;
    const input = {
      messageId: detail.id,
      expectedRevision: detail.retention.revision,
      action,
      ...(action === "close"
        ? { confirmation: "ordinary_no_evidence" as const }
        : {}),
    };
    const expectedCaseId = detail.retention.caseId;
    retentionRequest.current?.abort();
    const controller = new AbortController();
    retentionRequest.current = controller;
    setRetentionBusy(true);
    setRetentionConflict(false);
    setRetentionUncertain(false);
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);
    try {
      const next = retentionAction
        ? await abortable(retentionAction(input), controller.signal)
        : await (async () => {
            const token = await accountToken(account!, controller.signal);
            if (controller.signal.aborted) throw new Error("RETENTION_FAILED");
            const response = await fetch(
              "/api/admin-external-inbox-retention",
              {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify(input),
                signal: controller.signal,
                cache: "no-store",
              },
            );
            const payload = await response.json();
            if (
              !response.ok ||
              !payload.ok ||
              !isExternalInboxRetention(payload.data)
            )
              throw new Error(
                payload?.error === "CASE_TRANSITION_CONFLICT"
                  ? "RETENTION_CONFLICT"
                  : "RETENTION_FAILED",
              );
            return payload.data;
          })();
      if (
        mounted.current &&
        !controller.signal.aborted &&
        retentionRequest.current === controller &&
        selectedRef.current === input.messageId &&
        next.caseId === expectedCaseId
      ) {
        setDetail((current) =>
          current &&
          current.id === input.messageId &&
          current.retention?.caseId === expectedCaseId
            ? { ...current, retention: next }
            : current,
        );
        setRetentionConfirm(false);
      }
    } catch (error) {
      if (
        mounted.current &&
        retentionRequest.current === controller &&
        (!controller.signal.aborted || timedOut)
      ) {
        if (timedOut) setRetentionUncertain(true);
        else if (
          error instanceof Error &&
          ["RETENTION_CONFLICT", "CASE_TRANSITION_CONFLICT"].includes(
            error.message,
          )
        )
          setRetentionConflict(true);
        else setDetailFailed(true);
      }
    } finally {
      window.clearTimeout(timeout);
      if (retentionRequest.current === controller)
        retentionRequest.current = null;
      if (mounted.current && selectedRef.current === input.messageId)
        setRetentionBusy(false);
    }
  }
  function time(ms: number | null) {
    return ms && Number.isFinite(ms)
      ? new Date(ms).toLocaleString(copy.locale, {
          timeZone: "Asia/Seoul",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }) + " KST"
      : copy.noTime;
  }

  return (
    <section
      ref={listRef}
      aria-labelledby={titleId}
      className="min-w-0 scroll-mt-20 text-slate-100"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-[15px] font-bold">
            {copy.title}
          </h2>
          <p className="mt-0.5 text-[13px] leading-5 text-slate-400">
            {copy.subtitle}
          </p>
        </div>
        <button
          type="button"
          className={`${buttonClass} shrink-0`}
          disabled={loading || previewMode || !account}
          onClick={() => {
            void load();
          }}
        >
          {copy.refresh}
        </button>
      </div>
      {loading && (
        <p role="status" className="mt-3 text-sm text-slate-300">
          {copy.loading}
        </p>
      )}
      {(failed || data?.listStatus === "unknown") && (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-amber-300/30 p-3 text-sm leading-6 text-amber-100"
        >
          {copy.failed}
        </p>
      )}
      {data && (
        <>
          {data.listStatus !== "unknown" && data.messages.length === 0 && (
            <p className="mt-4 text-sm leading-6 text-slate-300">
              {data.listStatus === "not_connected"
                ? copy.disconnected
                : copy.empty}
            </p>
          )}
          {data.messages.length > 0 && (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 text-xs text-slate-300">
                  {copy.channelLabel}
                  <select
                    aria-label={copy.channelLabel}
                    className={`${buttonClass} mt-1 w-full bg-[#111318] font-normal`}
                    value={channelFilter}
                    onChange={(event) => {
                      if (!discardOk()) return;
                      close();
                      setPage(0);
                      setChannelFilter(
                        event.target.value as typeof channelFilter,
                      );
                    }}
                  >
                    <option value="all">{copy.allChannels}</option>
                    <option value="email">{copy.email}</option>
                    <option value="whatsapp">{copy.whatsapp}</option>
                    {data.channels.some((item) => item.channel === "instagram") && <option value="instagram">{copy.instagram}</option>}
                    {data.channels.some((item) => item.channel === "line") && <option value="line">{copy.line}</option>}
                  </select>
                </label>
                <label className="min-w-0 text-xs text-slate-300">
                  {copy.orderLabel}
                  <select
                    aria-label={copy.orderLabel}
                    className={`${buttonClass} mt-1 w-full bg-[#111318] font-normal`}
                    value={order}
                    onChange={(event) => {
                      if (!discardOk()) return;
                      close();
                      setPage(0);
                      setOrder(event.target.value as typeof order);
                    }}
                  >
                    <option value="newest">{copy.newest}</option>
                    <option value="oldest">{copy.oldest}</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs text-slate-300">
                {copy.searchLabel}
                <input
                  type="search"
                  autoComplete="off"
                  maxLength={160}
                  className={`${buttonClass} ph-no-capture mt-1 w-full bg-[#111318] !text-base font-normal`}
                  value={query}
                  onChange={(event) => {
                    if (!discardOk()) return;
                    close();
                    setPage(0);
                    setQuery(event.target.value);
                  }}
                />
              </label>
              <p className="text-xs leading-5 text-slate-400">
                {copy.filterScope}
              </p>
              {(query || channelFilter !== "all" || order !== "newest") && (
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => {
                    if (!discardOk()) return;
                    close();
                    setPage(0);
                    setQuery("");
                    setChannelFilter("all");
                    setOrder("newest");
                  }}
                >
                  {copy.clearFilters}
                </button>
              )}
              {filteredMessages.length === 0 && (
                <p role="status" className="text-sm leading-6 text-slate-300">
                  {copy.noMatches}
                </p>
              )}
            </div>
          )}
          {filteredMessages.length > 0 && (
            <ul className="mt-2 divide-y divide-white/[0.08]">
              {visibleMessages.map((message) => (
                <li
                  key={message.id}
                  className="min-w-0 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span>
                      {copy[message.channel]}
                      {message.channel === "email" &&
                        ` · ${accountLabel(message)}`}
                    </span>
                    <time dateTime={new Date(message.sourceAtMs).toISOString()}>
                      {time(message.sourceAtMs)}
                    </time>
                  </div>
                  <div className="mt-1 flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                  <p className="break-words text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">
                    {message.channel === "email"
                      ? message.subject || copy.noSubject
                      : message.channel === "line"
                        ? `${copy.lineSender} (${message.sender.slice(-4)})`
                        : /^[A-Z]{2}\./.test(message.sender)
                        ? `${copy.usernameSender} (${message.sender})`
                        : message.sender || copy.noSender}
                  </p>
                  {message.about && (
                    <p lang="ko" className="mt-0.5 break-words text-[13px] leading-5 text-sky-200 [overflow-wrap:anywhere]">
                      {message.about}
                    </p>
                  )}
                  {message.channel === "email" && (
                    <p className="mt-0.5 break-words text-[13px] leading-5 text-slate-400 [overflow-wrap:anywhere]">
                      {message.sender || copy.noSender}
                    </p>
                  )}
                  </div>
                  <button
                    type="button"
                    className={`${buttonClass} shrink-0`}
                    aria-expanded={selected === message.id}
                    aria-controls={`${titleId}-${message.id}`}
                    onClick={() => {
                      if (!discardOk()) return;
                      if (selected === message.id) {
                        setPage(visiblePage);
                        close();
                      } else void show(message);
                    }}
                  >
                    {selected === message.id ? copy.close : copy.show}
                  </button>
                  </div>
                  {selected === message.id && (
                    <div
                      id={`${titleId}-${message.id}`}
                      className="mt-3 border-t border-white/10 pt-3"
                    >
                      {detailLoading && (
                        <p role="status" className="text-sm text-slate-300">
                          {copy.loading}
                        </p>
                      )}
                      {detailFailed && (
                        <p
                          role="alert"
                          className="text-sm leading-6 text-amber-100"
                        >
                          {copy.detailFailed}
                        </p>
                      )}
                      {detail && (
                        <>
                          {detail.textKo ? (
                            <>
                              <p className="whitespace-pre-wrap break-words text-sm leading-7 text-slate-100 [overflow-wrap:anywhere]">
                                {detail.textKo}
                              </p>
                              <p className="mt-1 text-[13px] leading-5 text-slate-300">
                                {copy.translationNote}
                              </p>
                              <OriginalText label={copy.originalText} text={detail.text} />
                            </>
                          ) : (
                            <>
                              <p className="whitespace-pre-wrap break-words text-sm leading-7 text-slate-100 [overflow-wrap:anywhere]">
                                {detail.text || (detail.channel === "line" && detail.kind === "unsent" ? copy.lineUnsent : copy.emptyText)}
                              </p>
                              {detail.channel !== "email" && isForeignText(detail.text) && (
                                <p className="mt-1 text-[13px] leading-5 text-slate-300">
                                  {detail.notForAi ? copy.notForAi : copy.noTranslation}
                                </p>
                              )}
                            </>
                          )}
                          {detail.autoReply && (
                            <div className="mt-3 rounded-xl border border-white/15 p-3">
                              <p className="text-[13px] font-semibold leading-5 text-slate-200">
                                {copy.botReplyTitle}
                              </p>
                              {botReplyText(detail.autoReply).korean && (
                                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-100 [overflow-wrap:anywhere]">
                                  {botReplyText(detail.autoReply).korean}
                                </p>
                              )}
                              {botReplyText(detail.autoReply).original && (
                                <OriginalText label={copy.originalText} text={botReplyText(detail.autoReply).original} />
                              )}
                              <p className="mt-2 text-[13px] leading-5 text-slate-300">
                                {copy.botReplyStatus[botReplyState(detail.autoReply)]}
                                {detail.autoReply.needsStaff &&
                                  botReplyState(detail.autoReply) === "sent" &&
                                  ` ${copy.botReplyNeedsStaff}`}
                              </p>
                            </div>
                          )}
                          {isSecondaryEmail(detail) && (
                            <p className="mt-3 text-xs leading-5 text-slate-300">
                              {copy.secondaryReceiveOnly}
                            </p>
                          )}
                          {(detail.truncated || detail.channel === "email") && (
                            <p className="mt-3 text-xs leading-5 text-slate-300">
                              {copy.clipped}
                            </p>
                          )}
                          {detail.channel === "email" &&
                            externalInboxReplySupported(detail) &&
                            (!previewMode || companyEmailReplyTransport) && (
                            <AdminCompanyEmailReply
                              key={`${detail.id}:${detail.sourceAtMs}`}
                              language={language}
                              messageId={detail.id}
                              sourceAtMs={detail.sourceAtMs}
                              account={account}
                              transport={companyEmailReplyTransport}
                              onDirtyChange={setReplyDirty}
                            />
                          )}
                          {detail.channel === "instagram" && (
                            <p className="mt-3 text-[13px] leading-5 text-slate-300">{copy.instagramReply}</p>
                          )}
                          {detail.channel === "whatsapp" &&
                            (!previewMode || whatsappReplyTransport) && (
                            <AdminCompanyEmailReply
                              key={`whatsapp:${detail.id}:${detail.sourceAtMs}`}
                              channel="whatsapp"
                              language={language}
                              messageId={detail.id}
                              sourceAtMs={detail.sourceAtMs}
                              account={account}
                              transport={whatsappReplyTransport}
                              onDirtyChange={setReplyDirty}
                            />
                          )}
                          {detail.channel === "line" && detail.kind !== "unsent" && (!previewMode || lineReplyTransport) && (
                            <AdminCompanyEmailReply
                              key={`line:${detail.id}:${detail.sourceAtMs}`}
                              channel="line"
                              language={language}
                              messageId={detail.id}
                              sourceAtMs={detail.sourceAtMs}
                              account={account}
                              guestText={detail.text}
                              transport={lineReplyTransport}
                              onDirtyChange={setReplyDirty}
                            />
                          )}
                          {detail.retention && (
                            <div className="mt-4 rounded-xl border border-violet-300/20 p-3 text-sm">
                              <p className="font-semibold">
                                {copy.retentionTitle}
                              </p>
                              <p className="mt-1 text-slate-300">
                                <span>
                                  {
                                    copy.retentionStatus[
                                      detail.retention.status
                                    ]
                                  }
                                </span>
                                <span aria-hidden="true"> · </span>
                                {copy.retentionWindow}
                              </p>
                              {detail.retention.status === "closed" && (
                                <dl className="mt-2 grid gap-1 text-xs leading-5 text-slate-300">
                                  <div>
                                    <dt className="inline font-semibold">
                                      {copy.retentionClosedAt}:{" "}
                                    </dt>
                                    <dd className="inline">
                                      {time(detail.retention.closedAtMs)}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt className="inline font-semibold">
                                      {copy.retentionDeleteAfter}:{" "}
                                    </dt>
                                    <dd className="inline">
                                      {time(detail.retention.deleteAfterMs)}
                                    </dd>
                                  </div>
                                </dl>
                              )}
                              {detail.retention.status === "protected" && (
                                <p className="mt-2 text-amber-100">
                                  {copy.retentionProtected}
                                </p>
                              )}
                              {detail.retention.reviewRequired && (
                                <p className="mt-1 text-amber-100">
                                  {copy.retentionReview}
                                </p>
                              )}
                              {retentionConflict && (
                                <p role="alert" className="mt-2 text-amber-100">
                                  {copy.retentionConflict}
                                </p>
                              )}
                              {retentionUncertain && (
                                <p role="alert" className="mt-2 text-amber-100">
                                  {copy.retentionUncertain}
                                </p>
                              )}
                              <p className="mt-2 text-xs leading-5 text-slate-300">
                                {copy.retentionWarning}
                              </p>
                              <div className="mt-3 flex flex-wrap gap-2">
                                {detail.retention.status === "open" && (
                                  <>
                                    <button
                                      type="button"
                                      className={buttonClass}
                                      disabled={
                                        retentionBusy ||
                                        (!retentionAction && !account)
                                      }
                                      onClick={() =>
                                        void changeRetention("protect")
                                      }
                                    >
                                      {copy.protect}
                                    </button>
                                    <label className="flex min-h-[44px] items-center gap-2 text-xs">
                                      <input
                                        type="checkbox"
                                        checked={retentionConfirm}
                                        onChange={(event) =>
                                          setRetentionConfirm(
                                            event.target.checked,
                                          )
                                        }
                                        disabled={
                                          retentionBusy ||
                                          (!retentionAction && !account)
                                        }
                                      />
                                      {copy.closeConfirm}
                                    </label>
                                    <button
                                      type="button"
                                      className={buttonClass}
                                      disabled={
                                        retentionBusy ||
                                        (!retentionAction && !account) ||
                                        !retentionConfirm
                                      }
                                      onClick={() =>
                                        void changeRetention("close")
                                      }
                                    >
                                      {copy.closeCase}
                                    </button>
                                  </>
                                )}
                                {detail.retention.status === "closed" && (
                                  <button
                                    type="button"
                                    className={buttonClass}
                                    disabled={
                                      retentionBusy ||
                                      (!retentionAction && !account)
                                    }
                                    onClick={() =>
                                      void changeRetention("reopen")
                                    }
                                  >
                                    {copy.reopen}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {filteredMessages.length > 5 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-300" role="status">
                {copy.range(
                  visiblePage * 5 + 1,
                  Math.min(visiblePage * 5 + 5, filteredMessages.length),
                  filteredMessages.length,
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={buttonClass}
                  disabled={visiblePage === 0}
                  onClick={() => {
                    if (!discardOk()) return;
                    close();
                    setPage(visiblePage - 1);
                  }}
                >
                  {copy.previous}
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={(visiblePage + 1) * 5 >= filteredMessages.length}
                  onClick={() => {
                    if (!discardOk()) return;
                    close();
                    setPage(visiblePage + 1);
                  }}
                >
                  {copy.next}
                </button>
              </div>
            </div>
          )}
          <dl className="mt-4 divide-y divide-white/[0.08] border-y border-white/[0.08]">
            {data.channels.map((channel) => (
              <div
                key={externalInboxChannelKey(channel)}
                className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 py-2.5 text-[13px] leading-5"
              >
                <dt className="font-semibold">
                  {copy[channel.channel]}
                  {channel.channel === "email" && ` · ${accountLabel(channel)}`}
                </dt>
                {isSecondaryEmail(channel) && (
                  <dd className="order-last w-full text-xs text-slate-400">
                    {copy.secondaryReceiveOnly}
                  </dd>
                )}
                <dd className="text-slate-300">
                  {copy.statuses[channel.status] || copy.statuses.unknown}
                </dd>
                <dd className="w-full text-xs text-slate-400">
                  {channel.channel === "email"
                    ? copy.lastSync
                    : copy.lastReceived}
                  :{" "}
                  {time(
                    channel.channel === "email"
                      ? channel.lastSuccessAtMs
                      : channel.lastReceivedAtMs,
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {data.retentionMaintenance && (
            <div
              className="mt-3"
              role="status"
              aria-label={copy.maintenanceTitle}
            >
              <p className="text-xs font-semibold text-slate-200">
                {copy.maintenanceTitle}
              </p>
              <p
                className={`text-xs ${data.retentionMaintenance.status === "ok" ? "text-emerald-200" : data.retentionMaintenance.status === "not_active" ? "text-slate-300" : "text-amber-100"}`}
              >
                {copy.maintenanceStatus[data.retentionMaintenance.status]}
              </p>
              {(data.retentionMaintenance.checkedAtMs ||
                data.retentionMaintenance.copiesPurged !== null ||
                data.retentionMaintenance.draftsPurged !== null) && (
                <p className="mt-1 text-xs leading-5 text-slate-300">
                  {data.retentionMaintenance.checkedAtMs
                    ? `${copy.maintenanceChecked}: ${time(data.retentionMaintenance.checkedAtMs)}`
                    : ""}
                  {data.retentionMaintenance.copiesPurged !== null
                    ? `${data.retentionMaintenance.checkedAtMs ? " · " : ""}${copy.copiesPurged(data.retentionMaintenance.copiesPurged)}`
                    : ""}
                  {data.retentionMaintenance.draftsPurged !== null
                    ? `${data.retentionMaintenance.checkedAtMs || data.retentionMaintenance.copiesPurged !== null ? " · " : ""}${copy.draftsPurged(data.retentionMaintenance.draftsPurged)}`
                    : ""}
                </p>
              )}
            </div>
          )}
          <p className="mt-3 text-xs leading-5 text-slate-400">
            {copy.limited}
          </p>
        </>
      )}
      <p className="mt-1 text-xs leading-5 text-slate-400">{copy.scope}</p>
      <AdminWhatsAppPrivacy language={language} previewMode={previewMode} />
    </section>
  );
}

/** Account changes remount the entire state so prior-company content cannot flash after sign-out. */
export function AdminExternalInbox(props: Props) {
  const { user } = useAuth();
  return (
    <InboxContent
      key={props.previewMode ? "preview" : user?.uid || "signed-out"}
      {...props}
      account={user || null}
    />
  );
}
