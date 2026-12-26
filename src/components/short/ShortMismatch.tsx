import { useState } from 'react';
import type { PaymentReviewItem, Resolution } from '@/pages/AdminPaymentReviews';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { dayTime, useOpened } from '@/lib/openedRow';
import { ActStep, AllClear, PagedRows, ShortFacts, ShortRow, ShortWarn } from '@/components/short/ShortParts';
import type { Did } from '@/lib/didIt';
import { isGoing } from '@/lib/jobs';

const STEP: Record<Resolution, { name: string; ask: string; label: string; stamp: string; back: boolean; warns: string[] }> = {
  MANUALLY_CONFIRMED: { name: '정상으로 적기', ask: 'PayPal에서 결제가 정상인 것을 보셨나요?', label: '꾹 눌러 정상 확정', stamp: '정상 확정', back: false, warns: ['AI 플랜만 풀려요. 투어와 차터 예약은 만들어지지 않으니 캘린더에서 직접 추가해 주세요.', '한 번 적으면 되돌릴 수 없어요.'] },
  REFUNDED: { name: '환불했다고 적기', ask: 'PayPal에서 환불을 끝내셨나요?', label: '꾹 눌러 환불 기록', stamp: '환불 기록', back: true, warns: ['여기서는 환불이 되지 않아요. PayPal에서 먼저 환불한 뒤 그 사실만 적어 주세요.', '한 번 적으면 되돌릴 수 없어요.'] },
  REJECTED: { name: '반려', ask: '이 주문을 들어주지 않기로 할까요?', label: '꾹 눌러 반려', stamp: '반려', back: true, warns: ['유료 플랜은 계속 잠겨 있어요. 받은 돈은 저절로 돌아가지 않아요. 돌려주시려면 PayPal에서 직접 환불해 주세요.', '한 번 적으면 되돌릴 수 없어요.'] },
};

/** api/_shared/paypal-capture-verify.js 와 paymentGate 가 적는 까닭. 모르는 것은 기록 그대로 보인다. */
const WHY: Record<string, string> = {
  AMOUNT_MISMATCH: '받은 돈이 주문한 돈과 달라요', CURRENCY_MISMATCH: '다른 나라 돈으로 들어왔어요', BAD_AMOUNT_FORMAT: '받은 돈을 읽지 못했어요', NO_CURRENCY: '어느 나라 돈인지 안 적혀 왔어요',
  NO_EXPECTED: '받았어야 할 돈의 기록이 없어요', ORDER_NOT_COMPLETED: 'PayPal 주문이 끝나지 않았어요', CAPTURE_NOT_COMPLETED: 'PayPal 결제가 끝나지 않았어요', NO_CAPTURE_RESPONSE: 'PayPal이 답하지 않았어요',
  NO_CAPTURE_NODE: 'PayPal 답에 결제 내용이 없어요', NO_CAPTURE_ID: 'PayPal 답에 결제 번호가 없어요', PU_CARDINALITY: '주문이 한 건이 아니에요', CAPTURE_CARDINALITY: '결제가 한 번이 아니에요', CAPTURED_AFTER_VOID: '막아 둔 주문인데 돈이 들어왔어요',
};

/** 돈이 어디까지 왔나. 받음, 안 받음(PayPal이 분명히 거절), 처리 중, 모름. 처리 중이나 모름을 "안 받음"이라고 하면 손님께 또 내시라고 하게 된다. */
type Money = 'in' | 'no' | 'soon' | 'unknown';
const moneyOf = (it: PaymentReviewItem): Money => (it.paymentCaptured ? 'in' : ['DECLINED', 'FAILED', 'DENIED', 'VOIDED'].includes(it.captureStatus || '') ? 'no' : it.captureStatus === 'PENDING' ? 'soon' : 'unknown');
const GOT: Record<Money, { word: string; long: string; tone: 'bad' | 'warn' }> = {
  in: { word: '돈 받음', long: '받은 돈', tone: 'bad' }, no: { word: '돈 안 받음', long: '안 들어온 돈', tone: 'warn' }, soon: { word: '처리 중', long: 'PayPal이 처리 중인 돈', tone: 'warn' }, unknown: { word: '받았는지 모름', long: '받았는지 모름', tone: 'bad' },
};

