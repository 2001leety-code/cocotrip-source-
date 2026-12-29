import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Loader2, Mail, RefreshCw, Send } from 'lucide-react';
import { KoreanLine, KoreanReply } from '@/components/admin/KoreanReply';
import { ShortAnswer } from '@/components/short/ShortAnswer';
import { dropJob, endJob, freeJob, onRemember, recall, remember, runJob, useJob } from '@/lib/jobs';

export interface InquiryResponseWorkflow {
  draftStatus?: string | null;
  draftSubject?: string | null;
  draftBody?: string | null;
  draftLanguage?: string | null;
  draftSource?: string | null;
  draftRevision?: number | null;
  draftAttempts?: number | null;
  nextDraftAttemptAtMs?: number | null;
  lastDraftErrorCode?: string | null;
  reviewStatus?: string | null;
  approvedSubject?: string | null;
  approvedBody?: string | null;
  approvedRevision?: number | null;
  deliveryStatus?: string | null;
  deliveryAttempts?: number | null;
  nextDeliveryAttemptAtMs?: number | null;
  lastDeliveryErrorCode?: string | null;
  deliveredAtMs?: number | null;
  policyVersion?: string | null;
}

export interface InquiryAckWorkflow {
  deliveryStatus?: string | null;
  deliveryAttempts?: number | null;
  nextDeliveryAttemptAtMs?: number | null;
  lastDeliveryErrorCode?: string | null;
  deliveredAtMs?: number | null;
}

export interface InquiryResponseActionResult {
  ok?: boolean;
  code?: string;
  workflow?: InquiryResponseWorkflow;
}

export type InquiryResponseDevActionHandler = (
  request: Record<string, unknown> & { inquiryId: string },
) => Promise<InquiryResponseActionResult>;

interface Props {
  inquiryId: string;
  email?: string | null;
  workflow?: InquiryResponseWorkflow | null;
  ackWorkflow?: InquiryAckWorkflow | null;
  autoAnswer?: { textKo?: string; text?: string } | null;
  getIdToken: () => Promise<string>;
  /** DEV 하네스 전용. 운영 빌드에서는 전달돼도 무시하고 인증 API만 사용한다. */
  devActionHandler?: InquiryResponseDevActionHandler;
  /** 짧게 보기: 상자 없이 편지 한 장과 단추 하나. onBack 은 문의 글로 돌아간다. */
  short?: { onBack: () => void };
}

const DELIVERY_LABELS: Record<string, string> = {
  not_sent: '검토 전',
  sending: '발송 확인 중',
  retryable: '안전 재시도 대기',
  sent: '답변 완료',
  outcome_unknown: '실제 발송 여부 확인 필요',
  manual_required: '수동 연락 필요',
  cancelled: '종료된 문의',
};
/** 짧게 보기의 쉬운 말. 여기 없는 것은 위의 말을 쓴다. */
const SHORT_DELIVERY: Record<string, string> = { not_sent: '아직 안 보냈어요', sending: '보내는 중', retryable: '저절로 다시 보낼 거예요', sent: '보냈어요', outcome_unknown: '갔는지 몰라요', manual_required: '직접 연락해 주세요' };
const ACK_LABELS: Record<string, string> = {
  not_sent: '자동 접수: 미발송',
  sending: '자동 접수: 발송 확인 중',
  retryable: '자동 접수: 안전 재시도 대기',
  sent: '자동 접수: 발송됨',
  outcome_unknown: '자동 접수: 실제 발송 확인 필요',
  manual_required: '자동 접수: 운영자 확인 필요',
  cancelled: '자동 접수: 취소됨',
};
const GUESS = '써 둔 글이에요. 손님께 실제로 보낸 글과 다를 수 있어요.';
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffc917] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0b14]';

function formatWhen(value?: number | null) {
  return value ? new Date(value).toLocaleString('ko-KR') : '';
}

function resultMessage(code: string) {
  const messages: Record<string, string> = {
    DRAFT_READY: '답변 초안을 준비했습니다. 내용을 확인한 뒤 발송하세요.',
    SENT: '고객 이메일 발송이 확인되었습니다.',
    ALREADY_SENT: '이미 답변 완료된 문의입니다.',
    RETRY_SCHEDULED: '메일을 보내기 전 실패해 안전 재시도를 예약했습니다.',
    OUTCOME_UNKNOWN: '메일 서버에 넘긴 뒤 결과를 확인하지 못했습니다. 메일함에서 실제 발송 여부를 확인하세요.',
    MANUAL_REQUIRED: '자동 이메일을 사용할 수 없습니다. 전화 또는 WhatsApp으로 직접 연락하세요.',
    STALE_DRAFT: '다른 초안이 새로 만들어졌습니다. 화면의 최신 초안을 다시 확인하세요.',
    SEND_IN_PROGRESS: '이미 발송 처리가 진행 중입니다.',
    SENT_CONFIRMED: '실제 발송을 확인해 답변 완료로 기록했습니다.',
    NOT_SENT_CONFIRMED: '실제 발송되지 않은 것으로 기록했습니다. 내용을 확인한 뒤 다시 보낼 수 있습니다.',
    MANUAL_SENT_CONFIRMED: '수동 연락 완료로 기록했습니다.',
    INQUIRY_CLOSED: '이미 종료된 문의라 답변 상태를 바꿀 수 없습니다.',
    MANUAL_NOT_ALLOWED: '자동 발송 가능한 문의입니다. 검토 후 고객 이메일 발송을 사용하세요.',
    NOT_OUTCOME_UNKNOWN: '서버에는 결과가 이미 적혀 있습니다. 화면을 새로 열어 지금 상태를 확인하세요.',
    FIRESTORE_UNAVAILABLE: '자료 저장소가 응답하지 않아 보내지 않았습니다. 잠시 뒤 다시 눌러 주세요.',
    NOT_APPROVED: '운영자 승인 본문이 없어 재시도할 수 없습니다.',
    RETRY_NOT_DUE: '안전 재시도 시간이 아직 되지 않았습니다.',
  };
  return messages[code] || `처리 결과: ${code}`;
}

