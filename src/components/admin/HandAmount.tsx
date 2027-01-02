import { useEffect, useState } from 'react';
import { kstDatePlusDays } from '@/lib/bookingDateChange';
import { amountLines, BALANCE_STATES, editHandAmount, handAmountForm, handTotalKRW, PAID_METHODS, readHandAmount, receiptHint } from '../../../api/_shared/hand-amount.js';

/** 손으로 넣은 예약의 금액 칸 (2027-01-02). 예약 추가 창과 예약 카드의 '금액 적기'가 같이 쓴다. 저장할 모양은 hand-amount.js 가 정한다. */
export interface HandAmountForm { received: string; currency: string; method: string; paidReceipt: boolean; balance: string; state: string; paidOn: string; receipt: boolean; receiptUnknown: boolean; cleared: boolean }

const LABEL = 'mb-1 block text-sm font-medium text-gray-400';
const BOX = 'min-h-[44px] w-full min-w-0 rounded-lg border border-white/[0.08] bg-[#111318] p-3 text-white focus:border-violet-300 focus:outline-none';

/** 적은 것이 맞으면 전체가 얼마쯤인지, 비었으면 어떻게 보이는지 말한다. 틀린 말은 누를 때 한다. */
function hintOf(form: HandAmountForm): string {
  const read = readHandAmount(form, 0);
  if (!read.ok) return read.error;
  const total = handTotalKRW(read.data);
  return total === null ? '안 적으면 매출에 "금액 모름"으로 나와요.' : `이 예약 전체 약 ${total.toLocaleString('ko-KR')}원이 매출에 들어가요.`;
}

function ReceiptCheck({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="mt-1 flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-slate-100">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 rounded border-white/15 bg-gray-800 accent-violet-400" />
      {label}
    </label>
  );
}

