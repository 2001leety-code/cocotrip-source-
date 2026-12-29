import type { Language } from "@/i18n";

export type CompanyEmailReplyStatus =
  | "draft"
  | "draft_only"
  | "approved"
  | "sending"
  | "provider_accepted"
  | "outcome_unknown"
  | "failed_pre_send"
  | "cancelled";

export type ManualReplyChannel = "email" | "whatsapp" | "line";
export const MANUAL_REPLY_ENDPOINTS: Record<ManualReplyChannel, string> = {
  email: "/api/admin-company-email-reply",
  whatsapp: "/api/admin-whatsapp-reply",
  line: "/api/admin-line-reply",
};

export interface CompanyEmailReplyRequest<C extends ManualReplyChannel = "email"> {
  messageId: string;
  channel: C;
  expectedSourceAtMs: number;
  text: string;
  key: string;
}

export interface CompanyEmailReplyWorkflow<C extends ManualReplyChannel = "email"> {
  request: CompanyEmailReplyRequest<C>;
  status: CompanyEmailReplyStatus;
  revision: number;
  draftHash: string;
  approvalExpiresAtMs: number;
  draftExpiresAtMs: number;
  failedAttemptId: string;
  providerAccepted: boolean;
  deliveryVerified: false;
}

export interface CompanyEmailReplyDetail<C extends ManualReplyChannel = "email"> {
  messageId: string;
  sourceAtMs: number;
  recipient: string;
  canCompose: boolean;
  canSend: boolean;
  reason: string | null;
  workflow: CompanyEmailReplyWorkflow<C> | null;
}

export interface CompanyEmailReplyActionInput<C extends ManualReplyChannel = "email"> {
  action: "draft" | "send";
  request: CompanyEmailReplyRequest<C>;
  expectedRevision?: number;
  expectedDraftHash?: string;
  expectedApprovalExpiresAtMs?: number;
  expectedFailedAttemptId?: string;
  confirmed?: true;
}

export interface CompanyEmailReplyActionResult {
  ok: boolean;
  code: string;
}

const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_TIME = 8_640_000_000_000_000;
const STATUSES: CompanyEmailReplyStatus[] = [
  "draft",
  "draft_only",
  "approved",
  "sending",
  "provider_accepted",
  "outcome_unknown",
  "failed_pre_send",
  "cancelled",
];

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function time(value: unknown, allowZero = false): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= (allowZero ? 0 : 1) &&
    value <= MAX_TIME
  );
}

function text(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= limit &&
    !Array.from(value).some(
      (character) =>
        (character.charCodeAt(0) < 32 &&
          character !== "\n" &&
          character !== "\t") ||
        character.charCodeAt(0) === 127,
    )
  );
}

export function isCompanyEmailReplyRequest<C extends ManualReplyChannel = "email">(
  value: unknown,
  channel: C = "email" as C,
): value is CompanyEmailReplyRequest<C> {
  if (!object(value)) return false;
  return (
    typeof value.messageId === "string" &&
    HASH.test(value.messageId) &&
    value.channel === channel &&
    time(value.expectedSourceAtMs) &&
    text(value.text, 4000) &&
    value.text.trim().length > 0 &&
    typeof value.key === "string" &&
    UUID.test(value.key)
  );
}

export function isCompanyEmailReplyWorkflow<C extends ManualReplyChannel = "email">(
  value: unknown,
  channel: C = "email" as C,
): value is CompanyEmailReplyWorkflow<C> {
  if (!object(value)) return false;
  return (
    isCompanyEmailReplyRequest(value.request, channel) &&
    typeof value.status === "string" &&
    STATUSES.includes(value.status as CompanyEmailReplyStatus) &&
    typeof value.revision === "number" &&
    Number.isSafeInteger(value.revision) &&
    value.revision > 0 &&
    typeof value.draftHash === "string" &&
    HASH.test(value.draftHash) &&
    time(value.approvalExpiresAtMs, true) &&
    time(value.draftExpiresAtMs) &&
    typeof value.failedAttemptId === "string" &&
    (value.status === "failed_pre_send"
      ? value.failedAttemptId === "" || UUID.test(value.failedAttemptId)
      : value.failedAttemptId === "") &&
    typeof value.providerAccepted === "boolean" &&
    value.deliveryVerified === false
  );
}

