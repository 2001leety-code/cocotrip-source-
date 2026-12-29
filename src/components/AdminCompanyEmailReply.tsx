import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Language } from "@/i18n";
import { KoreanReply } from "@/components/admin/KoreanReply";
import { rememberKorean, textLanguage, useReplyKoreanEnabled } from "@/lib/replyKorean";
import {
  adminCompanyEmailReplyCopy,
  adminLineReplyCopy,
  adminWhatsAppDraftCopy,
  adminWhatsAppReplyCopy,
  lineReplyBlockedReason,
  MANUAL_REPLY_ENDPOINTS,
  whatsappReplyBlockedReason,
  isCompanyEmailReplyActionResult,
  isCompanyEmailReplyDetail,
  isWhatsAppDraftSuggestion,
  type CompanyEmailReplyActionInput,
  type CompanyEmailReplyDetail,
  type ManualReplyChannel,
  type WhatsAppDraftSuggestion,
} from "@/lib/adminCompanyEmailReply";

type Account = { getIdToken: () => Promise<string> } | null;

export interface CompanyEmailReplyTransport<C extends ManualReplyChannel = "email"> {
  load: (
    messageId: string,
    signal: AbortSignal,
  ) => Promise<CompanyEmailReplyDetail<C>>;
  action: (
    input: CompanyEmailReplyActionInput<C>,
    signal: AbortSignal,
  ) => Promise<{ ok: boolean; code: string }>;
  /** AI draft text for the text box (WhatsApp and company email). Never saves or sends. */
  suggest?: (messageId: string, signal: AbortSignal) => Promise<WhatsAppDraftSuggestion>;
}

interface Props<C extends ManualReplyChannel = "email"> {
  language: Language;
  messageId: string;
  sourceAtMs: number;
  account: Account;
  channel?: C;
  transport?: CompanyEmailReplyTransport<C>;
  /** What the guest wrote: a reply written in Korean starts in this language. */
  guestText?: string;
  /** Reports whether the box holds text that is not the saved draft, so the inbox can ask before discarding it. */
  onDirtyChange?: (dirty: boolean) => void;
}

const buttonClass =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/20 px-3 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50";

/** 보내기는 노랑 (운영자 2026-12-29). 다른 채널의 단추 색은 컨트롤 색 고침(#1806)이 맡는다. */
const SEND_CLASS =
  "mt-2 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#ffc917] px-4 text-base font-bold text-[#23211f] hover:bg-[#ffd447] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50";

async function token(account: NonNullable<Account>, signal: AbortSignal) {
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

function uuid() {
  if (
    typeof crypto === "undefined" ||
    typeof crypto.randomUUID !== "function"
  )
    return "";
  return crypto.randomUUID();
}

function time(copy: (typeof adminCompanyEmailReplyCopy)[Language], value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) return copy.noTime;
  return `${new Date(value).toLocaleString(copy.locale, {
    timeZone: "Asia/Seoul",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })} KST`;
}

function conflict(code: string) {
  return [
    "DRAFT_CONFLICT",
    "SOURCE_EXPIRED",
    "DRAFT_EXPIRED",
    "RETENTION_CHANGED",
    "APPROVAL_EXPIRED",
  ].includes(code);
}

function uncertain(code: string) {
  return ["DELIVERY_UNCERTAIN", "REPLY_UNAVAILABLE"].includes(code);
}