function visibleResponse(workflow?: InquiryResponseWorkflow | null) {
  const approved = isApproved(workflow);
  return {
    subject: approved ? workflow?.approvedSubject || '' : workflow?.draftSubject || '',
    body: approved ? workflow?.approvedBody || '' : workflow?.draftBody || '',
  };
}

const revisionOf = (workflow?: InquiryResponseWorkflow | null) => workflow?.draftRevision || 0;
/** 이 문의에서 지금까지 본 가장 새 답장 기록. 초안 번호는 올라가기만 하니, 앞 번호의 목록이 뒤늦게 와도 뒤로 가지 않는다. */
const noteNewest = (id: string, workflow?: InquiryResponseWorkflow | null) => {
  if (workflow && revisionOf(workflow) >= revisionOf(recall<InquiryResponseWorkflow>(`reply:${id}`))) remember(`reply:${id}`, workflow);
};
const newestOf = (id: string, listed?: InquiryResponseWorkflow | null) => {
  const known = recall<InquiryResponseWorkflow>(`reply:${id}`);
  return known && revisionOf(known) > revisionOf(listed) ? known : listed || null;
};
const versionOf = (workflow?: InquiryResponseWorkflow | null) => [
  revisionOf(workflow),
  workflow?.reviewStatus || '',
  workflow?.approvedRevision || 0,
  workflow?.deliveryStatus || '',
  workflow?.deliveryAttempts || 0,
  workflow?.deliveredAtMs || 0,
].join(':');

/** 고치던 글. 어느 초안의 어떤 글에서 고친 것인지 함께 적는다. */
interface Edit { base: string; subject: string; body: string }
const baseOf = (workflow?: InquiryResponseWorkflow | null) => { const text = visibleResponse(workflow); return JSON.stringify([revisionOf(workflow), text.subject, text.body]); };
/** 손님께 갔거나 갈 수 있는 글. 보내기를 누를 때 요청에 담은 그대로 적어 둔다. outside = 밖에서 답했다고 적을 때 화면에 있던 글이라, 실제로 보낸 글과 다를 수 있다. */
interface Out { revision: number; subject: string; body: string; outside?: boolean }
const LOCKED = ['sent', 'sending', 'retryable', 'outcome_unknown'];
const isApproved = (workflow?: InquiryResponseWorkflow | null) => Boolean(workflow && workflow.reviewStatus === 'approved' && workflow.approvedSubject && workflow.approvedBody);

export default function InquiryResponsePanel(props: Props) {
  const { inquiryId } = props;
  const shown = newestOf(inquiryId, props.workflow);
  const listed = versionOf(props.workflow);
  // 목록이 바뀌었고 그것이 칸에 이미 있는 것과 다를 때만 칸을 새로 그린다. 같은 초안이 뒤늦게 오면 고치던 글을 그대로 둔다.
  const [view, setView] = useState({ inquiryId, listed, held: versionOf(shown), turn: 0 });
  if (view.inquiryId !== inquiryId || view.listed !== listed) {
    const next = versionOf(shown);
    setView({ inquiryId, listed, held: next, turn: view.inquiryId !== inquiryId || view.held !== next ? view.turn + 1 : view.turn });
  }
  useEffect(() => { noteNewest(inquiryId, props.workflow); }, [inquiryId, props.workflow]);
  // 이미 사라진 칸이나 닫은 창의 늦은 답이라도, 지금 칸보다 새 초안을 알려 주면 그것으로 다시 그린다. 목록이 그대로여도 그렇다.
  useEffect(() => onRemember(`reply:${inquiryId}`, () => {
    const known = recall<InquiryResponseWorkflow>(`reply:${inquiryId}`);
    setView((now) => (known && now.inquiryId === inquiryId && revisionOf(known) > Number(now.held.split(':')[0]) ? { ...now, held: versionOf(known), turn: now.turn + 1 } : now));
  }), [inquiryId]);
  // 보내면 서버 기록이 바뀌어 아래 칸이 새로 그려진다. 방금 보냈다는 것은 그보다 위에서 기억한다.
  const [justSent, setJustSent] = useState(false);
  return <InquiryResponsePanelState key={`${inquiryId}:${view.turn}`} {...props} workflow={shown} job={`reply:${inquiryId}`} justSent={justSent} onSent={() => setJustSent(true)}
    onHeld={(workflow) => { // 지금 칸이 받은 답이면 칸은 그대로 두고 적기만 한다. 사라진 칸의 답은 위에서 듣는다.
      setView((now) => (now.inquiryId === inquiryId && now.turn === view.turn ? { ...now, held: versionOf(workflow) } : now));
      noteNewest(inquiryId, workflow);
    }} />;
}