export function isCompanyEmailReplyDetail<C extends ManualReplyChannel = "email">(
  value: unknown,
  channel: C = "email" as C,
): value is CompanyEmailReplyDetail<C> {
  if (!object(value)) return false;
  const workflow = value.workflow;
  const disabledWithoutSource =
    value.sourceAtMs === 0 &&
    value.recipient === "" &&
    value.canCompose === false &&
    value.canSend === false &&
    workflow === null &&
    [
      "REPLY_DISABLED",
      "INBOX_CONNECTION_REQUIRED",
      "COMPANY_ACCOUNT_REQUIRED",
      "DRAFT_EXPIRED",
      ...(channel === "whatsapp"
        ? ["DISPATCH_DISABLED", "SENDER_CONFIGURATION_REQUIRED", "SOURCE_CONTEXT_INVALID", "WHATSAPP_CONSENT_REQUIRED", "WHATSAPP_WINDOW_EXPIRED", "WHATSAPP_WINDOW_UNVERIFIED", "REAPPROVAL_REQUIRED", "SOURCE_CHANGED"]
        : channel === "line" ? ["SENDER_CONFIGURATION_REQUIRED"] : []),
    ].includes(value.reason as string);
  const verifiedSource =
    time(value.sourceAtMs) &&
    text(value.recipient, 254) &&
    value.recipient.length > 0;
  return (
    typeof value.messageId === "string" &&
    HASH.test(value.messageId) &&
    (disabledWithoutSource || verifiedSource) &&
    typeof value.canCompose === "boolean" &&
    typeof value.canSend === "boolean" &&
    (value.reason === null || text(value.reason, 128)) &&
    (workflow === null || isCompanyEmailReplyWorkflow(workflow, channel)) &&
    (!workflow ||
      (workflow.request.messageId === value.messageId &&
        workflow.request.expectedSourceAtMs === value.sourceAtMs)) &&
    (!(value.canSend && workflow?.status === "failed_pre_send") ||
      (workflow?.status === "failed_pre_send" &&
        UUID.test(workflow.failedAttemptId)))
  );
}

export function isCompanyEmailReplyActionResult(
  value: unknown,
): value is CompanyEmailReplyActionResult {
  return (
    object(value) &&
    typeof value.ok === "boolean" &&
    typeof value.code === "string" &&
    value.code.length > 0 &&
    value.code.length <= 80 &&
    /^[A-Z0-9_]+$/.test(value.code)
  );
}

