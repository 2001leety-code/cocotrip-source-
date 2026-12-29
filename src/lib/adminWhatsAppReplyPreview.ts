import type { CompanyEmailReplyTransport } from "@/components/AdminCompanyEmailReply";
import type {
  CompanyEmailReplyDetail,
  CompanyEmailReplyWorkflow,
} from "@/lib/adminCompanyEmailReply";

// Imported only by the dev harness. All state is synthetic and stays in memory.
export const createWhatsAppReplyPreview = (now: number, mode: string | null) =>
  createReplyPreview("whatsapp", now, mode, [4, 6], "+1••••••0104 (synthetic)");
/** The messages 8 to 10 of the harness, `?inbox=synthetic&line=on` (or dispatch-off, expired, stopped, disabled). */
export const LINE_PREVIEW_GUEST = "U00000000000000000000000000000104";
export const createLineReplyPreview = (now: number, mode: string | null) =>
  createReplyPreview("line", now, mode, [8, 9], LINE_PREVIEW_GUEST);

function createReplyPreview<C extends "whatsapp" | "line">(channel: C, now: number, mode: string | null, indexes: number[], recipient: string): CompanyEmailReplyTransport<C> {
  const workflows = new Map<string, CompanyEmailReplyWorkflow<C>>();
  const sources = new Map(indexes.map((index) => [
    index.toString(16).padStart(64, "0"),
    now - index * 60_000,
  ]));
  const reason = mode === "disabled" ? "REPLY_DISABLED"
    : mode === "dispatch-off" ? (channel === "line" ? "SENDER_CONFIGURATION_REQUIRED" : "DISPATCH_DISABLED")
      : mode === "expired" ? (channel === "line" ? "LINE_WINDOW_EXPIRED" : "WHATSAPP_WINDOW_EXPIRED")
        : mode === "stopped" ? (channel === "line" ? "LINE_GUEST_BLOCKED" : "WHATSAPP_CONSENT_REQUIRED") : null;
  const blocked = Boolean(reason && mode !== "dispatch-off");
  const hidden = reason === "REPLY_DISABLED" || (blocked && channel === "whatsapp");
  return {
    load: async (messageId) => {
      const sourceAtMs = sources.get(messageId);
      if (!sourceAtMs) throw new Error("REPLY_UNAVAILABLE");
      const workflow = workflows.get(messageId) || null;
      return {
        messageId,
        sourceAtMs: hidden ? 0 : sourceAtMs,
        recipient: hidden ? "" : recipient,
        canCompose: !blocked && !workflow?.providerAccepted,
        canSend: !reason && workflow?.status === "draft",
        reason,
        workflow: blocked ? null : workflow,
      } satisfies CompanyEmailReplyDetail<C>;
    },
    action: async (input) => {
      const current = workflows.get(input.request.messageId);
      if (
        blocked ||
        input.request.channel !== channel ||
        sources.get(input.request.messageId) !== input.request.expectedSourceAtMs
      ) return { ok: false, code: reason || "SOURCE_CONTEXT_INVALID" };
      if (current && (
        current.providerAccepted ||
        input.expectedRevision !== current.revision ||
        input.expectedDraftHash !== current.draftHash
      )) return { ok: false, code: "DRAFT_CONFLICT" };
      if (input.action === "draft") {
        workflows.set(input.request.messageId, {
          request: input.request,
          status: "draft",
          revision: (current?.revision || 0) + 1,
          draftHash: "d".repeat(64),
          approvalExpiresAtMs: 0,
          draftExpiresAtMs: now + 7 * 86_400_000,
          failedAttemptId: "",
          providerAccepted: false,
          deliveryVerified: false,
        });
        return { ok: true, code: "DRAFT_PREPARED" };
      }
      if (reason) return { ok: false, code: reason };
      if (
        !current ||
        input.confirmed !== true ||
        input.request.key !== current.request.key ||
        input.request.text !== current.request.text ||
        input.expectedApprovalExpiresAtMs !== current.approvalExpiresAtMs
      ) return { ok: false, code: "APPROVAL_REQUIRED" };
      workflows.set(input.request.messageId, {
        ...current,
        status: "provider_accepted",
        revision: current.revision + 1,
        providerAccepted: true,
      });
      return { ok: true, code: "PROVIDER_ACCEPTED" };
    },
    // Synthetic "AI draft": no LLM call. ?whatsapp-reply=ai-warning also shows the reviewer warning box.
    suggest: async (messageId) => {
      if (blocked || !sources.has(messageId)) throw new Error("DRAFT_UNAVAILABLE");
      return {
        text: "Hello! Thank you for your message. Our team will check the date and confirm the exact quote for your group shortly.\n\nCocoTrip team",
        warnings: mode === "ai-warning" ? ["PRICE_NOT_IN_FACTS"] : [],
      };
    },
  };
}