function InquiryResponsePanelState({ inquiryId, email, workflow, ackWorkflow, autoAnswer, getIdToken, devActionHandler, short, job, justSent, onSent, onHeld }: Props & { /** 이 문의에 보내는 일의 이름표. 초안 번호를 넣지 않는다: 목록이 뒤늦게 바뀌어도 풀리면 안 된다 */ job: string; justSent: boolean; onSent: () => void; /** 서버가 준 기록으로 칸을 바꿨다 */ onHeld: (workflow: InquiryResponseWorkflow) => void }) {
  const outKey = `sent:${inquiryId}`;
  const subjectId = useId();
  const bodyId = useId();
  // 고치던 글은 칸이 새로 그려지거나 창을 닫았다 열어도 남는다. 다른 초안이 되면 버린다.
  const [initialResponse] = useState(() => { const base = visibleResponse(workflow); const edit = recall<Edit | null>(`edit:${inquiryId}`); return edit && edit.base === baseOf(workflow) ? edit : base; });
  // 부르는 쪽이 그릴 때마다 새 함수를 줘도 한 번만 묻게 한다.
  const tokenRef = useRef(getIdToken);
  useEffect(() => { tokenRef.current = getIdToken; }, [getIdToken]);
  const koreanToken = useMemo(() => (devActionHandler ? null : () => tokenRef.current()), [devActionHandler]);
  // 갔는지 모르는 답장은 이 칸을 닫았다 열어도, 목록이 뒤늦게 '안 보냄'으로 바뀌어도 잠겨 있어야 한다. 보낸편지함을 보고 정하거나 서버가 결과를 적은 뒤에만 풀린다.
  const sending = useJob(job);
  const left = sending?.state;
  const [currentWorkflow, setCurrentWorkflow] = useState<InquiryResponseWorkflow | null>(workflow || null);
  const [subject, setSubject] = useState(initialResponse.subject);
  const [body, setBody] = useState(initialResponse.body);
  const [busy, setBusy] = useState('');
  /** 한국어로 쓰는 중. body 는 아직 옛 글이라 이 동안은 보내기, 복사, 다시 만들기를 막는다. */
  const [writing, setWriting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);

  function applyResultWorkflow(result: InquiryResponseActionResult) {
    if (result.workflow) {
      onHeld(result.workflow);
      const had = visibleResponse(currentWorkflow);
      const next = visibleResponse(result.workflow);
      setCurrentWorkflow(result.workflow);
      // 같은 초안을 고쳐 둔 것이 있으면 서버의 원문으로 덮지 않는다. 새 초안이거나 고친 것이 없을 때만 바꾼다.
      if (revisionOf(result.workflow) !== revisionOf(currentWorkflow) || (subject === had.subject && body === had.body)) { setSubject(next.subject); setBody(next.body); }
      return;
    }
    const deliveryByCode: Record<string, string> = {
      SENT: 'sent',
      ALREADY_SENT: 'sent',
      SENT_CONFIRMED: 'sent',
      MANUAL_SENT_CONFIRMED: 'sent',
      RETRY_SCHEDULED: 'retryable',
      OUTCOME_UNKNOWN: 'outcome_unknown',
      MANUAL_REQUIRED: 'manual_required',
      NOT_SENT_CONFIRMED: 'not_sent',
      SEND_IN_PROGRESS: 'sending',
    };
    const deliveryStatus = deliveryByCode[result.code || ''];
    if (deliveryStatus) {
      // 글 없이 결과만 왔다. 이번에 보낸 글이 따로 적혀 있으면 앞서 승인한 글을 보낸 글로 보이지 않게 한다.
      setCurrentWorkflow(previous => ({ ...(previous || {}), deliveryStatus, ...(recall<Out | null>(outKey) ? { reviewStatus: null } : {}) }));
    }
  }

  async function callAction(payload: Record<string, unknown>) {
    if (import.meta.env.DEV && devActionHandler) {
      return devActionHandler({ inquiryId, ...payload });
    }
    const token = await getIdToken();
    const response = await fetch('/api/admin-inquiry-response', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inquiryId, ...payload }),
    });
    let data: InquiryResponseActionResult = {};
    try { data = await response.json(); } catch { data = {}; }
    if (!response.ok && response.status !== 202) {
      if (data.workflow && data.code !== 'NOT_OUTCOME_UNKNOWN') applyResultWorkflow(data);
      const error = new Error(resultMessage(data.code || `HTTP_${response.status}`));
      Object.assign(error, { code: data.code, workflow: data.workflow });
      throw error;
    }
    return data;
  }

  /**
   * 메일이 나가는 요청. 서버가 "이렇게 됐다"고 분명히 답한 것만 그대로 믿는다.
   * 연결이 끊겼거나, 답이 비었거나, 까닭 없는 서버 오류면 나갔는지 모르는 것이다. 보냈다고도, 안 됐다고도 하지 않고 다시 보내기를 잠근다.
   */
  async function callMail(payload: Record<string, unknown>): Promise<InquiryResponseActionResult> {
    if (import.meta.env.DEV && devActionHandler) return devActionHandler({ inquiryId, ...payload });
    const token = await getIdToken();
    let status = 0;
    let data: InquiryResponseActionResult | null = null;
    try {
      const response = await fetch('/api/admin-inquiry-response', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inquiryId, ...payload }),
      });
      status = response.status;
      data = await response.json();
    } catch { data = null; }
    const code = data && typeof data === 'object' && typeof data.code === 'string' ? data.code : '';
    if (!data || !code || status === 408 || (status >= 500 && code !== 'FIRESTORE_UNAVAILABLE')) return { ok: false, code: 'OUTCOME_UNKNOWN', };
    if (status !== 200 && status !== 202) {
      if (data.workflow) applyResultWorkflow(data);
      else if (code === 'OUTCOME_UNKNOWN' || code === 'SEND_IN_PROGRESS') applyResultWorkflow({ code });
      throw Object.assign(new Error(resultMessage(code)), { code });
    }
    return data;
  }

  /** 두 번 나가지 않게 장부에 적고 보낸다. 분명히 안 된 것은 그대로 던진다. text = 이번에 나가는 글 */
  async function sendOnce(payload: Record<string, unknown>, text: { subject: string; body: string }): Promise<InquiryResponseActionResult> {
    let result: InquiryResponseActionResult = { ok: false, code: 'SEND_IN_PROGRESS' };
    let failure: unknown = null;
    if (left === 'done') dropJob(job); // 앞 답장은 끝났고, 이것은 그 뒤에 새로 쓴 초안이다
    await runJob(job, async () => {
      // 서버가 "모른다, 보내는 중이다"라고 답한 것도 연결이 끊긴 것과 같다. 목록이 옛것인 채로 다시 열어도 잠겨 있어야 한다.
      const read = (code?: string) => {
        if (!['SENT', 'OUTCOME_UNKNOWN', 'RETRY_SCHEDULED'].includes(code || '')) remember(outKey, null); // 이 글은 나가지 않았다. 이미 보냈거나 보내는 중이라면 그것은 다른 글이다
        return code === 'OUTCOME_UNKNOWN' || code === 'SEND_IN_PROGRESS' ? { ok: false, unsure: true } : { ok: code === 'SENT' || code === 'ALREADY_SENT', last: true };
      };
      remember(outKey, { revision: revisionOf(currentWorkflow), subject: text.subject, body: text.body } satisfies Out);
      try { result = await callMail(payload); return read(result.code); } catch (error) { failure = error; return read((error as { code?: string })?.code); }
    }, false, currentWorkflow?.draftRevision || 0);
    if (failure) throw failure;
    return result;
  }

  async function generate() {
    if (busy || writing) return;
    setBusy('generate');
    setNotice(null);
    try {
      const result = await callAction({ action: 'generate' });
      applyResultWorkflow(result);
      setNotice({ kind: 'ok', text: resultMessage(result.code || 'DRAFT_READY') });
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : '초안 생성 실패' });
    } finally {
      setBusy('');
    }
  }

  /** 짧게 보기는 창 안에서 이미 한 번 물었다(asked). 긴 화면은 지금처럼 확인 창을 띄운다. */
  async function sendResponse(asked = false) {
    if (busy || writing || !currentWorkflow?.draftRevision) return;
    const target = email || '저장된 연락처';
    if (!asked && !window.confirm(`${target} 고객에게 이 답변을 발송하시겠습니까?\n\n발송 뒤에는 자동으로 다시 보내지 않습니다.`)) return;
    setBusy('send');
    setNotice(null);
    try {
      const result = await sendOnce({
        action: 'send',
        expectedDraftRevision: currentWorkflow.draftRevision,
        subject,
        body,
      }, { subject, body });
      const code = result.code || 'OUTCOME_UNKNOWN';
      if (code === 'SENT' || code === 'ALREADY_SENT') onSent();
      applyResultWorkflow(result);
      setNotice({ kind: code === 'OUTCOME_UNKNOWN' ? 'warn' : 'ok', text: resultMessage(code) });
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : '발송 실패' });
    } finally {
      setBusy('');
    }
  }

  async function retry() {
    if (busy) return;
    setBusy('retry');
    setNotice(null);
    try {
      const result = await sendOnce({ action: 'retry' }, visibleResponse(currentWorkflow));
      applyResultWorkflow(result);
      setNotice({ kind: result.code === 'OUTCOME_UNKNOWN' ? 'warn' : 'ok', text: resultMessage(result.code || 'OUTCOME_UNKNOWN') });
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : '재시도 실패' });
    } finally {
      setBusy('');
    }
  }

  async function resolveOutcome(resolution: 'sent' | 'not_sent') {
    const text = resolution === 'sent'
      ? '보낸편지함에서 이 고객에게 실제 발송된 것을 확인했습니까?'
      : '보낸편지함과 고객 스레드에서 실제 발송되지 않은 것을 확인했습니까?';
    if (!window.confirm(text)) return;
    setBusy('resolve');
    setNotice(null);
    try {
      const result = await callAction({ action: 'resolve-outcome', resolution });
      // 답이 깨져 있으면 적혔는지 모른다. 잠금을 그대로 두고 다시 확인하게 한다.
      if (result.code !== (resolution === 'sent' ? 'SENT_CONFIRMED' : 'NOT_SENT_CONFIRMED')) throw new Error('확인한 것이 적혔는지 답을 못 받았습니다. 다시 눌러 주세요.');
      if (resolution === 'sent') endJob(job, result.workflow?.draftRevision || currentWorkflow?.draftRevision); else { dropJob(job); remember(outKey, null); }
      applyResultWorkflow(result);
      setNotice({ kind: 'ok', text: resultMessage(result.code || '') });
    } catch (error) {
      const { code, workflow: real } = (error || {}) as InquiryResponseActionResult;
      if (code === 'NOT_OUTCOME_UNKNOWN' && real?.deliveryStatus === 'sent' && (real.draftRevision || 0) < (sending?.keep || 0)) {
        setNotice({ kind: 'warn', text: '앞 답장이 간 기록만 있습니다. 나중에 쓴 답장이 갔는지는 보낸편지함에서 봐 주세요.' });
      } else if (code === 'NOT_OUTCOME_UNKNOWN' && real && real.deliveryStatus && !['not_sent', 'outcome_unknown'].includes(real.deliveryStatus)) {
        // 서버는 결과를 알고 있다. 그 상태를 그대로 보인다. 아직 보내는 중이면 잠금을 두고, 보냈으면 된 것으로 적는다.
        if (real.deliveryStatus === 'sent') endJob(job, real.draftRevision); else if (real.deliveryStatus !== 'sending') dropJob(job);
        applyResultWorkflow({ workflow: real });
        setNotice({ kind: 'warn', text: resultMessage(code) });
      } else if (code === 'NOT_OUTCOME_UNKNOWN' && resolution === 'not_sent') {
        // 서버에는 보낸 기록이 없다 = 요청이 닿지 않았다. 충분히 기다렸고 보낸편지함에도 없으면 다시 보낼 수 있게 푼다. 적은 글은 그대로 둔다.
        const free = freeJob(job, Date.now());
        if (free) { remember(outKey, null); const now = real || workflow; applyResultWorkflow(now ? { workflow: now } : { code: 'NOT_SENT_CONFIRMED' }); }
        setNotice(free ? { kind: 'ok', text: '보내지 않은 것으로 확인했습니다. 내용을 확인한 뒤 다시 보낼 수 있습니다.' } : { kind: 'warn', text: '서버가 아직 보내는 중일 수 있습니다. 1분쯤 뒤에 다시 눌러 주세요.' });
      } else {
        // 이미 끝난 문의다. 옛 '모름' 표시가 끝났다는 표시를 가리지 않게 한다.
        if (code === 'INQUIRY_CLOSED') { if (real?.deliveryStatus === 'sent') endJob(job, real.draftRevision); else dropJob(job); if (real) applyResultWorkflow({ workflow: real }); }
        setNotice({ kind: 'error', text: error instanceof Error ? error.message : '확인 저장 실패' });
      }
    } finally {
      setBusy('');
    }
  }

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText([text.subject, text.body].filter(Boolean).join('\n\n'));
      setNotice({ kind: 'ok', text: '초안을 복사했습니다.' });
    } catch {
      setNotice({ kind: 'error', text: '클립보드에 복사하지 못했습니다.' });
    }
  }

  async function markManualSent() {
    if (!window.confirm('외부 메일·전화·WhatsApp 등으로 실제 답변을 보낸 뒤에만 완료 처리하세요. 완료했습니까?')) return;
    setBusy('manual');
    try {
      const result = await callAction({ action: 'mark-manual-sent' });
      if (result.code === 'MANUAL_SENT_CONFIRMED') remember(outKey, { revision: revisionOf(result.workflow || currentWorkflow), subject, body, outside: true } satisfies Out);
      applyResultWorkflow(result);
      setNotice({ kind: 'ok', text: resultMessage(result.code || '') });
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : '완료 기록 실패' });
    } finally {
      setBusy('');
    }
  }

  const told = currentWorkflow?.deliveryStatus || (email ? 'not_sent' : 'manual_required');
  // 서버 기록에 '보냄'이 떴으면 그 답장은 끝났다. 다음 초안까지 '모름'으로 붙잡지 않는다.
  // 앞 초안의 '보냄'이 뒤늦게 온 것이면 지금 모르는 초안의 결과가 아니다.
  const old = Boolean(sending) && (currentWorkflow?.draftRevision || 0) < (sending?.keep || 0);
  useEffect(() => { if (left === 'unsure' && told === 'sent' && !old) endJob(job, currentWorkflow?.draftRevision); }, [left, told, old, job, currentWorkflow?.draftRevision]);
  // 목록이 아직 '안 보냄'이나 '다시 보낼 것'이라고 하면 장부를 믿는다. 서버가 보냄, 보내는 중, 모름이라고 적었으면 그것을 보인다.
  const behind = old || (!busy && (told === 'not_sent' || told === 'retryable'));
  // 앞 답장을 보낸 뒤에 새로 쓴 초안(번호가 더 큼)은 새 답장이다.
  const sentBefore = left === 'done' && (currentWorkflow?.draftRevision || 0) <= (sending?.keep || 0);
  const delivery = behind && left === 'unsure' ? 'outcome_unknown' : behind && left === 'going' ? 'sending' : behind && sentBefore ? 'sent' : told;
  const locked = LOCKED.includes(delivery);
  // 손님께 갔거나 갈 수 있는 답장이면 그 글을 보인다: 서버가 적어 준 글, 없으면 요청에 담았던 글. 여기서 고치던 글은 보낼 수 있을 때만 보인다.
  const recorded = locked ? recall<Out | null>(outKey) : null;
  const out = recorded && recorded.revision >= revisionOf(currentWorkflow) ? recorded : null;
  const byServer = LOCKED.includes(told) && !old && isApproved(currentWorkflow);
  const text = !locked ? { subject, body } : byServer || !out ? visibleResponse(currentWorkflow) : out;
  /** 보냈다는 기록만 있고 어떤 글이 갔는지는 모른다. */
  const guess = delivery === 'sent' && !byServer && (!out || Boolean(out.outside));
  /** 일을 시켜 둔 동안에는 글도 고칠 수 없다. 그 사이 고친 글은 나가지 않았는데 나간 것처럼 보인다. */
  const frozen = locked || Boolean(busy);
  useEffect(() => {
    if (locked) return;
    const base = baseOf(currentWorkflow);
    const from = visibleResponse(currentWorkflow);
    if (subject !== from.subject || body !== from.body) remember(`edit:${inquiryId}`, { base, subject, body } satisfies Edit);
    else if (recall<Edit | null>(`edit:${inquiryId}`)?.base === base) remember(`edit:${inquiryId}`, null); // 처음 글로 되돌렸다
  }, [inquiryId, currentWorkflow, subject, body, locked]);
  const hasDraft = Boolean(text.subject && text.body && currentWorkflow?.draftRevision);
  /** 써 둔 초안이 있다. 글을 다 지우고 다시 쓰는 동안에도 칸은 남는다. */
  const written = Boolean(currentWorkflow?.draftRevision);
  const aiDraft = currentWorkflow?.draftSource === 'ai';
  // 이메일이 없는 수동 연락 문의도 AI 초안을 만들고 다듬어 복사할 수 있어야 한다.
  // 실제 상태 변경은 아래의 명시적 "답변 완료" 확인 버튼에서만 일어난다.
  const canSendEmail = Boolean(email) && delivery === 'not_sent';
  const canMarkManual = delivery === 'manual_required'
    || (!email && !['sent', 'sending', 'outcome_unknown'].includes(delivery));

  const ackText = !ackWorkflow?.deliveryStatus ? '' : ackWorkflow.deliveryStatus === 'sent'
    ? autoAnswer?.textKo
      ? '접수 확인과 아래 안내를 한 통으로 보냈습니다. 최종 견적·상담 답변은 따로 보내야 합니다.'
      : '접수 확인만 발송했습니다. 최종 견적·상담 답변은 아래에서 별도로 검토해 보내야 합니다.'
    : ackWorkflow.deliveryStatus === 'outcome_unknown'
      ? '접수 확인 메일의 결과만 불명확합니다. 최종 답변 완료로 처리되지 않았으며 자동 재발송도 하지 않습니다.'
      : ackWorkflow.deliveryStatus === 'manual_required'
        ? '자동 접수 확인은 중단됐습니다. 문의 내용과 연락처를 확인해 직접 처리하세요.'
        : '최종 견적·상담 답변 상태와는 별도로 관리됩니다.';

  const sentAnswer = autoAnswer?.textKo && ackWorkflow?.deliveryStatus && ['sent', 'sending', 'outcome_unknown'].includes(ackWorkflow.deliveryStatus) ? autoAnswer : null;

  if (short) {
    return (
      <ShortAnswer draftKey={JSON.stringify([revisionOf(currentWorkflow), text.subject, text.body])} target={email || '저장된 연락처'} delivery={delivery} state={SHORT_DELIVERY[delivery] || DELIVERY_LABELS[delivery] || delivery} busy={busy} writing={writing} locked={locked} hasDraft={written} justSent={justSent && delivery === 'sent'}
        canSend={canSendEmail && hasDraft} manualLabel={canMarkManual ? (email ? '밖에서 답했어요' : '전화나 왓츠앱으로 답했어요') : null} notice={notice}
        ack={ackWorkflow?.deliveryStatus ? { tone: ['outcome_unknown', 'manual_required'].includes(ackWorkflow.deliveryStatus) ? 'warn' : 'plain', title: ACK_LABELS[ackWorkflow.deliveryStatus] || `자동 접수: ${ackWorkflow.deliveryStatus}`, text: ackText, sent: sentAnswer } : null}
        retry={delivery === 'retryable' ? `메일을 보내기 전에 실패해 저절로 다시 보낼 거예요.${currentWorkflow?.nextDeliveryAttemptAtMs ? ` 다음: ${formatWhen(currentWorkflow.nextDeliveryAttemptAtMs)}` : ''}` : null}
        draftNote={currentWorkflow?.lastDraftErrorCode && currentWorkflow.draftSource !== 'ai' ? 'AI가 답하지 않아 정해 둔 글을 넣었어요. 손님 글에 맞는지 봐 주세요.' : null}
        sentNote={guess ? GUESS : null}
        onBack={short.onBack} onGenerate={() => { void generate(); }} onCopy={() => { void copyDraft(); }} onSend={() => { void sendResponse(true); }} onManual={() => { void markManualSent(); }} onRetry={() => { void retry(); }} onResolve={(how) => { void resolveOutcome(how); }}
        letter={(
          <>
            <KoreanReply value={text.body} onChange={setBody} onWriting={setWriting} language={currentWorkflow?.draftLanguage} disabled={frozen} token={koreanToken}>
              <label htmlFor={subjectId} className="cs-tag block">메일 제목</label>
              <input id={subjectId} value={text.subject} onChange={event => setSubject(event.target.value)} disabled={frozen} className="cs-field-paper" />
              <KoreanLine text={text.subject} token={koreanToken} />
              <label htmlFor={bodyId} className="cs-tag mt-3 block">손님께 나가는 글</label>
              <textarea id={bodyId} value={text.body} onChange={event => setBody(event.target.value)} disabled={frozen} rows={7} className="cs-field-paper" />
            </KoreanReply>
          </>
        )} />
    );
  }

  return (
    <section className="mt-4 rounded-xl border border-[#7C5CFC]/25 bg-[#7C5CFC]/[0.06] p-3 sm:p-4" aria-label="문의 답변 준비">
      {ackWorkflow?.deliveryStatus && (
        <div
          role={ackWorkflow.deliveryStatus === 'outcome_unknown' ? 'alert' : 'status'}
          className={`mb-3 rounded-lg border px-3 py-2.5 ${
            ackWorkflow.deliveryStatus === 'sent'
              ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-100'
              : ['outcome_unknown', 'manual_required'].includes(ackWorkflow.deliveryStatus)
                ? 'border-amber-400/30 bg-amber-500/10 text-amber-100'
                : 'border-white/10 bg-white/[0.04] text-white/70'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="font-bold">
              {ACK_LABELS[ackWorkflow.deliveryStatus] || `자동 접수: ${ackWorkflow.deliveryStatus}`}
            </span>
            {ackWorkflow.deliveredAtMs && (
              <span className="text-xs opacity-75">{formatWhen(ackWorkflow.deliveredAtMs)}</span>
            )}
          </div>
          <p className="mt-1 text-xs leading-5 opacity-80">
            {ackText}
          </p>
          {sentAnswer && (
            <div className="mt-2 border-t border-white/15 pt-2 text-[13px] leading-6">
              <p className="font-semibold">접수 메일에 함께 넣은 안내 (한국어 뜻)</p>
              <p className="whitespace-pre-wrap break-words">{sentAnswer.textKo}</p>
              {sentAnswer.text && sentAnswer.text !== sentAnswer.textKo && (
                <p className="mt-2 whitespace-pre-wrap break-words border-l-2 border-white/20 pl-3 opacity-80">{sentAnswer.text}</p>
              )}
            </div>
          )}
          {ackWorkflow.lastDeliveryErrorCode && (
            <p className="mt-1 break-words text-xs opacity-70">코드: {ackWorkflow.lastDeliveryErrorCode}</p>
          )}
        </div>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-white">검토용 답변 초안</h3>
            <span className={`rounded-full px-2 py-1 text-xs font-bold ${delivery === 'sent' ? 'bg-emerald-500/15 text-emerald-300' : delivery === 'outcome_unknown' ? 'bg-amber-500/15 text-amber-300' : 'bg-white/[0.07] text-white/60'}`}>
              {DELIVERY_LABELS[delivery] || delivery}
            </span>
            {hasDraft && (
              <span className="rounded-full bg-white/[0.06] px-2 py-1 text-xs text-white/65">
                {aiDraft ? '이전 AI 초안' : '정책 템플릿'} · {currentWorkflow?.draftLanguage || 'en'}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-5 text-white/65">
            금액·예약 확정은 자동 생성하지 않습니다. 운영자가 내용을 읽고 발송을 눌러야 고객에게 전송됩니다.
          </p>
        </div>
        <button type="button" onClick={generate} disabled={Boolean(busy) || writing || locked}
          className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg border border-[#7C5CFC]/35 bg-[#7C5CFC]/15 px-3 text-xs font-bold text-[#D9CCFF] disabled:opacity-40 ${FOCUS_RING}`}>
          {busy === 'generate' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {hasDraft ? '답변 초안 다시 만들기' : '답변 초안 만들기'}
        </button>
      </div>

      {written || delivery === 'outcome_unknown' ? (
        <div className="mt-4 space-y-3">
          <div>
            <label htmlFor={subjectId} className="mb-1.5 block text-xs font-bold text-white/60">이메일 제목</label>
            <input id={subjectId} value={text.subject} onChange={event => setSubject(event.target.value)} disabled={frozen}
              className="min-h-[44px] w-full rounded-lg border border-white/10 bg-black/20 px-3 text-sm text-white outline-none focus:border-[#ffc917] focus:ring-2 focus:ring-[#7C5CFC]/25 disabled:opacity-60" />
            <KoreanLine text={text.subject} token={koreanToken} />
          </div>
          <KoreanReply value={text.body} onChange={setBody} onWriting={setWriting} language={currentWorkflow?.draftLanguage} disabled={frozen} token={koreanToken}>
            <label htmlFor={bodyId} className="mb-1.5 block text-xs font-bold text-white/60">고객에게 보낼 내용</label>
            <textarea id={bodyId} value={text.body} onChange={event => setBody(event.target.value)} disabled={frozen}
              rows={7} className="w-full resize-y rounded-lg border border-white/10 bg-black/20 px-3 py-3 text-sm leading-6 text-white outline-none focus:border-[#ffc917] focus:ring-2 focus:ring-[#7C5CFC]/25 disabled:opacity-60" />
          </KoreanReply>

          {guess && <p className="text-xs leading-5 text-white/65">{GUESS}</p>}

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button type="button" onClick={copyDraft} disabled={Boolean(busy) || writing || !(text.subject || text.body)}
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-4 text-xs font-bold text-white/70 disabled:opacity-40 ${FOCUS_RING}`}>
              <Copy className="h-4 w-4" /> 초안 복사
            </button>
            {canSendEmail ? (
              <button type="button" onClick={() => { void sendResponse(); }} disabled={Boolean(busy) || writing || !hasDraft}
                className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-500/20 px-4 text-xs font-bold text-emerald-200 disabled:opacity-40 sm:flex-none ${FOCUS_RING}`}>
                {busy === 'send' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                검토 완료 · 고객 이메일 발송
              </button>
            ) : canMarkManual ? (
              <button type="button" onClick={markManualSent} disabled={Boolean(busy) || delivery === 'sent'}
                className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-amber-500/20 px-4 text-xs font-bold text-amber-200 disabled:opacity-40 sm:flex-none ${FOCUS_RING}`}>
                <CheckCircle2 className="h-4 w-4" /> {email ? '외부 메일·직접 답변 완료' : '전화·WhatsApp 답변 완료'}
              </button>
            ) : null}
            {delivery === 'retryable' && (
              <button type="button" onClick={retry} disabled={Boolean(busy)}
                className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 text-xs font-bold text-amber-200 disabled:opacity-40 ${FOCUS_RING}`}>
                <Mail className="h-4 w-4" /> 지금 안전 재시도
              </button>
            )}
          </div>

          {delivery === 'retryable' && currentWorkflow?.nextDeliveryAttemptAtMs && (
            <p className="text-xs text-amber-200/70">자동 재시도 예정: {formatWhen(currentWorkflow.nextDeliveryAttemptAtMs)}</p>
          )}
          {delivery === 'outcome_unknown' && (
            <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-3">
              <div className="flex gap-2 text-xs leading-5 text-amber-100">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>메일 서버에 전달한 뒤 응답을 잃었습니다. 중복 발송을 막기 위해 자동 재시도하지 않습니다. 보낸편지함에서 먼저 확인하세요.</p>
              </div>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button type="button" onClick={() => resolveOutcome('sent')} disabled={Boolean(busy)}
                  className={`min-h-[44px] flex-1 rounded-lg bg-emerald-500/20 px-3 text-xs font-bold text-emerald-200 disabled:opacity-40 ${FOCUS_RING}`}>실제 발송됨</button>
                <button type="button" onClick={() => resolveOutcome('not_sent')} disabled={Boolean(busy)}
                  className={`min-h-[44px] flex-1 rounded-lg bg-white/[0.07] px-3 text-xs font-bold text-white/70 disabled:opacity-40 ${FOCUS_RING}`}>실제 발송 안 됨</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-4 text-center text-xs text-white/60">
          아직 답변 초안이 없습니다. 자동 워커가 준비하거나 위 버튼으로 바로 만들 수 있습니다.
        </div>
      )}

      {currentWorkflow?.lastDraftErrorCode && currentWorkflow.draftSource !== 'ai' && (
        <p className="mt-3 break-words text-xs text-amber-200/65">AI가 잠시 응답하지 않아 안전 템플릿을 표시했습니다. 코드: {currentWorkflow.lastDraftErrorCode}</p>
      )}
      {notice && (
        <div role={notice.kind === 'error' ? 'alert' : 'status'} aria-live="polite"
          className={`mt-3 rounded-lg px-3 py-2 text-xs ${notice.kind === 'error' ? 'bg-rose-500/10 text-rose-200' : notice.kind === 'warn' ? 'bg-amber-500/10 text-amber-100' : 'bg-emerald-500/10 text-emerald-200'}`}>
          {notice.text}
        </div>
      )}
    </section>
  );
}