export const adminCompanyEmailReplyCopy = {
  ko: {
    title: "회사 메일 수동 답장",
    loading: "답장 상태를 확인 중",
    refresh: "답장 상태 새로고침",
    unavailable: "이 메일은 여기서 답장할 수 없습니다. 수신 연결과 현재 상태를 다시 확인해 주세요.",
    recipient: "받는 사람",
    draft: "답장 초안",
    placeholder: "답장을 입력하세요. 작성한 내용 그대로 발송됩니다.",
    draftHint: "초안 저장은 메일 발송이 아닙니다. 초안은 생성 시각부터 최대 7일 안에만 사용할 수 있습니다.",
    saveDraft: "초안 저장",
    savedDraft: "저장된 초안",
    noDraft: "저장된 초안 없음",
    approve: "이 원문을 회사 Gmail로 발송하는 것을 확인합니다.",
    send: "확인 후 Gmail 발송",
    retryApprove: "Gmail에 전달되지 않은 이 답장을 한 번만 다시 보내겠습니다.",
    retrySend: "확인 후 Gmail 재발송",
    retryHint: "이미 Gmail에 요청을 보냈거나 결과를 모르면 다시 보내지 않습니다.",
    sending: "발송 결과 확인 중",
    gmailAccepted: "Gmail 접수 확인",
    gmailAcceptedHint: "Gmail이 발송 요청을 접수한 상태입니다. 수신자 도착이나 읽음은 확인되지 않았습니다.",
    draftExpires: "초안 사용 기한",
    approvalExpires: "발송 확인 기한",
    uncertain: "요청 결과를 확인하지 못했습니다. 같은 발송을 다시 누르지 말고 답장 상태를 새로고침하세요.",
    conflict: "다른 변경이 있거나 기한이 지났습니다. 답장 상태를 새로고침하세요.",
    failed: "답장 상태를 처리하지 못했습니다. 내용을 다시 확인하세요.",
    noTime: "확인 안 됨",
    locale: "ko-KR",
  },
  en: {
    title: "Manual company email reply",
    loading: "Checking reply status",
    refresh: "Refresh reply status",
    unavailable: "This email cannot be replied to here. Check the incoming connection and current status again.",
    recipient: "Recipient",
    draft: "Reply draft",
    placeholder: "Enter a reply. The text you write is sent unchanged.",
    draftHint: "Saving a draft does not send email. A draft can be used only for up to 7 days from creation.",
    saveDraft: "Save draft",
    savedDraft: "Saved draft",
    noDraft: "No saved draft",
    approve: "I confirm that this original text will be sent through company Gmail.",
    send: "Confirm and send through Gmail",
    retryApprove: "I will resend this reply only once because it was not handed to Gmail.",
    retrySend: "Confirm and resend through Gmail",
    retryHint: "We do not resend after Gmail was asked or when the result is unknown.",
    sending: "Checking send result",
    gmailAccepted: "Gmail accepted",
    gmailAcceptedHint: "Gmail accepted the sending request. Recipient delivery or reading is not verified.",
    draftExpires: "Draft use deadline",
    approvalExpires: "Send confirmation deadline",
    uncertain: "The result could not be confirmed. Do not press send again; refresh the reply status.",
    conflict: "Another change occurred or the deadline passed. Refresh the reply status.",
    failed: "Unable to process the reply status. Check the content again.",
    noTime: "Unavailable",
    locale: "en-US",
  },
  ja: {
    title: "業務メールの手動返信",
    loading: "返信状態を確認中",
    refresh: "返信状態を更新",
    unavailable: "このメールにはここから返信できません。受信接続と現在の状態を再確認してください。",
    recipient: "宛先",
    draft: "返信下書き",
    placeholder: "返信を入力してください。入力した内容のまま送信されます。",
    draftHint: "下書き保存はメール送信ではありません。下書きは作成時刻から最大7日間だけ使用できます。",
    saveDraft: "下書きを保存",
    savedDraft: "保存済み下書き",
    noDraft: "保存済み下書きなし",
    approve: "この原文を業務用 Gmail から送信することを確認します。",
    send: "確認して Gmail から送信",
    retryApprove: "Gmail に渡されなかったこの返信を一度だけ再送します。",
    retrySend: "確認して Gmail から再送",
    retryHint: "すでに Gmail に依頼した場合や結果不明の場合は再送しません。",
    sending: "送信結果を確認中",
    gmailAccepted: "Gmail 受付確認",
    gmailAcceptedHint: "Gmail が送信依頼を受け付けた状態です。相手への到達や開封は確認されていません。",
    draftExpires: "下書きの利用期限",
    approvalExpires: "送信確認の期限",
    uncertain: "結果を確認できませんでした。同じ送信を再度押さず、返信状態を更新してください。",
    conflict: "別の変更があったか、期限が過ぎました。返信状態を更新してください。",
    failed: "返信状態を処理できませんでした。内容を再確認してください。",
    noTime: "確認できません",
    locale: "ja-JP",
  },
  zh: {
    title: "公司邮件手动回复",
    loading: "正在检查回复状态",
    refresh: "刷新回复状态",
    unavailable: "无法在这里回复此邮件，请重新检查接收连接和当前状态。",
    recipient: "收件人",
    draft: "回复草稿",
    placeholder: "请输入回复。将按您输入的内容原样发送。",
    draftHint: "保存草稿不会发送邮件。草稿自创建起最多只能使用7天。",
    saveDraft: "保存草稿",
    savedDraft: "已保存草稿",
    noDraft: "没有已保存草稿",
    approve: "我确认将通过公司 Gmail 发送此原文。",
    send: "确认并通过 Gmail 发送",
    retryApprove: "此回复尚未交给 Gmail，我将仅重新发送一次。",
    retrySend: "确认并通过 Gmail 重新发送",
    retryHint: "已请求 Gmail 或结果未知时，不会重新发送。",
    sending: "正在确认发送结果",
    gmailAccepted: "Gmail 已接收",
    gmailAcceptedHint: "Gmail 已接收发送请求，未验证收件人送达或已读。",
    draftExpires: "草稿使用期限",
    approvalExpires: "发送确认期限",
    uncertain: "无法确认请求结果。请勿再次点击发送；请刷新回复状态。",
    conflict: "发生了其他变更或期限已过。请刷新回复状态。",
    failed: "无法处理回复状态，请重新检查内容。",
    noTime: "无法确认",
    locale: "zh-CN",
  },
} satisfies Record<Language, object>;