/** 무엇이 어긋났는지 한 줄로. 통화가 같을 때만 얼마 차이인지 말한다. */
function gapOf(it: PaymentReviewItem, money: (minor: number | null, currency: string | null) => string) {
  const state = moneyOf(it);
  if (state !== 'in') return state === 'soon' ? 'PayPal이 아직 처리 중이에요' : state === 'no' ? '돈이 들어오지 않았어요' : '돈을 받았는지 몰라요';
  if (it.expectedCurrency && it.actualCurrency && it.expectedCurrency !== it.actualCurrency) return `통화가 달라요 (${it.expectedCurrency} 대신 ${it.actualCurrency})`;
  if (typeof it.expectedAmountMinor !== 'number' || typeof it.actualAmountMinor !== 'number') return '금액을 확인하지 못했어요';
  if (!it.expectedCurrency || !it.actualCurrency) return '어느 나라 돈인지 몰라 견줄 수 없어요';
  const gap = it.actualAmountMinor - it.expectedAmountMinor;
  return gap === 0 ? '금액은 같아요. 까닭을 봐 주세요' : `${money(Math.abs(gap), it.actualCurrency)} ${gap < 0 ? '덜' : '더'} 받았어요`;
}

/** 금액이 안 맞는 결제 짧게 보기: 여기서는 적기만 한다. 돈이 움직이지 않는다는 말을 접지 않는다. */
export function ShortMismatch({ items, truncated, loading, error, onReload, onCheck, money, onResolve, onGone }: {
  items: PaymentReviewItem[] | null; truncated: boolean; loading: boolean; error: string | null; onReload: () => void; /** 이 주문을 새로 읽었으면 true */ onCheck: (orderID: string) => Promise<boolean>;
  money: (minor: number | null, currency: string | null) => string; onResolve: (orderID: string, resolution: Resolution, note: string) => Promise<Did>; onGone: (orderID: string) => void;
}) {
  const { open: picked, show, done, stamp } = useOpened<PaymentReviewItem>((it) => it.orderID);
  const [step, setStep] = useState<Resolution | null>(null);
  const [note, setNote] = useState('');
  const list = items ? items : [];
  // 새로 읽으면 열린 창도 새 내용이 된다.
  const open = picked && !stamp ? list.find((it) => it.orderID === picked.orderID) || picked : picked;
  /** 다시 읽었더니 목록에 없다. 이미 정리된 것이라 다시 적지 않는다. */
  const gone = open !== null && !stamp && !loading && items !== null && !truncated && !list.some((it) => it.orderID === open.orderID);
  const job = open ? `mismatch:${open.orderID}` : '';
  const look = (it: PaymentReviewItem | null) => { if (isGoing(job)) return; setStep(null); setNote(''); show(it); };
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="금액이 안 맞는 결제" onRefresh={onReload} refreshing={loading} />
      <main className="cs-main">
        {items === null && error && <ShortWarn onRetry={onReload}>목록을 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
        {truncated && <ShortWarn>50건까지만 보여요. 정리한 뒤 다시 읽으면 나머지가 나와요.</ShortWarn>}
        {list.length > 0 && <div className="cs-warns"><p>예약을 확정하지 않은 주문이에요. 손님 돈은 이미 빠져나갔을 수 있어요.</p><p>여기서는 적기만 해요. 환불도 예약도 저절로 되지 않고, 결제 화면의 환불 단추도 이 주문에는 못 써요.</p></div>}
        <PagedRows label="금액이 안 맞는 결제" items={list} rowHeight={88} grow={118} keyOf={(it) => it.orderID} empty={items === null ? (error ? '못 읽었어요.' : '서버에 확인하는 중이에요.') : <AllClear>금액이 안 맞는 결제가 없어요.</AllClear>}
          render={(it) => <ShortRow todo when={dayTime(it.createdAtMs)} title={gapOf(it, money)} sub={[`${moneyOf(it) === 'in' ? '받은 돈' : '적힌 돈'} ${money(it.actualAmountMinor, it.actualCurrency)}`, it.userEmail ? it.userEmail : '손님 모름'].join(', ')} word={GOT[moneyOf(it)].word} tone={GOT[moneyOf(it)].tone} onOpen={() => look(it)} />} />
      </main>
      {open && (
        <Sheet key={open.orderID} title="금액이 안 맞는 결제" onClose={() => look(null)}>
          {!step || stamp || gone ? (
            <>
              <h2 className="cg-sheet-title">{gapOf(open, money)}</h2>
              <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
                <p className="cs-big">{money(open.actualAmountMinor, open.actualCurrency)}<small>{GOT[moneyOf(open)].long}</small></p>
                <hr />
                <ShortFacts rows={[
                  ['받았어야 할 돈', money(open.expectedAmountMinor, open.expectedCurrency)], ['손님', open.userEmail ? open.userEmail : '모름'], ['주문', open.flow === 'cart' ? '장바구니' : '한 건'], ['온 때', dayTime(open.createdAtMs).replace('\n', ' ')],
                  ['주문번호', open.orderID], ['PayPal 결제', open.captureID ? `${open.captureID}${open.captureStatus ? ` (${open.captureStatus})` : ''}` : '없음'], ['까닭', WHY[open.mismatchCode || ''] || '자세한 까닭은 아래 기록에 있어요'], ['기록', [open.mismatchCode, open.mismatchDetail].filter(Boolean).join(', ')],
                ]} />
                {stamp && <Stamp text={stamp.text} tone={stamp.tone} />}
              </div>
              {gone && <div role="status" className="cs-warns"><p>다시 읽어 보니 이미 정리된 주문이에요. 여기서 더 하실 것은 없어요.</p></div>}
              {!stamp && !gone && (
                <>
                  <div className="cs-warns">{moneyOf(open) === 'unknown' && <p>돈이 빠져나갔는지 몰라요. 안 받았다는 뜻이 아니에요.</p>}{moneyOf(open) === 'soon' && <p>PayPal이 아직 처리 중이에요. 손님께 다시 내시라고 하지 마세요. 두 번 낼 수 있어요.</p>}<p>PayPal에서 이 결제를 먼저 보고 골라 주세요. 여기서는 돈이 움직이지 않아요.</p></div>
                  <div className="cs-acts flex-wrap">{(Object.keys(STEP) as Resolution[]).map((key) => <button key={key} type="button" className="cg-button" onClick={() => setStep(key)}>{STEP[key].name}</button>)}</div>
                </>
              )}
              <button type="button" className="cg-button mt-3 w-full" onClick={() => look(null)}>닫기</button>
            </>
          ) : (
            <ActStep job={job} onCheck={() => onCheck(open.orderID)} hold ask={STEP[step].ask} why={`${open.orderID}, ${open.userEmail ? open.userEmail : '손님 모름'}, ${moneyOf(open) === 'in' ? '받은 돈' : '적힌 돈'} ${money(open.actualAmountMinor, open.actualCurrency)}`} warns={STEP[step].warns} label={STEP[step].label} busyText="적는 중" onBack={() => setStep(null)}
              onDo={async () => {
                const did = await onResolve(open.orderID, step, note.trim());
                if (did.ok) { done(open, STEP[step].stamp, STEP[step].back ? 'back' : 'done'); onGone(open.orderID); }
                return did;
              }}>
              <label className="cs-input">왜 그렇게 보셨는지 (안 적어도 돼요)<input value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} /></label>
            </ActStep>
          )}
        </Sheet>
      )}
    </div>
  );
}
