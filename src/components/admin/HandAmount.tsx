import { useState } from 'react';
import { BALANCE_STATES, handAmountForm, handTotalKRW, needsCashReceipt, readHandAmount } from '../../../api/_shared/hand-amount.js';

/** 손으로 넣은 예약의 금액 칸 (2027-01-02). 예약 추가 창과 예약 카드의 '금액 적기'가 같이 쓴다. 저장할 모양은 hand-amount.js 가 정한다. */
export interface HandAmountForm { received: string; currency: string; balance: string; state: string }

const LABEL = 'mb-1 block text-sm font-medium text-gray-400';
const BOX = 'min-h-[44px] w-full min-w-0 rounded-lg border border-white/[0.08] bg-[#111318] p-3 text-white focus:border-violet-300 focus:outline-none';

/** 적은 것이 맞으면 전체가 얼마쯤인지, 비었으면 어떻게 보이는지 말한다. 틀린 말은 누를 때 한다. */
function hintOf(form: HandAmountForm): string {
  const read = readHandAmount(form, 0);
  if (!read.ok) return read.error;
  const total = handTotalKRW(read.data);
  return total === null ? '안 적으면 매출에 "금액 모름"으로 나와요.' : `이 예약 전체 약 ${total.toLocaleString('ko-KR')}원이 매출에 들어가요.`;
}

export function HandAmountFields({ id, form, onChange, withState }: { id: string; form: HandAmountForm; onChange: (form: HandAmountForm) => void; withState?: boolean }) {
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${id}-received`} className={LABEL}>먼저 받은 돈 (선택)</label>
        <div className="flex gap-2">
          <input id={`${id}-received`} type="text" inputMode="decimal" autoComplete="off" placeholder={form.currency === 'KRW' ? '예: 100000' : '예: 50.25'} value={form.received} onChange={(e) => onChange({ ...form, received: e.target.value })} className={BOX} />
          <select aria-label="먼저 받은 돈의 종류" value={form.currency} onChange={(e) => onChange({ ...form, currency: e.target.value })} className={`${BOX} !w-24 shrink-0`}>
            <option value="USD">달러</option>
            <option value="KRW">원</option>
          </select>
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-balance`} className={LABEL}>만나는 날 받을 잔금 (원, 선택)</label>
        <input id={`${id}-balance`} type="text" inputMode="numeric" autoComplete="off" placeholder="없으면 비워 두세요" value={form.balance} onChange={(e) => onChange({ ...form, balance: e.target.value })} className={BOX} />
      </div>
      {withState && form.balance.trim() && (
        <div>
          <label htmlFor={`${id}-state`} className={LABEL}>잔금은 지금</label>
          <select id={`${id}-state`} value={form.state} onChange={(e) => onChange({ ...form, state: e.target.value })} className={BOX}>
            {BALANCE_STATES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          {needsCashReceipt(form) && <p className="mt-1 text-[13px] leading-5 text-amber-200">10만 원 이상 현금이라 현금영수증을 5일 안에 끊어야 해요.</p>}
        </div>
      )}
      <p className="text-[13px] leading-5 text-slate-300">{hintOf(form)} 여러 날 예약이면 이 날 몫만 적어요.</p>
    </div>
  );
}

/** 예약 카드 안에서 금액을 적고 고친다. onSave 가 true 를 돌려주면 닫는다. */
export function HandAmountEditor({ id, booking, locked, onSave }: { id: string; booking: Record<string, unknown>; locked: boolean; onSave: (data: Record<string, unknown>) => Promise<boolean> }) {
  const [form, setForm] = useState<HandAmountForm | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const known = handTotalKRW(booking) !== null;
  if (!form) {
    return <button type="button" disabled={locked} onClick={() => { setError(''); setForm(handAmountForm(booking)); }} className="min-h-[44px] w-full rounded-lg border border-white/15 px-3 py-2 text-sm font-medium text-slate-100 hover:bg-white/[0.06] disabled:opacity-40">{known ? '금액 고치기' : '금액 적기'}</button>;
  }
  const save = async () => {
    const read = readHandAmount(form, Date.now(), Number(booking.balancePaidAtMs) || null);
    if (!read.ok || !read.data) { setError(read.error); return; }
    setError('');
    setSaving(true);
    const done = await onSave(read.data);
    setSaving(false);
    if (done) setForm(null);
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }} className="rounded-lg border border-white/[0.12] p-3">
      <HandAmountFields id={`edit-${id}`} form={form} onChange={setForm} withState />
      {error && <p role="alert" className="mt-2 text-[13px] leading-5 text-rose-200">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={saving} onClick={() => setForm(null)} className="min-h-[44px] flex-1 rounded-lg bg-gray-800 px-3 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-40">그만두기</button>
        <button type="submit" disabled={saving || locked} className="min-h-[44px] flex-1 rounded-lg bg-violet-500 px-3 text-sm font-bold text-white hover:bg-violet-400 disabled:opacity-40">{saving ? '저장하는 중' : '금액 저장'}</button>
      </div>
    </form>
  );
}