// Keep the email copy/export contract intact while sharing the same reply UI.
export const adminWhatsAppReplyCopy = {
  ko: {
    ...adminCompanyEmailReplyCopy.ko,
    title: "WhatsApp 수동 답장",
    unavailable: "이 메시지는 여기서 답장할 수 없습니다. 수신 연결과 현재 상태를 다시 확인해 주세요.",
    draftHint: "저장만으로 발송되지 않습니다. 초안 사용 기한은 최대 7일이며, 발송 시 고객의 상담 동의가 유효해야 합니다.",
    approve: "이 원문을 표시된 수신자에게 WhatsApp으로 발송하는 것을 확인합니다.",
    send: "확인 후 WhatsApp 발송",
    retryApprove: "WhatsApp에 전달되지 않은 이 답장을 한 번만 다시 보내겠습니다.",
    retrySend: "확인 후 WhatsApp 재발송",
    retryHint: "이미 WhatsApp에 요청을 보냈거나 결과를 모르면 다시 보내지 않습니다.",
    gmailAccepted: "WhatsApp 접수 확인",
    gmailAcceptedHint: "WhatsApp이 발송 요청을 접수한 상태입니다. 수신자 도착이나 읽음은 확인되지 않았습니다.",
    dispatchOff: "WhatsApp 수동 발송이 꺼져 있습니다. 초안을 저장해도 메시지는 발송되지 않습니다.",
    sessionExpired: "답장 가능한 시간이 지났습니다. 고객이 상담 시작에 다시 동의하고 새 문의를 보내야 합니다.",
    sessionStopped: "고객의 수신 중단 또는 동의 상태로 인해 답장할 수 없습니다. 상태를 확인해 주세요.",
    connectionRequired: "WhatsApp 수신 연결과 발송 설정을 확인해야 답장할 수 있습니다.",
    sourceExpired: "원본 메시지를 더 이상 사용할 수 없어 답장할 수 없습니다.",
  },
  en: {
    ...adminCompanyEmailReplyCopy.en,
    title: "Manual WhatsApp reply",
    unavailable: "This message cannot be replied to here. Check the incoming connection and current status again.",
    draftHint: "Saving does not send. Drafts are usable for up to 7 days; customer support consent must still be active when sending.",
    approve: "I confirm that this original text will be sent to the shown recipient through WhatsApp.",
    send: "Confirm and send through WhatsApp",
    retryApprove: "I will resend this reply only once because it was not handed to WhatsApp.",
    retrySend: "Confirm and resend through WhatsApp",
    retryHint: "We do not resend after WhatsApp was asked or when the result is unknown.",
    gmailAccepted: "WhatsApp accepted",
    gmailAcceptedHint: "WhatsApp accepted the sending request. Recipient delivery or reading is not verified.",
    dispatchOff: "Manual WhatsApp sending is off. Saving a draft does not send a message.",
    sessionExpired: "The reply window has expired. The customer must explicitly start a new support session and send a new inquiry.",
    sessionStopped: "Replies are blocked by the customer's opt-out or consent status. Check the current status.",
    connectionRequired: "Check the WhatsApp incoming connection and sender configuration before replying.",
    sourceExpired: "The original message is no longer available for a reply.",
  },
  ja: {
    ...adminCompanyEmailReplyCopy.ja,
    title: "WhatsApp の手動返信",
    unavailable: "このメッセージにはここから返信できません。受信接続と現在の状態を再確認してください。",
    draftHint: "保存だけでは送信されません。下書きは最大7日間使用でき、送信時も顧客の相談への同意が有効である必要があります。",
    approve: "この原文を表示された宛先へ WhatsApp で送信することを確認します。",
    send: "確認して WhatsApp から送信",
    retryApprove: "WhatsApp に渡されなかったこの返信を一度だけ再送します。",
    retrySend: "確認して WhatsApp から再送",
    retryHint: "すでに WhatsApp に依頼した場合や結果不明の場合は再送しません。",
    gmailAccepted: "WhatsApp 受付確認",
    gmailAcceptedHint: "WhatsApp が送信依頼を受け付けた状態です。相手への到達や開封は確認されていません。",
    dispatchOff: "WhatsApp の手動送信は無効です。下書きを保存しても送信されません。",
    sessionExpired: "返信可能な時間が過ぎました。顧客が相談開始に再度同意し、新しい問い合わせを送る必要があります。",
    sessionStopped: "顧客の受信停止または同意状態により返信できません。現在の状態を確認してください。",
    connectionRequired: "返信する前に WhatsApp の受信接続と送信設定を確認してください。",
    sourceExpired: "元のメッセージが利用できないため返信できません。",
  },
  zh: {
    ...adminCompanyEmailReplyCopy.zh,
    title: "WhatsApp 手动回复",
    unavailable: "无法在这里回复此消息，请重新检查接收连接和当前状态。",
    draftHint: "仅保存不会发送。草稿最多可使用7天；发送时客户的咨询同意也必须有效。",
    approve: "我确认将通过 WhatsApp 向显示的收件人发送此原文。",
    send: "确认并通过 WhatsApp 发送",
    retryApprove: "此回复尚未交给 WhatsApp，我将仅重新发送一次。",
    retrySend: "确认并通过 WhatsApp 重新发送",
    retryHint: "已请求 WhatsApp 或结果未知时，不会重新发送。",
    gmailAccepted: "WhatsApp 已接收",
    gmailAcceptedHint: "WhatsApp 已接收发送请求，未验证收件人送达或已读。",
    dispatchOff: "WhatsApp 手动发送已关闭。保存草稿不会发送消息。",
    sessionExpired: "回复时限已过。客户需重新明确同意开始咨询，并发送新的咨询消息。",
    sessionStopped: "客户的退订或同意状态阻止了回复，请检查当前状态。",
    connectionRequired: "请先检查 WhatsApp 接收连接和发送设置后再回复。",
    sourceExpired: "原始消息已不可用，无法回复。",
  },
} satisfies Record<Language, Record<keyof (typeof adminCompanyEmailReplyCopy)[Language] | "dispatchOff" | "sessionExpired" | "sessionStopped" | "connectionRequired" | "sourceExpired", string>>;

