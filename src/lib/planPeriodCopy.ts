/**
 * AI 플랜의 보는 기한과 고치는 기한을 손님에게 알리는 글 (2026-12-29).
 * 기한 계산은 api/_shared/plan-access.js 한 곳에서만 한다. 여기는 글과 날짜 모양만 맡는다.
 * 기한은 한국 날짜라서 날짜 옆에 "한국 시간"을 늘 적는다(미국 손님에게는 반나절 먼저 닫힌다).
 */
import { isPlanClosed, isPlanEditClosed, planPeriod, readPlanPeriod } from '../../api/_shared/plan-access.js';

export type PeriodLang = 'ko' | 'en' | 'ja' | 'zh';

interface PeriodCopy {
  /** 결제 전 안내 */
  buyTitle: string;
  buyEdit: (date: string) => string;
  buyView: (date: string) => string;
  buyKeep: string;
  /** 플랜 화면 */
  until: (date: string) => string;
  soon: (date: string) => string;
  editEnded: (date: string) => string;
  /** 기한이 지난 뒤 다시 만들기를 눌렀을 때(플래너 화면) */
  editRefused: string;
  /** 닫힌 화면 */
  closedTitle: string;
  closedBody: (date: string) => string;
  closedPdf: string;
  newPlan: string;
  askUs: string;
  /** 내 일정 목록 */
  listUntil: (date: string) => string;
  listClosed: (date: string) => string;
}

const COPY: Record<PeriodLang, PeriodCopy> = {
  ko: {
    buyTitle: '플랜을 쓸 수 있는 기간',
    buyEdit: (d) => `고치기: 여행 마지막 날까지${d && ` (${d})`}`,
    buyView: (d) => `보기: 여행이 끝나고 한 달까지${d && ` (${d})`}`,
    buyKeep: '한국 시간 기준이에요. PDF로 저장해 두시면 그 뒤에도 보실 수 있어요.',
    until: (d) => `이 플랜은 ${d}까지 볼 수 있어요(한국 시간). PDF로 저장해 두시면 그 뒤에도 보실 수 있어요.`,
    soon: (d) => `곧 닫혀요. ${d}까지 볼 수 있어요(한국 시간). 지금 PDF로 저장해 두세요.`,
    editEnded: (d) => `고치기는 여행 마지막 날(${d})까지였어요. 보기는 계속 할 수 있어요.`,
    editRefused: '고치기와 다시 만들기는 여행 마지막 날까지예요. 도움이 필요하시면 WhatsApp으로 알려 주세요.',
    closedTitle: '볼 수 있는 기간이 끝났어요',
    closedBody: (d) => `AI 플랜은 여행이 끝나고 한 달까지 볼 수 있어요.${d && ` 이 플랜은 ${d}까지였어요(한국 시간).`} 함께해 주셔서 고맙습니다.`,
    closedPdf: '저장해 두신 PDF는 그대로 열려요. 플랜이 꼭 필요하시면 WhatsApp으로 알려 주세요.',
    newPlan: '새 플랜 만들기',
    askUs: 'WhatsApp으로 묻기',
    listUntil: (d) => `${d}까지 보기`,
    listClosed: (d) => `${d}에 닫힘`,
  },
  en: {
    buyTitle: 'How long you can use your plan',
    buyEdit: (d) => `Edit: until the last day of your trip${d && ` (${d})`}`,
    buyView: (d) => `View: for one month after your trip ends${d && ` (until ${d})`}`,
    buyKeep: 'Dates are in Korea time. Save the PDF to keep your plan after that.',
    until: (d) => `You can view this plan until ${d} (Korea time). Save the PDF to keep it after that.`,
    soon: (d) => `Closing soon. You can view this plan until ${d} (Korea time). Save the PDF now to keep it.`,
    editEnded: (d) => `Editing was open until the last day of your trip (${d}). You can still view your plan.`,
    editRefused: 'Plans can be changed or regenerated until the last day of the trip. If you need help, message us on WhatsApp.',
    closedTitle: 'This plan is no longer available to view',
    closedBody: (d) => `AI plans can be viewed for one month after the trip ends.${d && ` This one was open until ${d} (Korea time).`} Thank you for traveling with us.`,
    closedPdf: 'If you saved the PDF, it still opens. If you still need this plan, message us on WhatsApp.',
    newPlan: 'Create a new plan',
    askUs: 'Ask on WhatsApp',
    listUntil: (d) => `View until ${d}`,
    listClosed: (d) => `Closed after ${d}`,
  },
  ja: {
    buyTitle: 'プランを使える期間',
    buyEdit: (d) => `編集: 旅行の最終日まで${d && `（${d}）`}`,
    buyView: (d) => `閲覧: 旅行終了後1か月まで${d && `（${d}）`}`,
    buyKeep: '日付は韓国時間です。PDFを保存しておけば、その後もご覧いただけます。',
    until: (d) => `このプランは${d}まで見られます（韓国時間）。PDFを保存しておけば、その後もご覧いただけます。`,
    soon: (d) => `まもなく閲覧できなくなります。${d}まで見られます（韓国時間）。今のうちにPDFを保存してください。`,
    editEnded: (d) => `編集は旅行の最終日（${d}）までです。閲覧は引き続きできます。`,
    editRefused: '編集と再生成は旅行の最終日までです。お困りの場合はWhatsAppでご連絡ください。',
    closedTitle: '閲覧期間が終了しました',
    closedBody: (d) => `AIプランは旅行終了後1か月までご覧いただけます。${d && `このプランは${d}まででした（韓国時間）。`}ご利用ありがとうございました。`,
    closedPdf: '保存したPDFはそのまま開けます。プランが必要な場合はWhatsAppでご連絡ください。',
    newPlan: '新しいプランを作る',
    askUs: 'WhatsAppで聞く',
    listUntil: (d) => `${d}まで閲覧可`,
    listClosed: (d) => `${d}で終了`,
  },
  zh: {
    buyTitle: '行程可以使用多久',
    buyEdit: (d) => `修改：到旅行最后一天为止${d && `（${d}）`}`,
    buyView: (d) => `查看：旅行结束后一个月内${d && `（到${d}）`}`,
    buyKeep: '日期以韩国时间为准。保存PDF后，过期也能继续查看。',
    until: (d) => `此行程可以查看到${d}（韩国时间）。保存PDF后，过期也能继续查看。`,
    soon: (d) => `即将关闭。此行程可以查看到${d}（韩国时间）。请现在保存PDF。`,
    editEnded: (d) => `修改已在旅行最后一天（${d}）截止，您仍可以查看行程。`,
    editRefused: '修改和重新生成到旅行最后一天为止。如需帮助，请通过WhatsApp联系我们。',
    closedTitle: '查看期限已结束',
    closedBody: (d) => `AI行程可以在旅行结束后一个月内查看。${d && `此行程的查看期限到${d}（韩国时间）。`}感谢您的使用。`,
    closedPdf: '已保存的PDF仍然可以打开。如果还需要此行程，请通过WhatsApp联系我们。',
    newPlan: '制作新行程',
    askUs: '通过WhatsApp咨询',
    listUntil: (d) => `可查看到${d}`,
    listClosed: (d) => `${d}已截止`,
  },
};

