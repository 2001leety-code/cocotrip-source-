import { useCallback, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import AdminAiOpsCenter from "@/pages/AdminAiOpsCenter";
import type { OpsCenterData } from "@/pages/AdminAiOpsCenter";
import type {
  WebchatDetail,
  WebchatOverview,
} from "@/lib/adminWebchatInboxContract";
import {
  operationalWorkflowNames,
  type OperationalChecksData,
} from "@/lib/adminOperationalChecks";
import type {
  ExternalInboxOverview,
  ExternalInboxRetention,
} from "@/lib/adminExternalInboxCopy";
import type {
  CompanyEmailReplyActionInput,
  CompanyEmailReplyDetail,
  CompanyEmailReplyWorkflow,
} from "@/lib/adminCompanyEmailReply";
import { LINE_PREVIEW_GUEST, createLineReplyPreview, createWhatsAppReplyPreview } from "@/lib/adminWhatsAppReplyPreview";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function createPreviewData(now: number, search: string): OpsCenterData {
  const params = new URLSearchParams(search);
  const shifted = new Date(now + 9 * HOUR_MS);
  const dayStart =
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
    ) -
    9 * HOUR_MS;
  const dateAt = (offset: number) =>
    new Date(dayStart + offset * DAY_MS + 9 * HOUR_MS)
      .toISOString()
      .slice(0, 10);
  const NOW = now;
  const gate = {
    ready: false,
    reason: "DISABLED",
    delivery: "not-verified" as const,
  };

  const previewData: OpsCenterData = {
    generatedAt: new Date(NOW).toISOString(),
    channelResponseReadiness: {
      autoAck: gate,
      channels: (
        [
          "webform",
          "webchat",
          "email",
          "whatsapp",
          "instagram",
          "tiktok",
        ] as const
      ).map((channel) => ({
        channel,
        implementation: "synthetic-preview",
        supported: channel !== "instagram" && channel !== "tiktok",
        intake: {
          status:
            channel === "webform" || channel === "webchat"
              ? "implemented"
              : channel === "email" || channel === "whatsapp"
                ? "not_ready"
                : "not_implemented",
          detail: "synthetic-preview",
        },
        autoAck: gate,
        ownerPush: gate,
      })),
    },
    summary: {
      actionRequired: 0,
      urgent: 0,
      todayReservations: 0,
      upcoming7d: 0,
      openInquiries: 0,
      openCs: 0,
      paymentReviews: 0,
      automationAttention: 0,
    },
    workItems: [
      {
        workItemId: "payment_reviews:ORDER-REVIEW",
        type: "payment_review",
        sourceSystem: "payment_reviews",
        sourceRecordId: "ORDER-REVIEW",
        title: "금액이 안 맞는 결제 · ORDER-REVIEW",
        status: "AMOUNT_MISMATCH",
        priority: "P0",
        nextAction: "결제 자료와 맞춰 보기",
        actionRequired: true,
        ageHours: 3,
        eventDate: "",
        createdAtMs: NOW - 3 * HOUR_MS,
        deepLink: "/admin/payment-reviews",
      },
      {
        workItemId: "bookings:CT-TODAY",
        type: "reservation",
        sourceSystem: "bookings",
        sourceRecordId: "CT-TODAY",
        title: "배차 상태 확인 · CT-TODAY",
        status: "CONFIRMED",
        priority: "P0",
        nextAction: "배차 상태 확인",
        actionRequired: true,
        ageHours: 8,
        eventDate: dateAt(0),
        createdAtMs: NOW - 8 * HOUR_MS,
        deepLink: "/admin/calendar",
      },
      {
        workItemId: "charter_inquiries:INQ-OLD",
        type: "inquiry",
        sourceSystem: "charter_inquiries",
        sourceRecordId: "INQ-OLD",
        title: "맞춤 투어 문의 · INQ-OLD",
        status: "pending",
        priority: "P1",
        nextAction: "최종 답변 검토",
        actionRequired: true,
        ageHours: 29,
        eventDate: dateAt(4),
        createdAtMs: NOW - 29 * HOUR_MS,
        deepLink: "/admin/claims",
      },
      {
        workItemId: "automation:email_retry",
        type: "automation",
        sourceSystem: "email_retry",
        sourceRecordId: "email_retry",
        title: "고객 이메일 · 2건",
        status: "attention",
        priority: "P1",
        nextAction: "수동 처리 필요",
        actionRequired: true,
        ageHours: 0,
        eventDate: "",
        createdAtMs: 0,
        deepLink: "/admin/reconciliation",
      },
    ],
    reservations: [
      {
        workItemId: "bookings:CT-TODAY",
        sourceSystem: "bookings",
        sourceLabel: "코코트립",
        sourceRecordId: "CT-TODAY",
        bookingRef: "PREVIEW-CT-TODAY",
        customerIdentityVerified: true,
        tripAt: dateAt(0),
        tripAtMs: dayStart,
        reservationStatus: "CONFIRMED",
        paymentStatus: "confirmed",
        dispatchStatus: "unknown",
        replyStatus: "not_applicable",
        priority: "P0",
        nextAction: "배차 상태 확인",
        actionRequired: true,
        updatedAtMs: NOW - HOUR_MS,
        createdAtMs: NOW - 8 * HOUR_MS,
        deepLink: "/admin/calendar",
        label: "서울 프라이빗 투어",
        isTest: true,
      },
      {
        workItemId: "pending_bookings:CT-PENDING",
        sourceSystem: "pending_bookings",
        sourceLabel: "입금 대기",
        sourceRecordId: "CT-PENDING",
        bookingRef: "PREVIEW-CT-PENDING",
        customerIdentityVerified: false,
        tripAt: dateAt(2),
        tripAtMs: dayStart + 2 * DAY_MS,
        reservationStatus: "AWAITING_VERIFICATION",
        paymentStatus: "awaiting_verification",
        dispatchStatus: "unknown",
        replyStatus: "not_applicable",
        priority: "P2",
        nextAction: "입금 확인",
        actionRequired: true,
        updatedAtMs: NOW - 2 * HOUR_MS,
        createdAtMs: NOW - 2 * HOUR_MS,
        deepLink: "/admin/payments",
        label: "인천공항 이동",
        isTest: true,
      },
      {
        workItemId: "mood_bookings:MOOD-01",
        sourceSystem: "mood_bookings",
        sourceLabel: "MOOD",
        sourceRecordId: "MOOD-01",
        bookingRef: "MOOD-01",
        customerIdentityVerified: false,
        tripAt: dateAt(3),
        tripAtMs: dayStart + 3 * DAY_MS,
        reservationStatus: "confirmed",
        paymentStatus: "confirmed",
        dispatchStatus: "unknown",
        replyStatus: "not_applicable",
        priority: "P3",
        nextAction: "상세 보기",
        actionRequired: false,
        updatedAtMs: NOW - 4 * HOUR_MS,
        createdAtMs: NOW - 4 * HOUR_MS,
        deepLink: "/admin/all-bookings",
        label: "vehicle",
        isTest: true,
      },
    ],
    inboxItems: [],
    automation: [
      {
        key: "inquiry_auto_ack",
        label: "문의 자동 접수확인",
        status: "off",
        pending: 0,
        manual: 0,
        count: 0,
        detail: "가상 설정 꺼짐 · 최종 답변은 사람 승인",
        deepLink: "/admin/claims",
      },
      {
        key: "processor_retry",
        label: "예약 후속처리",
        status: "ok",
        pending: 0,
        manual: 0,
        count: 0,
        detail: "대기 없음",
        deepLink: "/admin/reconciliation",
      },
      {
        key: "email_retry",
        label: "고객 이메일",
        status: "attention",
        pending: 1,
        manual: 1,
        count: 2,
        detail: "수동 확인 1건",
        deepLink: "/admin/reconciliation",
      },
      {
        key: "planner_retry",
        label: "AI 플래너 생성",
        status: "retrying",
        pending: 1,
        manual: 0,
        count: 1,
        detail: "자동 재시도 1건",
        deepLink: "/admin/reconciliation",
      },
      {
        key: "github_checks",
        label: "GitHub 정기검사",
        status: "unlinked",
        pending: 0,
        manual: 0,
        count: 0,
        detail: "실행 이력 미연동 · GitHub에서 확인",
        deepLink: "https://github.com/2001leety-code/cocotrip-source-/actions",
      },
    ],
    sources: [
      {
        key: "bookings",
        label: "온라인·정식 예약",
        ok: true,
        count: 1,
        possiblyTruncated: false,
      },
      {
        key: "pending_bookings",
        label: "입금 대기 예약",
        ok: true,
        count: 1,
        possiblyTruncated: false,
      },
      {
        key: "mood_bookings",
        label: "MOOD 예약",
        ok: true,
        count: 1,
        possiblyTruncated: false,
      },
      {
        key: "charter_inquiries",
        label: "차터·맞춤 문의",
        ok: true,
        count: 1,
        possiblyTruncated: false,
      },
      {
        key: "pending_email_retries",
        label: "고객 이메일 재시도",
        ok: true,
        count: 2,
        possiblyTruncated: false,
      },
    ],
    partialErrors: [],
    deduplication: {
      rule: "confirmed-pending-exact-identifier-only",
      removedMirrorCount: 0,
    },
    window: { perSourceLimit: 180, note: "최근 자료 기준" },
  };

  // Synthetic stored-cost scenarios only. This DEV module makes no provider calls.
  const usageState = params.get("usage-state");
  if (
    ["ok", "partial", "empty", "unknown", "zero", "no-today"].includes(
      usageState || "",
    )
  ) {
    const noRecords = usageState === "empty" || usageState === "unknown";
    const recordCount = usageState === "unknown" ? null : noRecords ? 0 : 3;
    previewData.recordedAiUsage = {
      source: "api_usage",
      service: "gemini",
      currency: "USD",
      basis: "stored-estimate",
      coverage: "best-effort-records-only",
      actualBillConnected: false,
      status:
        usageState === "partial"
          ? "partial"
          : usageState === "empty"
            ? "empty"
            : usageState === "unknown"
              ? "unknown"
              : "ok",
      generatedAt: new Date(NOW).toISOString(),
      monthStart: new Date(
        Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) -
          9 * HOUR_MS,
      ).toISOString(),
      todayStart: new Date(dayStart).toISOString(),
      queryLimit: 500,
      recordedCostUsd: noRecords ? null : usageState === "zero" ? 0 : 1.234567,
      todayRecordedCostUsd:
        noRecords || usageState === "no-today"
          ? null
          : usageState === "zero"
            ? 0
            : 0.123456,
      recordCount,
      todayRecordCount:
        usageState === "unknown"
          ? null
          : noRecords || usageState === "no-today"
            ? 0
            : 2,
      excludedCount: usageState === "unknown" ? null : 0,
      limitReached: usageState === "partial",
      latestRecordAt: noRecords
        ? null
        : new Date(
            usageState === "no-today" ? dayStart - 1000 : NOW - 1000,
          ).toISOString(),
    };
  }

  const dispatchState = params.get("owner-dispatch");
  if (
    dispatchState === "off" ||
    dispatchState === "configured" ||
    dispatchState === "configuration_required" ||
    dispatchState === "unknown"
  ) {
    previewData.ownerDispatchReadiness = {
      state: dispatchState,
      deliveryVerified: false,
    };
  }

  const pending = previewData.reservations[1];
  previewData.workItems.push(
    {
      workItemId: pending.workItemId,
      type: "reservation",
      sourceSystem: pending.sourceSystem,
      sourceRecordId: pending.sourceRecordId,
      title: `${pending.nextAction} · ${pending.bookingRef}`,
      status: pending.reservationStatus,
      priority: pending.priority,
      nextAction: pending.nextAction,
      actionRequired: true,
      ageHours: 2,
      eventDate: pending.tripAt,
      createdAtMs: pending.createdAtMs,
      deepLink: pending.deepLink,
    },
    {
      workItemId: "automation:planner_retry",
      type: "automation",
      sourceSystem: "planner_retry",
      sourceRecordId: "planner_retry",
      title: "AI 플래너 생성 · 1건",
      status: "retrying",
      priority: "P2",
      nextAction: "자동 재시도 확인",
      actionRequired: true,
      ageHours: 0,
      eventDate: "",
      createdAtMs: 0,
      deepLink: "/admin/reconciliation",
    },
  );
  previewData.inboxItems = previewData.workItems.filter(
    (item) => item.type === "inquiry",
  );

  if (params.get("work-list") === "long") {
    for (let index = previewData.workItems.length; index < 23; index += 1) {
      previewData.workItems.push({
        workItemId: `decision_queue:PREVIEW-${index + 1}`,
        type: "decision",
        sourceSystem: "decision_queue",
        sourceRecordId: `PREVIEW-${index + 1}`,
        title: `미리보기 확인 업무 ${index + 1}`,
        status: "pending",
        priority: "P2",
        nextAction: "내용 확인",
        actionRequired: true,
        ageHours: 0,
        eventDate: "",
        createdAtMs: NOW,
        deepLink: "/admin/decisions",
      });
    }
  }

  if (params.get("reservations") === "long") {
    const template = previewData.reservations[2];
    for (let index = previewData.reservations.length; index < 65; index += 1) {
      const offset = index % 8;
      previewData.reservations.push({
        ...template,
        workItemId: `mood_bookings:PREVIEW-${index + 1}`,
        sourceRecordId: `PREVIEW-${index + 1}`,
        bookingRef: `PREVIEW-${index + 1}`,
        label: `미리보기 예약 ${index + 1}`,
        tripAt: dateAt(offset),
        tripAtMs: dayStart + offset * DAY_MS,
      });
    }
  }

  if (params.get("email-state") === "empty") {
    previewData.workItems = previewData.workItems.filter(
      (item) => item.sourceSystem !== "email_retry",
    );
    previewData.automation = previewData.automation.map((item) =>
      item.key === "email_retry"
        ? {
            ...item,
            status: "ok",
            pending: 0,
            manual: 0,
            count: 0,
            detail: "대기 없음",
          }
        : item,
    );
  }

  if (params.get("source-state") === "partial") {
    previewData.partialErrors = ["pending_email_retries"];
    previewData.workItems = previewData.workItems.filter(
      (item) => item.sourceSystem !== "email_retry",
    );
    previewData.automation = previewData.automation.map((item) =>
      item.key === "email_retry"
        ? {
            ...item,
            status: "unknown",
            pending: 0,
            manual: 0,
            count: 0,
            detail: "원본 조회 실패",
          }
        : item,
    );
  }

  if (
    params.get("scenario") === "empty" ||
    params.get("scenario") === "partial-empty"
  ) {
    previewData.workItems = [];
    previewData.reservations = [];
    previewData.inboxItems = [];
    previewData.automation = [];
    previewData.partialErrors =
      params.get("scenario") === "partial-empty"
        ? ["bookings", "charter_inquiries", "cs_tickets"]
        : [];
  }

  previewData.sources = previewData.sources.map((source) => {
    const count =
      source.key === "charter_inquiries"
        ? previewData.inboxItems.length
        : source.key === "pending_email_retries"
          ? previewData.automation.find((item) => item.key === "email_retry")
              ?.count || 0
          : previewData.reservations.filter(
              (item) => item.sourceSystem === source.key,
            ).length;
    return {
      ...source,
      ok: !previewData.partialErrors.includes(source.key),
      count,
    };
  });
  // Deliberately omit partialErrors here to exercise the independent source flag.
  if (params.get("query-range") === "limited") {
    previewData.sources[0] = {
      ...previewData.sources[0],
      possiblyTruncated: true,
    };
  }
  if (params.get("source-state") === "flag-only") {
    previewData.partialErrors = [];
    previewData.sources = previewData.sources.map((source) =>
      source.key === "pending_email_retries"
        ? { ...source, ok: false }
        : source,
    );
  }
  previewData.summary = {
    actionRequired: previewData.workItems.filter((item) => item.actionRequired)
      .length,
    urgent: previewData.workItems.filter(
      (item) => item.priority === "P0" || item.priority === "P1",
    ).length,
    todayReservations: previewData.reservations.filter(
      (item) => item.tripAtMs >= dayStart && item.tripAtMs < dayStart + DAY_MS,
    ).length,
    upcoming7d: previewData.reservations.filter(
      (item) =>
        item.tripAtMs >= dayStart && item.tripAtMs < dayStart + 8 * DAY_MS,
    ).length,
    openInquiries: previewData.inboxItems.filter(
      (item) => item.type === "inquiry" && item.actionRequired,
    ).length,
    openCs: previewData.inboxItems.filter(
      (item) => item.type === "cs" && item.actionRequired,
    ).length,
    paymentReviews: previewData.workItems.filter(
      (item) => item.type === "payment_review",
    ).length,
    automationAttention:
      previewData.automation.filter(
        (item) => item.status === "attention" || item.status === "retrying",
      ).length + previewData.partialErrors.length,
  };
  return previewData;
}