export function whatsappReplyBlockedReason(language: Language, reason: string | null) {
  const copy = adminWhatsAppReplyCopy[language] || adminWhatsAppReplyCopy.ko;
  if (["REPLY_DISABLED", "DISPATCH_DISABLED"].includes(reason || "")) return copy.dispatchOff;
  if (reason === "WHATSAPP_WINDOW_EXPIRED") return copy.sessionExpired;
  if (reason === "WHATSAPP_CONSENT_REQUIRED") return copy.sessionStopped;
  if (["INBOX_CONNECTION_REQUIRED", "SENDER_CONFIGURATION_REQUIRED"].includes(reason || "")) return copy.connectionRequired;
  if (reason === "DRAFT_EXPIRED") return copy.sourceExpired;
  if (["REAPPROVAL_REQUIRED", "SOURCE_CHANGED"].includes(reason || "")) return copy.conflict;
  return copy.unavailable;
}

/** The WhatsApp sentences with LINE in them, and what is different on LINE. */
const asLine = <T extends Record<string, string>>(copy: T, own: Partial<T> & { quota: string; guest: string }) =>
  ({ ...Object.fromEntries(Object.entries(copy).map(([key, text]) => [key, text.replaceAll("WhatsApp", "LINE")])), ...own }) as T & { quota: string; guest: string };