/** tourDate 를 주면 잔금이 지금 어떤지도 적는다(이미 넣은 예약). 잔금 받은 날은 투어 날로 먼저 적어 두고 고칠 수 있다. */
export function HandAmountFields({ id, form, onChange, tourDate }: { id: string; form: HandAmountForm; onChange: (form: HandAmountForm) => void; tourDate?: string }) {
  const today = kstDatePlusDays(0);
  const edit = (patch: Partial<HandAmountForm>) => onChange(editHandAmount(form, patch, tourDate && tourDate < today ? tourDate : today));
  const hint = receiptHint(form);
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${id}-received`} className={LABEL}>먼저 받은 돈 (선택)</label>
        <div className="flex gap-2">
          <input id={`${id}-received`} type="text" inputMode="decimal" autoComplete="off" placeholder={form.currency === 'KRW' ? '예: 100000' : '예: 50.25'} value={form.received} onChange={(e) => edit({ received: e.target.value })} className={BOX} />
          <select aria-label="먼저 받은 돈의 종류" value={form.currency} onChange={(e) => edit({ currency: e.target.value })} className={`${BOX} !w-24 shrink-0`}>
            <option value="USD">달러</option>
            <option value="KRW">원</option>
          </select>
        </div>
      </div>
      {form.received.trim() && form.received.trim() !== '0' && (
        <div>
          <label htmlFor={`${id}-method`} className={LABEL}>어떻게 받았나요</label>
          <select id={`${id}-method`} value={form.method} onChange={(e) => edit({ method: e.target.value })} className={BOX}>
            <option value="">안 적음</option>
            {PAID_METHODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          {(form.method === 'bank' || form.method === 'cash') && <ReceiptCheck label="먼저 받은 돈의 현금영수증 끊었어요" checked={form.paidReceipt} onChange={(paidReceipt) => edit({ paidReceipt })} />}
        </div>
      )}
      <div>
        <label htmlFor={`${id}-balance`} className={LABEL}>만나는 날 받을 잔금 (원, 선택)</label>
        <input id={`${id}-balance`} type="text" inputMode="numeric" autoComplete="off" placeholder="없으면 비워 두세요" value={form.balance} onChange={(e) => edit({ balance: e.target.value })} className={BOX} />
      </div>
      {tourDate && form.balance.trim() && (
        <div>
          <label htmlFor={`${id}-state`} className={LABEL}>잔금은 지금</label>
          <select id={`${id}-state`} value={form.state} onChange={(e) => edit({ state: e.target.value })} className={BOX}>
            {BALANCE_STATES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          {(form.state === 'card' || form.state === 'cash') && (
            <div className="mt-3">
              <label htmlFor={`${id}-paid-on`} className={LABEL}>잔금 받은 날</label>
              <input id={`${id}-paid-on`} type="date" max={today} value={form.paidOn} onChange={(e) => edit({ paidOn: e.target.value })} className={BOX} />
            </div>
          )}
          {form.state === 'cash' && <ReceiptCheck label="잔금 현금영수증 끊었어요" checked={form.receipt} onChange={(receipt) => edit({ receipt })} />}
        </div>
      )}
      {form.cleared && <p role="status" className="text-[13px] leading-5 text-amber-200">금액이나 받은 방법이 바뀌어서 현금영수증 체크를 지웠어요. 바뀐 금액으로 끊었으면 다시 체크해 주세요.</p>}
      {hint && <p className="text-[13px] leading-5 text-amber-200">{hint}</p>}
      <p className="text-[13px] leading-5 text-slate-300">{hintOf(form)} 여러 날 예약이면 이 날 몫만 적어요.</p>
    </div>
  );
}

/** 폰 자판이 화면 아래를 가린 높이. 자판이 없으면 0. */
function useKeyboardGap(): number {
  const [gap, setGap] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return undefined;
    const measure = () => setGap(view.scale > 1.05 ? 0 : Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)));
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => { view.removeEventListener('resize', measure); view.removeEventListener('scroll', measure); };
  }, []);
  return gap;
}

/**
 * 예약 카드 안에서 금액을 적고 고친다. onSave 가 true 를 돌려주면 닫는다.
 * 연 때의 금액(base)을 기억한다. 열어 둔 사이 다른 기기에서 "잔금 받음"을 적었으면 그것을 덮지 않고 알린다 (2027-01-02 검수).
 */
export function HandAmountEditor({ id, tourDate, booking, locked, onSave }: { id: string; tourDate: string; booking: Record<string, unknown>; locked: boolean; onSave: (data: Record<string, unknown>, base: Record<string, unknown>) => Promise<boolean> }) {
  const [form, setForm] = useState<HandAmountForm | null>(null);
  const [base, setBase] = useState(booking);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const gap = useKeyboardGap();
  const known = handTotalKRW(booking) !== null;
  const open = () => { setError(''); setBase(booking); setForm(handAmountForm(booking)); };
  if (!form) {
    return <button type="button" disabled={locked} onClick={open} className="min-h-[44px] w-full rounded-lg border border-white/15 px-3 py-2 text-sm font-medium text-slate-100 hover:bg-white/[0.06] disabled:opacity-40">{known ? '금액 고치기' : '금액 적기'}</button>;
  }
  const moved = !saving && JSON.stringify(booking) !== JSON.stringify(base);
  const save = async () => {
    if (moved) return;
    const read = readHandAmount(form, Date.now(), Number(base.balancePaidAtMs) || null);
    if (!read.ok || !read.data) { setError(read.error); return; }
    setError('');
    setSaving(true);
    const done = await onSave(read.data, base);
    setSaving(false);
    if (done) setForm(null);
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }} className="rounded-lg border border-white/[0.12] p-3">
      <HandAmountFields id={`edit-${id}`} form={form} onChange={setForm} tourDate={tourDate} />
      {/* 알림과 단추는 자판 바로 위에 붙어 있다. 자판 뒤에 가려 왜 저장이 안 되는지 모르던 것 (2027-01-02 가상 폰) */}
      <div className="sticky z-10 -mx-3 -mb-3 rounded-b-lg bg-[#1f232c] px-3 pb-3" style={{ bottom: gap }}>
      {moved && (
        <div role="alert" className="mt-2 rounded-lg border border-amber-300/40 p-3 text-[13px] leading-5 text-amber-100">
          <p>열어 둔 사이 다른 곳에서 금액이 바뀌었어요. 그것을 지우지 않게 저장을 막았어요.</p>
          <p className="font-semibold">지금 값: {amountLines(booking).join(', ') || '금액 모름'}</p>
          <button type="button" onClick={open} className="mt-2 min-h-[44px] w-full rounded-lg border border-amber-300/40 px-3 text-sm font-semibold hover:bg-white/[0.06]">지금 값으로 다시 열기</button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-[13px] leading-5 text-rose-200">{error}</p>}
      <div className="flex gap-2 pt-3">
        <button type="button" disabled={saving} onClick={() => setForm(null)} className="min-h-[44px] flex-1 rounded-lg bg-gray-800 px-3 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-40">그만두기</button>
        <button type="submit" disabled={saving || locked || moved} className="min-h-[44px] flex-1 rounded-lg bg-violet-500 px-3 text-sm font-bold text-white hover:bg-violet-400 disabled:opacity-40">{saving ? '저장하는 중' : '금액 저장'}</button>
      </div>
      </div>
    </form>
  );
}