/** Made-up LINE messages: Japanese, Taiwanese, and one that the guest took back. */
function lineMessages(now: number) {
  const row = (index: number, text: string, textKo: string, kind = "text") => ({
    id: index.toString(16).padStart(64, "0"), channel: "line" as const, sourceAtMs: now - index * 60_000, receivedAtMs: now,
    sender: LINE_PREVIEW_GUEST, subject: "", kind, truncated: false, text, textKo,
  });
  return [
    row(8, "明日の空港送迎は何時に来ますか？4人でスーツケースが5つあります。", "내일 공항 데려다주기는 몇 시에 오시나요? 4명이고 여행 가방이 5개 있어요."),
    row(9, "請問南怡島一日包車多少錢？", "남이섬 하루 차 대절은 얼마인가요?"),
    row(10, "", "", "unsent"),
  ];
}

export default function AdminAiOpsCenterDevHarness() {
  const [now] = useState(() => Date.now());
  const { search } = useLocation();
  const previewData = useMemo(
    () => createPreviewData(now, search),
    [now, search],
  );
  // Static presentation scenario only; this does not simulate or send a network request.
  const previewFailure =
    new URLSearchParams(search).get("scenario") === "refresh-failed"
      ? "가상 갱신 실패"
      : undefined;
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const previewWhatsAppReplyTransport = useMemo(
    () => createWhatsAppReplyPreview(now, params.get("whatsapp-reply")),
    [now, params],
  );
  const lineMode = params.get("line");
  const previewLineReplyTransport = useMemo(
    () => createLineReplyPreview(now, lineMode),
    [now, lineMode],
  );
  const [retentionState, setRetentionState] = useState<ExternalInboxRetention>({
    caseId: "c".repeat(64),
    status: "open",
    revision: 1,
    closedAtMs: 0,
    deleteAfterMs: 0,
    reviewRequired: false,
  });
  const replyMessageId = "1".padStart(64, "0");
  const replySourceAtMs = now - 60_000;
  const [replyWorkflow, setReplyWorkflow] = useState<CompanyEmailReplyWorkflow | null>(
    () =>
      params.get("email-reply") === "retry"
        ? {
            request: {
              messageId: replyMessageId,
              channel: "email",
              expectedSourceAtMs: replySourceAtMs,
              text: "Synthetic original reply. No translation.",
              key: "11111111-1111-4111-8111-111111111111",
            },
            status: "failed_pre_send",
            revision: 1,
            draftHash: "d".repeat(64),
            approvalExpiresAtMs: 0,
            draftExpiresAtMs: now + 7 * DAY_MS,
            failedAttemptId: "22222222-2222-4222-8222-222222222222",
            providerAccepted: false,
            deliveryVerified: false,
          }
        : null,
  );
  const replyWorkflowRef = useRef(replyWorkflow);
  const updateReplyWorkflow = useCallback(
    (next: CompanyEmailReplyWorkflow | null) => {
      replyWorkflowRef.current = next;
      setReplyWorkflow(next);
    },
    [],
  );
  const externalInbox: ExternalInboxOverview | undefined =
    params.get("inbox") === "synthetic"
      ? {
          generatedAtMs: now,
          listStatus: "ok",
          possiblyTruncated: false,
          retentionMaintenance: {
            status: "ok",
            checkedAtMs: now - 60_000,
            copiesPurged: 3,
            draftsPurged: 1,
          },
          channels: [
            {
              channel: "email",
              accountId: "cocotripkr@gmail.com",
              status: "synced",
              lastSuccessAtMs: now,
              lastReceivedAtMs: null,
            },
            {
              channel: "email",
              accountId: "2001leety@gmail.com",
              status: "synced",
              lastSuccessAtMs: now,
              lastReceivedAtMs: null,
            },
            {
              channel: "whatsapp",
              status: "received",
              lastSuccessAtMs: null,
              lastReceivedAtMs: now,
            },
            ...(lineMode ? [{ channel: "line" as const, status: "received" as const, lastSuccessAtMs: now, lastReceivedAtMs: now }] : []),
          ],
          messages: [...(lineMode ? lineMessages(now) : []), ...Array.from({ length: 7 }, (_, index) => {
            const isSecondaryEmail = index === 1;
            const isWhatsApp = index > 1 && index % 2 === 1;
            return {
              id: (index + 1).toString(16).padStart(64, "0"),
              channel: isWhatsApp ? "whatsapp" : "email",
              sourceAtMs: now - (index + 1) * 60_000,
              receivedAtMs: now,
              sender: `synthetic-${index + 1}@example.invalid`,
              subject: isSecondaryEmail
                ? "SYNTHETIC secondary work inquiry"
                : `SYNTHETIC inquiry ${index + 1}`,
              kind: "text",
              truncated: false,
              ...(isSecondaryEmail
                ? {
                    accountId: "2001leety@gmail.com" as const,
                    replySupported: false,
                  }
                : isWhatsApp
                  ? {}
                  : {
                      accountId: "cocotripkr@gmail.com" as const,
                      replySupported: true,
                    }),
              ...(index === 0 ? { retention: retentionState } : {}),
            } as ExternalInboxOverview["messages"][number];
          })],
        }
      : undefined;
  const previewExternalInboxRetentionAction = useCallback(
    async (input: {
      messageId: string;
      expectedRevision: number;
      action: "close" | "reopen" | "protect";
      confirmation?: "ordinary_no_evidence";
    }) => {
      if (
        input.messageId !== "1".padStart(64, "0") ||
        input.expectedRevision !== retentionState.revision ||
        params.get("retention-conflict") === "1"
      )
        throw new Error("CASE_TRANSITION_CONFLICT");
      const current = retentionState;
      const next: ExternalInboxRetention =
        input.action === "close"
          ? {
              ...current,
              status: "closed",
              revision: current.revision + 1,
              closedAtMs: now,
              deleteAfterMs: now + 30 * DAY_MS,
              reviewRequired: false,
            }
          : input.action === "reopen"
            ? {
                ...current,
                status: "open",
                revision: current.revision + 1,
                closedAtMs: 0,
                deleteAfterMs: 0,
                reviewRequired: false,
              }
            : {
                ...current,
                status: "protected",
                revision: current.revision + 1,
                closedAtMs: 0,
                deleteAfterMs: 0,
                reviewRequired: true,
              };
      setRetentionState(next);
      if (params.get("retention-late") === "1")
        await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
      return next;
    },
    [now, params, retentionState],
  );
  const previewCompanyEmailReplyLoad = useCallback(
    async (messageId: string) => {
      const disabled = params.get("email-reply") === "disabled";
      const workflow = replyWorkflowRef.current;
      if (messageId !== replyMessageId) throw new Error("REPLY_UNAVAILABLE");
      if (disabled)
        return {
          messageId,
          sourceAtMs: 0,
          recipient: "",
          canCompose: false,
          canSend: false,
          reason: "REPLY_DISABLED",
          workflow: null,
        } satisfies CompanyEmailReplyDetail;
      // ?email-reply=list = list/automatic mail: a hand-written draft only, no AI draft button, no send.
      const listMail = params.get("email-reply") === "list";
      const detail: CompanyEmailReplyDetail = {
        messageId,
        sourceAtMs: replySourceAtMs,
        recipient: "synthetic-recipient@example.invalid",
        canCompose: !workflow?.providerAccepted,
        canSend:
          !listMail &&
          (workflow?.status === "draft" ||
            (workflow?.status === "failed_pre_send" &&
              Boolean(workflow.failedAttemptId))) &&
          !workflow.providerAccepted,
        reason: listMail ? "REPLY_CONTEXT_MISSING" : null,
        workflow,
      };
      return detail;
    },
    [params, replyMessageId, replySourceAtMs],
  );
  const previewCompanyEmailReplyAction = useCallback(
    async (input: CompanyEmailReplyActionInput) => {
      const current = replyWorkflowRef.current;
      if (
        input.request.messageId !== replyMessageId ||
        input.request.expectedSourceAtMs !== replySourceAtMs ||
        params.get("email-reply") === "disabled"
      )
        return { ok: false, code: "REPLY_DISABLED" };
      if (
        current &&
        (input.expectedRevision !== current.revision ||
          input.expectedDraftHash !== current.draftHash)
      )
        return { ok: false, code: "DRAFT_CONFLICT" };
      // Synthetic server rejection of a draft save (no request is made).
      if (input.action === "draft" && params.get("email-reply") === "reject")
        return { ok: false, code: "REPLY_UNAVAILABLE" };
      if (input.action === "draft") {
        const next: CompanyEmailReplyWorkflow = {
          request: input.request,
          status: "draft",
          revision: (current?.revision || 0) + 1,
          draftHash: "d".repeat(64),
          approvalExpiresAtMs: 0,
          draftExpiresAtMs: now + 7 * DAY_MS,
          failedAttemptId: "",
          providerAccepted: false,
          deliveryVerified: false,
        };
        replyWorkflowRef.current = next;
        updateReplyWorkflow(next);
        return { ok: true, code: "DRAFT_PREPARED" };
      }
      if (
        !current ||
        input.confirmed !== true ||
        input.expectedApprovalExpiresAtMs !== current.approvalExpiresAtMs
      )
        return { ok: false, code: "APPROVAL_REQUIRED" };
      const next: CompanyEmailReplyWorkflow = {
        ...current,
        status: "provider_accepted",
        revision: current.revision + 1,
        failedAttemptId: "",
        providerAccepted: true,
        deliveryVerified: false,
      };
      replyWorkflowRef.current = next;
      updateReplyWorkflow(next);
      return { ok: true, code: "PROVIDER_ACCEPTED" };
    },
    [now, params, replyMessageId, replySourceAtMs, updateReplyWorkflow],
  );
  const sessions: WebchatOverview["sessions"] = ["en", "ko"].map(
    (lang, index) => ({
      sessionId: `sess_synthetic_owner_preview_${index}_chat`,
      lastMessageAtMs: now - (index + 1) * 60_000,
      lastMessageFrom: "customer",
      ownerType: "guest",
      language: lang === "ko" ? "ko" : "en",
    }),
  );
  const details: Record<string, WebchatDetail> = Object.fromEntries(
    sessions.map((session) => [
      session.sessionId,
      {
        generatedAtMs: now,
        session,
        messagesPossiblyTruncated: false,
        messages: [
          {
            id: "synthetic_message_1",
            from: "customer",
            text:
              session.language === "en"
                ? "Can I ask a question about my travel plan? (Synthetic test)"
                : "여행 일정에 관해 문의하고 싶어요. (합성 시험 자료)",
            language: session.language,
            truncated: false,
            ts: session.lastMessageAtMs,
          },
        ],
      },
    ]),
  );
  const checks: OperationalChecksData = {
    generatedAtMs: now,
    source: "github-actions",
    historyScope: "latest-100-scheduled-main-runs",
    readOnly: true,
    checks: operationalWorkflowNames.map((workflow, index) => {
      const run = {
        id: index + 1,
        status: index === 2 ? "in_progress" : "completed",
        conclusion: index === 2 ? null : index === 1 ? "failure" : "success",
        createdAtMs: now - HOUR_MS,
        updatedAtMs: now - 60_000,
        url: `https://github.com/2001leety-code/cocotrip-source-/actions/runs/${index + 1}`,
      };
      return {
        key: workflow.slice(0, -4),
        workflow,
        latestRun: run,
        lastSuccessfulRun: run.conclusion === "success" ? run : null,
        freshness: index === 3 ? "stale" : "fresh",
        checkedAtMs: now - (index === 3 ? HOUR_MS : 0),
        runHealth: index === 1 ? "failed" : index === 2 ? "running" : "ok",
        maxAgeMs: (index === 0 ? 4 : 9) * DAY_MS,
        reason: index === 3 ? "GITHUB_TIMEOUT" : null,
      };
    }),
  };
  return (
    <AdminAiOpsCenter
      previewData={previewData}
      previewFailure={previewFailure}
      previewWebchat={{
        generatedAtMs: now,
        sessions,
        possiblyTruncated: false,
      }}
      previewWebchatDetails={details}
      previewOperationalChecks={checks}
      previewExternalInbox={externalInbox}
      previewExternalInboxRetentionAction={previewExternalInboxRetentionAction}
      previewCompanyEmailReplyTransport={{
        load: previewCompanyEmailReplyLoad,
        action: previewCompanyEmailReplyAction,
        // Synthetic email "AI draft": no Gmail or LLM call. Shows the warning box and the read-only Korean gloss.
        suggest: async (messageId) => {
          if (messageId !== replyMessageId || params.get("email-reply") === "disabled") throw new Error("DRAFT_UNAVAILABLE");
          return {
            text: "Hello! Thank you for your email. Our team will check the date and confirm the exact quote for your group shortly.\n\nCocoTrip",
            warnings: ["ATTACHMENT_NOT_READ"],
            koreanGloss: "안녕하세요! 메일 감사합니다. 날짜를 확인하고 일행 견적을 곧 정확히 알려 드리겠습니다.",
          };
        },
      }}
      previewWhatsAppReplyTransport={previewWhatsAppReplyTransport}
      previewLineReplyTransport={previewLineReplyTransport}
    />
  );
}