export const adminLineReplyCopy = {
  ko: asLine(adminWhatsAppReplyCopy.ko, {
    title: "라인 답장",
    guest: "라인 손님",
    unavailable: "이 글에는 여기서 답장할 수 없습니다. 라인 앱에서 답해 주세요.",
    draftHint: "저장만으로는 나가지 않습니다. 아래에서 확인하고 보내기를 눌러야 나갑니다.",
    quota: "여기서 보낸 답은 라인의 한 달 무료 통 수에서 1통씩 빠집니다. 라인 앱에서 직접 쓰면 빠지지 않습니다. 보내기가 거절되면 무료 통 수를 다 썼을 수 있으니 라인 앱에서 답해 주세요.",
    approve: "이 글을 라인으로 이 손님께 보내는 것을 확인합니다.",
    send: "라인으로 보내기",
    retryApprove: "라인에 전달되지 않은 이 답장을 한 번만 다시 보내겠습니다.",
    retrySend: "라인으로 다시 보내기",
    retryHint: "라인에 이미 보냈거나 결과를 모르면 다시 보내지 않습니다.",
    gmailAccepted: "라인이 답장을 받았습니다",
    gmailAcceptedHint: "라인이 보내기를 받아 준 상태입니다. 손님이 읽었는지는 알 수 없습니다.",
    dispatchOff: "라인 답장 보내기가 꺼져 있습니다. 라인 앱에서 답해 주세요.",
    sessionExpired: "손님이 이 글을 쓴 지 7일이 지나 여기서는 보낼 수 없습니다. 더 새로운 글이 있으면 그 글에서 답하거나, 라인 앱에서 답해 주세요.",
    sessionStopped: "손님이 우리 라인 계정을 차단했습니다. 보내도 손님께 가지 않습니다.",
    connectionRequired: "라인 연결 설정이 아직 끝나지 않았습니다. 라인 앱에서 답해 주세요.",
    sourceExpired: "답장 초안을 쓸 수 있는 7일이 지났습니다. 라인 앱에서 답해 주세요.",
  }),
  en: asLine(adminWhatsAppReplyCopy.en, {
    title: "LINE reply",
    guest: "LINE guest",
    draftHint: "Saving does not send. Confirm below and press send.",
    quota: "A reply sent here uses one of LINE's free monthly messages. A reply typed in the LINE app does not. If sending is refused, the free messages may be used up: reply in the LINE app.",
    sessionExpired: "The guest wrote this more than 7 days ago, so it cannot be answered here. Answer a newer message, or reply in the LINE app.",
    sessionStopped: "The guest has blocked our LINE account. A reply would not reach them.",
    sourceExpired: "The 7 days for this draft are over. Reply in the LINE app.",
  }),
  ja: asLine(adminWhatsAppReplyCopy.ja, {
    title: "LINEの返信",
    guest: "LINEのお客様",
    draftHint: "保存だけでは送信されません。下で確認して送信を押してください。",
    quota: "ここから送る返信は、LINEの毎月の無料メッセージ数を1通使います。LINEアプリで直接書く返信は使いません。送信が拒否された場合は無料分を使い切った可能性がありますので、LINEアプリで返信してください。",
    sessionExpired: "お客様がこのメッセージを書いてから7日が過ぎたため、ここからは送信できません。新しいメッセージから返信するか、LINEアプリで返信してください。",
    sessionStopped: "お客様が当社のLINEアカウントをブロックしています。送信しても届きません。",
    sourceExpired: "下書きを使える7日が過ぎました。LINEアプリで返信してください。",
  }),
  zh: asLine(adminWhatsAppReplyCopy.zh, {
    title: "LINE回复",
    guest: "LINE客人",
    draftHint: "仅保存不会发送。请在下方确认后点击发送。",
    quota: "在这里发送的回复会占用LINE每月免费消息数中的1条，在LINE应用中直接回复则不占用。如发送被拒绝，可能是免费条数已用完，请在LINE应用中回复。",
    sessionExpired: "客人写这条消息已超过7天，无法在这里发送。请回复更新的消息，或在LINE应用中回复。",
    sessionStopped: "客人已屏蔽我们的LINE账号，发送也无法送达。",
    sourceExpired: "草稿可用的7天已过，请在LINE应用中回复。",
  }),
};
export function lineReplyBlockedReason(language: Language, reason: string | null) {
  const copy = adminLineReplyCopy[language] || adminLineReplyCopy.ko;
  if (reason === "REPLY_DISABLED") return copy.dispatchOff;
  if (reason === "LINE_WINDOW_EXPIRED") return copy.sessionExpired;
  if (reason === "LINE_GUEST_BLOCKED") return copy.sessionStopped;
  if (["INBOX_CONNECTION_REQUIRED", "SENDER_CONFIGURATION_REQUIRED"].includes(reason || "")) return copy.connectionRequired;
  if (reason === "DRAFT_EXPIRED") return copy.sourceExpired;
  if (["REAPPROVAL_REQUIRED", "SOURCE_CHANGED"].includes(reason || "")) return copy.conflict;
  return copy.unavailable;
}

// AI draft for WhatsApp (2026-12-08) and company email (2026-12-10). The server never saves or sends; warnings are shown, not enforced.
// Since 2026-12-23 the text comes from the support manual (api/_shared/support-manual-draft.js), which sends MANUAL_* and DIETARY_ASSURANCE. ATTACHMENT_NOT_READ and
// BODY_UNAVAILABLE come from the email endpoint only. PRICE_NOT_IN_FACTS, ABSOLUTE_SAFETY, TRUNCATED and GLOSS_MISSING are no longer sent. koreanGloss is a read-only meaning for staff and is never sent.
export type WhatsAppDraftWarning = "PRICE_NOT_IN_FACTS" | "ABSOLUTE_SAFETY" | "DIETARY_ASSURANCE" | "TRUNCATED"
  | "ATTACHMENT_NOT_READ" | "BODY_UNAVAILABLE" | "GLOSS_MISSING" | "MANUAL_REPLACED" | "MANUAL_HANDOFF" | "MANUAL_PARTIAL" | "MANUAL_REFUND";