export function AdminCompanyEmailReply<C extends ManualReplyChannel = "email">({
  language,
  messageId,
  sourceAtMs,
  account,
  transport,
  channel = "email" as C,
  guestText,
  onDirtyChange,
}: Props<C>) {
  const copy = channel === "whatsapp"
    ? adminWhatsAppReplyCopy[language] || adminWhatsAppReplyCopy.ko
    : channel === "line" ? adminLineReplyCopy[language] || adminLineReplyCopy.ko
    : adminCompanyEmailReplyCopy[language] || adminCompanyEmailReplyCopy.en;
  const line = channel === "line" ? adminLineReplyCopy[language] || adminLineReplyCopy.ko : null;
  const endpoint = MANUAL_REPLY_ENDPOINTS[channel];
  const titleId = useId();
  const [data, setData] = useState<CompanyEmailReplyDetail<C> | null>(null);
  const loaded = data !== null;
  const koreanToken = useMemo(() => (account && !transport && loaded ? () => account.getIdToken() : null), [account, loaded, transport]);
  const koreanOn = useReplyKoreanEnabled(koreanToken);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  /** 한국어로 쓰는 중. draft 는 아직 옛 글이라 이 동안은 저장도 발송도 할 수 없다. */
  const [writing, setWriting] = useState(false);
  const [uncertainLock, setUncertainLock] = useState(false);
  const [problem, setProblem] = useState<"failed" | "conflict" | "uncertain" | null>(null);
  const loadRequest = useRef<AbortController | null>(null);
  const actionRequest = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const keyRef = useRef("");

  // keepText: reload server state after a rejected action but leave the typed text on screen.
  const get = useCallback(async (keepText?: string) => {
    loadRequest.current?.abort();
    const controller = new AbortController();
    loadRequest.current = controller;
    setLoading(true);
    setProblem(null);
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const result = transport
        ? await abortable(transport.load(messageId, controller.signal), controller.signal)
        : await (async () => {
            if (!account) throw new Error("AUTH_REQUIRED");
            const bearer = await token(account, controller.signal);
            const response = await fetch(
              `${endpoint}?id=${encodeURIComponent(messageId)}`,
              {
                headers: { Authorization: `Bearer ${bearer}` },
                signal: controller.signal,
                cache: "no-store",
              },
            );
            const payload = await response.json();
            if (!response.ok || !payload?.ok || !isCompanyEmailReplyDetail(payload.data, channel))
              throw new Error("REPLY_UNAVAILABLE");
            return payload.data;
          })();
      if (
        !isCompanyEmailReplyDetail(result, channel) ||
        result.messageId !== messageId ||
        (result.sourceAtMs !== sourceAtMs && result.sourceAtMs !== 0)
      )
        throw new Error("REPLY_UNAVAILABLE");
      if (mounted.current && loadRequest.current === controller) {
        setData(result);
        const saved = result.workflow;
        if (keepText === undefined) {
          setDraft(saved?.request.text || "");
          keyRef.current = saved?.request.key || uuid();
        } else if (saved && keepText === saved.request.text)
          keyRef.current = saved.request.key;
        else if (!keyRef.current || keyRef.current === saved?.request.key)
          keyRef.current = uuid();
        setConfirmed(false);
        setUncertainLock(false);
      }
    } catch {
      if (mounted.current && loadRequest.current === controller) {
        // A failed reload after a rejected action keeps the last state so the typed text stays visible.
        if (keepText === undefined) setData(null);
        setProblem("failed");
      }
    } finally {
      window.clearTimeout(timeout);
      if (loadRequest.current === controller) loadRequest.current = null;
      if (mounted.current) setLoading(false);
    }
  }, [account, channel, endpoint, messageId, sourceAtMs, transport]);

  useEffect(() => {
    mounted.current = true;
    const start = window.setTimeout(() => {
      void get();
    }, 0);
    return () => {
      mounted.current = false;
      window.clearTimeout(start);
      loadRequest.current?.abort();
      actionRequest.current?.abort();
    };
  }, [get]);

  async function submit(action: "draft" | "send") {
    if (!data || busy || writing || !keyRef.current || (action === "send" && uncertainLock)) return;
    if (action === "draft" && (!data.canCompose || !draft.trim() || draft.length > 4000))
      return;
    const workflow = data.workflow;
    if (
      action === "send" &&
      (!data.canSend ||
        !workflow ||
        workflow.providerAccepted ||
        !confirmed ||
        draft !== workflow.request.text)
    )
      return;
    actionRequest.current?.abort();
    const controller = new AbortController();
    actionRequest.current = controller;
    setBusy(true);
    setProblem(null);
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);
    const request = {
      messageId,
      channel,
      expectedSourceAtMs: sourceAtMs,
      text: draft,
      key: keyRef.current || workflow?.request.key || "",
    };
    const input: CompanyEmailReplyActionInput<C> =
      action === "draft"
        ? {
            action,
            request,
            ...(workflow
              ? {
                  expectedRevision: workflow.revision,
                  expectedDraftHash: workflow.draftHash,
                }
              : {}),
          }
        : {
            action,
            request,
            expectedRevision: workflow!.revision,
            expectedDraftHash: workflow!.draftHash,
            expectedApprovalExpiresAtMs: workflow!.approvalExpiresAtMs,
            confirmed: true,
            ...(workflow!.status === "failed_pre_send"
              ? { expectedFailedAttemptId: workflow!.failedAttemptId }
              : {}),
          };
    try {
      const result = transport
        ? await abortable(transport.action(input, controller.signal), controller.signal)
        : await (async () => {
            if (!account) throw new Error("AUTH_REQUIRED");
            const bearer = await token(account, controller.signal);
            const response = await fetch(endpoint, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${bearer}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(input),
              signal: controller.signal,
              cache: "no-store",
            });
            const payload = await response.json();
            if (!isCompanyEmailReplyActionResult(payload))
              throw new Error("REPLY_UNAVAILABLE");
            return payload;
          })();
      if (!isCompanyEmailReplyActionResult(result)) throw new Error("REPLY_UNAVAILABLE");
      const nextProblem = result.ok
        ? null
        : conflict(result.code)
          ? "conflict"
          : uncertain(result.code)
            ? "uncertain"
            : "failed";
      if (mounted.current && actionRequest.current === controller) {
        setConfirmed(false);
        // This key is already bound to other text on the server; only a fresh key can save this text.
        if (result.code === "REQUEST_KEY_CONFLICT") keyRef.current = uuid();
        await get(result.ok ? undefined : draft);
        if (nextProblem && mounted.current && actionRequest.current === controller) {
          setProblem(nextProblem);
          if (action === "send" && nextProblem === "uncertain") setUncertainLock(true);
        }
      }
    } catch {
      if (mounted.current && actionRequest.current === controller) {
        const unknownSend = action === "send";
        setConfirmed(false);
        if (unknownSend) setUncertainLock(true);
        setProblem(timedOut || unknownSend ? "uncertain" : "failed");
      }
    } finally {
      window.clearTimeout(timeout);
      if (actionRequest.current === controller) actionRequest.current = null;
      if (mounted.current) setBusy(false);
    }
  }

  // AI draft: fills the text box only. Saving, the confirmation tick and sending stay the existing human steps.
  // Email: only mail the reply policy can answer. REPLY_CONTEXT_MISSING (list, automatic, unclear headers) is a hand-written draft only.
  const draftCopy = adminWhatsAppDraftCopy[language] || adminWhatsAppDraftCopy.ko;
  const canSuggest = Boolean(data?.canCompose && !line && (channel === "whatsapp" || data.reason !== "REPLY_CONTEXT_MISSING"));
  const [aiBusy, setAiBusy] = useState(false);
  const [aiFailed, setAiFailed] = useState(false);
  const [aiWarnings, setAiWarnings] = useState<WhatsAppDraftSuggestion["warnings"]>([]);
  const [aiGloss, setAiGloss] = useState("");
  const suggestRequest = useRef<AbortController | null>(null);
  useEffect(() => () => suggestRequest.current?.abort(), []);

  // Same key rule as typing: a changed text gets a fresh request key, the saved text keeps its own key.
  function changeDraft(nextDraft: string) {
    const saved = data?.workflow;
    if (saved) {
      if (nextDraft === saved.request.text) keyRef.current = saved.request.key;
      else if (keyRef.current === saved.request.key) keyRef.current = uuid();
    }
    setDraft(nextDraft);
    setConfirmed(false);
  }

  function koreanWriting(on: boolean) {
    setWriting(on);
    if (on) setConfirmed(false);
  }

  async function suggestDraft() {
    if (!canSuggest || busy || aiBusy || writing) return;
    suggestRequest.current?.abort();
    const controller = new AbortController();
    suggestRequest.current = controller;
    setAiBusy(true);
    setAiFailed(false);
    setAiWarnings([]);
    setAiGloss("");
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    try {
      const result = transport?.suggest
        ? await abortable(transport.suggest(messageId, controller.signal), controller.signal)
        : await (async () => {
            if (!account) throw new Error("AUTH_REQUIRED");
            const bearer = await token(account, controller.signal);
            const response = await fetch(channel === "whatsapp" ? "/api/admin-whatsapp-draft-suggest" : "/api/admin-company-email-draft-suggest", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${bearer}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ messageId }),
              signal: controller.signal,
              cache: "no-store",
            });
            const payload = await response.json();
            if (!response.ok || !payload?.ok) throw new Error("DRAFT_UNAVAILABLE");
            return payload.data;
          })();
      if (!isWhatsAppDraftSuggestion(result)) throw new Error("DRAFT_UNAVAILABLE");
      if (mounted.current && suggestRequest.current === controller) {
        if (result.koreanGloss) rememberKorean(result.text, result.koreanGloss);
        changeDraft(result.text);
        setAiWarnings(result.warnings);
        setAiGloss(result.koreanGloss || "");
      }
    } catch {
      if (mounted.current && suggestRequest.current === controller) setAiFailed(true);
    } finally {
      window.clearTimeout(timeout);
      if (suggestRequest.current === controller) suggestRequest.current = null;
      if (mounted.current) setAiBusy(false);
    }
  }

  const workflow = data?.workflow || null;
  const editingDiffers = Boolean(workflow && draft !== workflow.request.text);
  const dirty = writing || (draft.trim() !== "" && draft !== (workflow?.request.text || ""));
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const retrying = workflow?.status === "failed_pre_send";
  const blockedReason = channel === "whatsapp"
    ? whatsappReplyBlockedReason(language, data?.reason || null)
    : line ? lineReplyBlockedReason(language, data?.reason || null)
    : copy.unavailable;
  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 rounded-xl border border-violet-300/20 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="text-sm font-semibold">
          {copy.title}
        </h3>
        <button
          type="button"
          className={buttonClass}
          disabled={loading || busy}
          onClick={() => void get(dirty ? draft : undefined)}
        >
          {copy.refresh}
        </button>
      </div>
      {loading && <p role="status" className="mt-3 text-sm text-slate-300">{copy.loading}</p>}
      {problem && (
        <p role="alert" className="mt-3 text-sm leading-6 text-amber-100">
          {problem === "uncertain"
            ? copy.uncertain
            : problem === "conflict"
              ? copy.conflict
              : copy.failed}
        </p>
      )}
      {!loading && !data && <p className="mt-3 text-sm leading-6 text-amber-100">{copy.unavailable}</p>}
      {data && (
        <>
          <dl className="mt-3 grid gap-1 text-xs leading-5 text-slate-300">
            {data.recipient && (
              <div>
                <dt className="inline font-semibold">{copy.recipient}: </dt>
                <dd className="inline break-all">{line ? `${line.guest} (${data.recipient.slice(-4)})` : data.recipient}</dd>
              </div>
            )}
            {workflow && (
              <>
                <div>
                  <dt className="inline font-semibold">{copy.draftExpires}: </dt>
                  <dd className="inline">{time(copy, workflow.draftExpiresAtMs)}</dd>
                </div>
                {workflow.approvalExpiresAtMs > 0 && (
                  <div>
                    <dt className="inline font-semibold">{copy.approvalExpires}: </dt>
                    <dd className="inline">{time(copy, workflow.approvalExpiresAtMs)}</dd>
                  </div>
                )}
              </>
            )}
          </dl>
          {!data.canCompose && !workflow ? (
            <p className="mt-3 text-sm leading-6 text-amber-100">{blockedReason}</p>
          ) : workflow?.providerAccepted ? (
            <div className="mt-3 rounded-lg border border-emerald-300/30 p-3 text-sm leading-6 text-slate-100">
              <p className="font-semibold">{copy.gmailAccepted}</p>
              <p className="mt-1 text-slate-300">{copy.gmailAcceptedHint}</p>
            </div>
          ) : (
            <>
              <KoreanReply value={draft} onChange={changeDraft} onWriting={koreanWriting} disabled={busy || aiBusy || !data.canCompose} token={koreanToken} language={guestText ? textLanguage(guestText) : undefined}>
                <label className="mt-3 block text-sm font-semibold">
                  {copy.draft}
                  <textarea
                    className="ph-no-capture mt-1 min-h-32 w-full rounded-xl border border-white/20 bg-bg-card p-3 text-sm font-normal leading-6 text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50"
                    value={draft}
                    maxLength={4000}
                    placeholder={copy.placeholder}
                    disabled={busy || !data.canCompose}
                    onChange={(event) => changeDraft(event.target.value)}
                  />
                </label>
              </KoreanReply>
              <p className="mt-2 text-xs leading-5 text-slate-300">{copy.draftHint}</p>
              {line && <p className="mt-2 text-xs leading-5 text-slate-300">{line.quota}</p>}
              {(channel === "whatsapp" || line) && !data.canSend && data.reason && (
                <p className="mt-2 text-sm leading-6 text-amber-100">{blockedReason}</p>
              )}
              <p className="mt-2 text-xs text-slate-300">
                {workflow ? copy.savedDraft : copy.noDraft}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {canSuggest && (
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy || aiBusy || writing}
                    onClick={() => void suggestDraft()}
                  >
                    {aiBusy ? draftCopy.busy : draftCopy.button}
                  </button>
                )}
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy || aiBusy || writing || !data.canCompose || !draft.trim() || draft.length > 4000}
                  onClick={() => void submit("draft")}
                >
                  {copy.saveDraft}
                </button>
              </div>
              {canSuggest && (
                <p className="mt-2 text-xs leading-5 text-slate-300">{draftCopy.hint}</p>
              )}
              {aiFailed && (
                <p role="alert" className="mt-2 text-sm leading-6 text-amber-100">{draftCopy.failed}</p>
              )}
              {aiWarnings.length > 0 && (
                <div role="status" className="mt-2 rounded-lg border border-amber-300/30 p-2 text-xs leading-5 text-amber-100">
                  <p className="font-semibold">{draftCopy.warningsTitle}</p>
                  <ul className="mt-1 list-disc pl-4">
                    {aiWarnings.map((code) => (
                      <li key={code}>{draftCopy[code]}</li>
                    ))}
                  </ul>
                </div>
              )}
              {aiGloss && !koreanOn && (
                <div role="note" aria-label={draftCopy.gloss} className="mt-2 rounded-lg border border-white/15 p-2 text-xs leading-5 text-slate-200">
                  <p className="font-semibold">{draftCopy.gloss}</p>
                  <p className="ph-no-capture mt-1 whitespace-pre-wrap">{aiGloss}</p>
                </div>
              )}
              {workflow && !editingDiffers && data.canSend && (
                <div className="mt-4 border-t border-white/10 pt-3">
                  <label className="flex min-h-[44px] items-center gap-2 text-xs leading-5">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={busy || writing}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    {retrying ? copy.retryApprove : copy.approve}
                  </label>
                  {retrying && (
                    <p className="mt-2 text-xs leading-5 text-slate-300">
                      {copy.retryHint}
                    </p>
                  )}
                  <button
                    type="button"
                    className={line ? SEND_CLASS : `${buttonClass} mt-2`}
                    disabled={busy || writing || uncertainLock || !confirmed}
                    onClick={() => void submit("send")}
                  >
                    {busy ? copy.sending : retrying ? copy.retrySend : copy.send}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