const LOCALE: Record<PeriodLang, string> = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', zh: 'zh-CN' };
const pick = (language: string): PeriodLang => (language in COPY ? language as PeriodLang : 'en');

export const periodCopy = (language: string): PeriodCopy => COPY[pick(language)];

/** 'YYYY-MM-DD'(한국 날짜) → 손님 언어의 날짜. 모르는 값은 ''. */
export function periodDate(ymd: unknown, language: string): string {
  const at = typeof ymd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? Date.parse(`${ymd}T00:00:00Z`) : NaN;
  if (!Number.isFinite(at)) return '';
  return new Intl.DateTimeFormat(LOCALE[pick(language)], { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(at);
}

/** 결제 전 안내 두 줄. 여행 날짜를 모르면 날짜 없이 말로만 알린다. */
export function buyPeriodLines(trip: { startDate?: unknown; durationDays?: unknown } | null, language: string, nowMs = Date.now()): string[] {
  const period = trip && planPeriod({ startDate: trip.startDate, durationDays: trip.durationDays, purchasedAtMs: nowMs });
  const c = periodCopy(language);
  return [
    c.buyView(period ? periodDate(period.viewUntilYmd, language) : ''),
    c.buyEdit(period ? periodDate(period.editUntilYmd, language) : ''),
  ];
}

const SOON_MS = 7 * 86_400_000;

/** 플랜 화면에 보일 기한 한 줄. 기한이 없는 플랜은 null. */
export function planPeriodLine(plan: Record<string, unknown> | null | undefined, language: string, nowMs = Date.now()): { text: string; soon: boolean } | null {
  const period = readPlanPeriod(plan);
  if (!period || isPlanClosed(plan, nowMs)) return null;
  const soon = period.viewClosesAtMs - nowMs <= SOON_MS;
  const c = periodCopy(language);
  const date = periodDate(period.viewUntilYmd, language);
  return { text: soon ? c.soon(date) : c.until(date), soon };
}

/** 고치기가 끝났으면 그 안내, 아직이거나 기한이 없으면 null. */
export function editEndedLine(plan: Record<string, unknown> | null | undefined, language: string, nowMs = Date.now()): string | null {
  if (!plan || !isPlanEditClosed(plan, nowMs)) return null;
  return periodCopy(language).editEnded(periodDate(plan.editUntilYmd, language));
}

/** 운영자 보기의 한 줄. 운영자만 보는 글이라 한국어 하나다. */
export function operatorLine(plan: Record<string, unknown> | null | undefined, nowMs = Date.now()): string {
  const until = periodDate(plan?.viewUntilYmd, 'ko');
  if (isPlanClosed(plan, nowMs)) return `운영자 보기예요. 손님에게는 ${until}까지 보였고 지금은 닫혀 있어요. 여기서는 고칠 수 없어요.`;
  return `운영자 보기예요. 손님도 ${until ? `${until}까지 ` : ''}볼 수 있어요. 여기서는 고칠 수 없어요.`;
}

/** 내 일정 목록의 짧은 기한 글. 기한이 없으면 null. */
export function listPeriod(row: Record<string, unknown>, language: string, nowMs = Date.now()): { text: string; closed: boolean } | null {
  const period = readPlanPeriod(row);
  if (!period) return null;
  const closed = isPlanClosed(row, nowMs);
  const date = periodDate(period.viewUntilYmd, language);
  const c = periodCopy(language);
  return { text: closed ? c.listClosed(date) : c.listUntil(date), closed };
}