const DRAFT_WARNINGS: WhatsAppDraftWarning[] = ["PRICE_NOT_IN_FACTS", "ABSOLUTE_SAFETY", "DIETARY_ASSURANCE", "TRUNCATED",
  "ATTACHMENT_NOT_READ", "BODY_UNAVAILABLE", "GLOSS_MISSING", "MANUAL_REPLACED", "MANUAL_HANDOFF", "MANUAL_PARTIAL", "MANUAL_REFUND"];

export interface WhatsAppDraftSuggestion {
  text: string;
  warnings: WhatsAppDraftWarning[];
  koreanGloss?: string;
}

export function isWhatsAppDraftSuggestion(value: unknown): value is WhatsAppDraftSuggestion {
  return (
    object(value) &&
    text(value.text, 4000) &&
    value.text.trim().length > 0 &&
    Array.isArray(value.warnings) &&
    value.warnings.every((warning) => DRAFT_WARNINGS.includes(warning as WhatsAppDraftWarning)) &&
    (value.koreanGloss === undefined || (text(value.koreanGloss, 4000) && value.koreanGloss.trim().length > 0))
  );
}

export const adminWhatsAppDraftCopy = {
  ko: {
    button: "AI 초안",
    busy: "AI 초안 만드는 중",
    hint: "AI 초안은 글상자만 채웁니다. 내용을 고친 뒤 직접 저장하고 확인 체크를 해야 발송됩니다.",
    failed: "AI 초안을 만들지 못했습니다. 직접 작성하거나 잠시 뒤 다시 눌러 주세요.",
    warningsTitle: "보내기 전에 확인하세요",
    PRICE_NOT_IN_FACTS: "가격표에 없는 금액이 있습니다. 금액을 확인하거나 지우세요.",
    ABSOLUTE_SAFETY: "'100% 안전' 같은 단정 표현이 있습니다.",
    DIETARY_ASSURANCE: "할랄·비건·알레르기 같은 식이 관련 말이 있습니다. 음식 안전을 약속하지 마세요.",
    TRUNCATED: "초안이 4,000자를 넘어 잘렸습니다.",
    ATTACHMENT_NOT_READ: "첨부 파일은 읽지 않았습니다. Gmail 에서 직접 열어 확인하세요.",
    BODY_UNAVAILABLE: "메일 본문을 읽지 못해 앞부분 요약(약 200자)으로만 만들었습니다. 원문을 확인하세요.",
    GLOSS_MISSING: "AI 가 한국어 뜻을 쓰지 않았습니다.",
    MANUAL_REPLACED: "AI가 매뉴얼에서 답을 고르지 못해 안내 문장만 넣었습니다. 원래 글을 읽고 직접 답해 주세요.",
    MANUAL_HANDOFF: "매뉴얼에 없는 질문입니다. 안내 문장만 넣었으니 확인한 뒤 직접 답해 주세요.",
    MANUAL_PARTIAL: "일부만 매뉴얼에 있습니다. 담당자가 확인한다고 쓴 부분은 따로 답해 주세요.",
    MANUAL_REFUND: "환불, 취소, 날짜 변경 규칙이 들어 있습니다. 어느 예약인지, 이유가 날씨·항공편·파업·재해·공연 취소·긴급한 사정이나 저희 쪽 문제는 아닌지 확인한 뒤 보내세요.",
    gloss: "한국어 뜻 (참고용, 보내지 않음)",
  },
  en: {
    button: "AI draft",
    busy: "Writing AI draft",
    hint: "The AI draft only fills the text box. Edit it, save it yourself and tick the confirmation before anything is sent.",
    failed: "Could not write an AI draft. Write the reply yourself or try again shortly.",
    warningsTitle: "Check before sending",
    PRICE_NOT_IN_FACTS: "An amount is not in the price list. Check or remove it.",
    ABSOLUTE_SAFETY: "Contains an absolute promise such as \"100% safe\".",
    DIETARY_ASSURANCE: "Mentions halal, vegan, allergies or other dietary needs. Do not promise food safety.",
    TRUNCATED: "The draft was cut at 4,000 characters.",
    ATTACHMENT_NOT_READ: "Attachments were not read. Open them in Gmail.",
    BODY_UNAVAILABLE: "The mail body could not be read, so the draft uses only the short preview (about 200 characters). Check the original.",
    GLOSS_MISSING: "The AI did not write the Korean meaning.",
    MANUAL_REPLACED: "The AI could not pick an answer from the manual, so only a standard message was written. Read the original and answer yourself.",
    MANUAL_HANDOFF: "The manual does not answer this question. Only a standard message was written; check and answer yourself.",
    MANUAL_PARTIAL: "The manual answers only a part. Follow up on the part that says the team will check.",
    MANUAL_REFUND: "Contains a refund, cancellation or date-change rule. Before sending, check which booking it is about and whether the reason is the weather, a flight, a strike, a disaster, a cancelled concert, an emergency or a problem on our side.",
    gloss: "Korean meaning (reference only, not sent)",
  },
  ja: {
    button: "AI下書き",
    busy: "AI下書きを作成中",
    hint: "AI下書きは入力欄に入るだけです。内容を直してから自分で保存し、確認にチェックしないと送信されません。",
    failed: "AI下書きを作成できませんでした。直接入力するか、少し待ってから再度押してください。",
    warningsTitle: "送信前に確認してください",
    PRICE_NOT_IN_FACTS: "料金表にない金額があります。確認するか削除してください。",
    ABSOLUTE_SAFETY: "「100%安全」などの断定表現があります。",
    DIETARY_ASSURANCE: "ハラール・ヴィーガン・アレルギーなど食事に関する語があります。食の安全を約束しないでください。",
    TRUNCATED: "下書きが4,000文字を超えたため切り詰めました。",
    ATTACHMENT_NOT_READ: "添付ファイルは読んでいません。Gmail で直接開いて確認してください。",
    BODY_UNAVAILABLE: "メール本文を読めなかったため、冒頭の要約（約200文字）だけで作成しました。原文を確認してください。",
    GLOSS_MISSING: "AIが韓国語の意味を書きませんでした。",
    MANUAL_REPLACED: "AIがマニュアルから答えを選べなかったため、案内文だけを入れました。原文を読んで直接お答えください。",
    MANUAL_HANDOFF: "マニュアルにない質問です。案内文だけを入れました。確認のうえ直接お答えください。",
    MANUAL_PARTIAL: "マニュアルにあるのは一部だけです。担当者が確認すると書いた部分は別途お答えください。",
    MANUAL_REFUND: "返金・キャンセル・日付変更の規定が入っています。どの予約か、理由が天候・航空便・ストライキ・災害・公演中止・緊急の事情・当社側の問題ではないかを確認してから送信してください。",
    gloss: "韓国語の意味（参考用・送信されません）",
  },
  zh: {
    button: "AI草稿",
    busy: "正在生成AI草稿",
    hint: "AI草稿只会填入输入框。请修改后自行保存，并勾选确认后才会发送。",
    failed: "无法生成AI草稿。请自行填写，或稍后再试。",
    warningsTitle: "发送前请确认",
    PRICE_NOT_IN_FACTS: "有不在价格表中的金额。请核对或删除。",
    ABSOLUTE_SAFETY: "含有“100%安全”等绝对化表述。",
    DIETARY_ASSURANCE: "提到清真、纯素、过敏等饮食相关内容。请勿承诺饮食安全。",
    TRUNCATED: "草稿超过4,000字，已截断。",
    ATTACHMENT_NOT_READ: "未读取附件。请在 Gmail 中直接打开确认。",
    BODY_UNAVAILABLE: "无法读取邮件正文，草稿仅根据开头摘要（约200字）生成。请核对原文。",
    GLOSS_MISSING: "AI 未写出韩语释义。",
    MANUAL_REPLACED: "AI未能从手册中选出答案，仅填入说明文字。请阅读原文后自行回复。",
    MANUAL_HANDOFF: "手册中没有这个问题的答案。仅填入说明文字，请确认后自行回复。",
    MANUAL_PARTIAL: "手册只能回答其中一部分。写明由工作人员确认的部分请另行回复。",
    MANUAL_REFUND: "包含退款、取消或改期规则。发送前请确认是哪个预订，以及原因是否为天气、航班、罢工、灾害、演出取消、紧急情况或我们方面的问题。",
    gloss: "韩语释义（仅供参考，不会发送）",
  },
} satisfies Record<Language, Record<"button" | "busy" | "hint" | "failed" | "warningsTitle" | "gloss" | WhatsAppDraftWarning, string>>;
