import { useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import type { BookingRow } from '@/components/admin/ProfitSettlement';
import { StaleNote } from '@/components/admin/StaleNote';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortFacts, ShortNote, ShortRow, ShortTabs, ShortWarn } from '@/components/short/ShortParts';
import { money, productName } from '@/lib/controlGlance';
import { AMOUNT_UNKNOWN } from '@/lib/booksRate';
import { needsRate, paidUnknown, type CostRow } from '@/lib/profitSettlement';
import type { LiveState } from '@/lib/watchFresh';

type Row = BookingRow & CostRow & { revenueKRW: number; netProfit: number; margin: number };
const won = (n: number) => `₩${Math.round(n).toLocaleString('ko-KR')}`;
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}₩${Math.abs(Math.round(n)).toLocaleString('ko-KR')}`;
const COSTS: [keyof CostRow, string][] = [['overtimeKRW', '손님께 더 받은 추가 요금'], ['driverFee', '기사비'], ['fuelCost', '유류'], ['tollCost', '톨비'], ['parkingCost', '주차'], ['mealCost', '식비'], ['otherCost', '기타']];
const known = (state: LiveState, value: string) => (state === 'live' ? value : state === 'failed' ? '확인 실패' : '확인 중');

const RATE = '환율 필요';

/** 정산 짧게 보기: 네 숫자는 늘 보이고, 예약은 한 줄씩. 비용을 고치는 칸은 그 예약의 창에서만 열린다. */
export function ShortProfit({ month, onMonth, loading, rows, bookingState, costState, allState, problem, onRetry, unknownNote, noneKnown, leftWord, totals, rate, rateWord, wonUnknown, askRate, onRate, exportButton, editing }: {
  month: string; onMonth: (step: number) => void; loading: boolean; rows: Row[]; bookingState: LiveState; costState: LiveState; allState: LiveState; problem: string | null; onRetry: () => void;
  /** 받은 돈이 안 적혀 순이익에서 뺀 예약이 있다는 말 */ unknownNote: string | null; /** 받은 돈을 아는 예약이 하나도 없다 */ noneKnown: boolean; /** ' (2건 뺌)' 또는 빈 글 */ leftWord: string;
  totals: { revenue: number; cost: number; profit: number; margin: number }; /** 실제로 받은 환율. 0 = 모름 */ rate: number; rateWord: string;
  /** 환율이 없어 원화로 셀 수 없는 예약이 있다. 0원이나 지어낸 값을 보이지 않는다. */ wonUnknown: boolean; /** 직접 적어 주셔야 한다 */ askRate: boolean; onRate: (rate: number) => void; exportButton: ReactNode;
  editing: { /** 센 값이 아니라 저장된 값. 고치는 칸은 이것을 쓴다. */ saved: (id: string) => CostRow; id: string | null; draft: Partial<CostRow>; saving: boolean; start: (id: string) => void; change: (key: keyof CostRow, before: number, value: number) => void; save: (id: string) => Promise<void>; stop: () => void };
}) {
  const [tab, setTab] = useState<'rows' | 'costs'>('rows');
  const [openId, setOpenId] = useState<string | null>(null);
  const open = rows.find((row) => row.bookingId === openId);
  const sums = COSTS.map(([key, name]) => ({ key, name, sum: rows.reduce((all, row) => all + row[key], 0) }));
  const most = Math.max(1, ...sums.map((item) => item.sum));
  const blind = (row: Row) => !(rate > 0) && needsRate(row);
  /** 원화 대신 보일 말. 없으면 원화로 보인다. */
  const instead = (row: Row) => (paidUnknown(row) ? AMOUNT_UNKNOWN : blind(row) ? RATE : '');
  /** 비용을 하나도 안 적은 예약은 마진 100% 로 보인다. 진짜 남은 돈으로 읽히지 않게 적는다. */
  const noCost = (row: Row) => COSTS.every(([key]) => key === 'overtimeKRW' || row[key] === 0); // 손님께 더 받은 돈은 비용이 아니다
  const unpaid = costState === 'live' ? rows.filter(noCost).length : 0;
  const close = () => { setOpenId(null); editing.stop(); };
  return (
    <>
      <div className="cs-bar">
        <div className="-ml-3 flex items-center">
          <button type="button" aria-label="지난달" className="grid h-11 w-11 place-items-center" onClick={() => onMonth(-1)}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
          <span className="text-[16px] font-bold text-white">{Number(month.slice(0, 4))}년 {Number(month.slice(5, 7))}월{loading && <Loader2 className="ml-1 inline h-4 w-4 animate-spin" aria-label="읽는 중" />}</span>
          <button type="button" aria-label="다음 달" className="grid h-11 w-11 place-items-center" onClick={() => onMonth(1)}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
        </div>
        {exportButton}
      </div>
      {problem && <ShortWarn onRetry={onRetry}>{problem}</ShortWarn>}
      {askRate && <ShortWarn>환율을 못 받아서 원화로 못 센 예약이 있어요. 맨 아래 환율을 눌러 적어 주세요.</ShortWarn>}
      {unknownNote && <ShortWarn>{unknownNote}</ShortWarn>}
      <StaleNote state={problem ? 'failed' : bookingState} hasOld={!loading} />
      <div className="cs-four border-t border-white/[0.12]">
        <div><span>매출</span><b>{noneKnown && !totals.revenue ? AMOUNT_UNKNOWN : wonUnknown ? RATE : known(bookingState, won(totals.revenue))}</b></div>
        <div><span>비용{unpaid > 0 && <em className="not-italic text-amber-200"> ({unpaid}건 안 적음)</em>}</span><b>{known(allState, won(totals.cost))}</b></div>
        <div><span>순이익{leftWord && <em className="not-italic text-amber-200">{leftWord}</em>}</span><b className={!wonUnknown && !noneKnown && allState === 'live' && totals.profit < 0 ? 'is-minus' : ''}>{noneKnown ? AMOUNT_UNKNOWN : wonUnknown ? RATE : known(allState, signed(totals.profit))}</b></div>
        <div><span>평균 마진{leftWord && <em className="not-italic text-amber-200">{leftWord}</em>}</span><b>{noneKnown ? AMOUNT_UNKNOWN : wonUnknown ? RATE : known(allState, `${totals.margin}%`)}</b></div>
      </div>
      <ShortTabs label="정산 보기" value={tab} onChange={setTab} tabs={[{ key: 'rows', label: `예약 ${known(bookingState, `${rows.length}건`)}` }, { key: 'costs', label: '비용 합계' }]} />
      {tab === 'rows' && (
        <PagedRows label="이달 예약" items={rows} keyOf={(row) => row.bookingId} empty={costState === 'failed' ? '비용을 못 읽었어요. 취소한 예약에 적은 비용이 있을 수 있어요.' : bookingState === 'live' ? `${Number(month.slice(5, 7))}월에는 예약이 없어요.` : bookingState === 'failed' ? '못 읽었어요.' : '예약을 확인하는 중이에요.'} render={(row) => (
          <ShortRow when={row.date ? `${Number(row.date.slice(5, 7))}/${Number(row.date.slice(8, 10))}` : '날짜\n없음'} title={productName(row.tourName)} sub={row.closed ? `${row.customer} · 취소·환불, 비용만` : `${row.customer} · ${row.dueKRW > 0 ? '잔금까지' : '받은 돈'} ${paidUnknown(row) ? '모름' : blind(row) ? money(row.tourPriceUSD, 2) : won(row.revenueKRW)}`}
            value={instead(row) || known(costState, signed(row.netProfit))} word={costState !== 'live' ? undefined : noCost(row) ? '비용 안 적음' : instead(row) ? undefined : `마진 ${row.margin}%`} tone={noCost(row) || paidUnknown(row) ? 'warn' : row.margin >= 20 ? 'quiet' : 'bad'} onOpen={() => setOpenId(row.bookingId)} />
        )} />
      )}
      {tab === 'costs' && (
        <PagedRows label="비용 합계" items={sums} keyOf={(item) => item.key} rowHeight={48} empty="" render={(item) => (
          <div className="cs-share"><span><strong>{item.name}</strong><span className="shrink-0 tabular-nums">{known(allState, won(item.sum))}</span></span><i style={{ width: allState === 'live' ? `${(item.sum / most) * 100}%` : 0 }} /></div>
        )} />
      )}
      <div className="cs-bar border-t border-white/[0.09]">
        <ShortNote title="환율과 계산" label={rateWord}>
          <p>결제한 날의 원화 금액이나 환율이 적혀 있으면 그것을 쓰고, 없는 옛 예약에만 아래 환율을 씁니다.</p>
          <label className="mt-3 flex min-h-[44px] items-center justify-between gap-3"><span>1달러에 몇 원</span><input type="number" inputMode="numeric" className="cs-field" value={rate || ''} onChange={(event) => onRate(Number(event.target.value))} /></label>
          <p>매출과 비용에는 적어 둔 돈이 모두 들어갑니다. 만나는 날 받을 잔금도 매출에 들어갑니다. 받은 돈이 안 적힌 예약은 얼마 남았는지 알 수 없어 순이익과 마진에서만 뺍니다.</p>
          <p>회계 엑셀은 세무사께 드리는 자료입니다. 거래한 날 환율로 만들고, 비용을 확인하지 못한 동안은 만들 수 없습니다.</p>
        </ShortNote>
      </div>
      {open && (
        <ReadSheet title={productName(open.tourName)} onClose={close}>
          {open.closed && <p className="pb-3 text-sm font-semibold text-amber-200">취소·환불: 매출 0원, 적어 둔 비용만</p>}
          <ShortFacts rows={editing.id === open.bookingId ? [['손님', `${open.customer} · ${open.date}`]] : [['이용일', open.date], ['손님', open.customer], ['예약번호', open.bookingId], ['먼저 받은 돈', paidUnknown(open) ? '안 적혀 있어요' : blind(open) ? money(open.tourPriceUSD, 2) : open.wonOnly || open.tourPriceUSD === 0 ? won(open.revenueKRW - open.balanceKRW) : `${won(open.revenueKRW - open.balanceKRW)} (${money(open.tourPriceUSD, 2)})`], ...(open.balanceKRW > 0 ? [[open.dueKRW > 0 ? '만나는 날 받을 잔금' : '현장에서 받은 잔금', won(open.balanceKRW)] as [string, string]] : []), ['순이익', instead(open) || known(costState, noCost(open) ? `${signed(open.netProfit)} (비용 안 적음)` : `${signed(open.netProfit)} · 마진 ${open.margin}%`)]]} />
          {editing.id === open.bookingId ? (
            <form onSubmit={(event) => { event.preventDefault(); void editing.save(open.bookingId); }}>
              {COSTS.map(([key, name]) => (
                <label key={key} className="flex min-h-[48px] items-center justify-between gap-3 border-t border-white/[0.07] text-[14px] text-slate-300">
                  <span>{name}</span>
                  <input type="number" inputMode="numeric" className="cs-field" value={editing.draft[key] === undefined ? editing.saved(open.bookingId)[key] : editing.draft[key]} onChange={(event) => editing.change(key, editing.saved(open.bookingId)[key], Number(event.target.value))} />
                </label>
              ))}
              <button type="submit" className="cg-button is-filled mt-3 w-full" disabled={editing.saving}>{editing.saving ? '저장하는 중' : '비용 저장'}</button>
            </form>
          ) : (
            <>
              <ShortFacts rows={costState !== 'live' ? [['비용', known(costState, '')]] : COSTS.some(([key]) => open[key] !== 0) ? COSTS.filter(([key]) => open[key] !== 0).map(([key, name]) => [name, won(open[key])]) : [['비용', '적은 비용이 없어요']]} />
              <button type="button" className="cg-button is-filled mt-3 w-full" disabled={costState !== 'live'} onClick={() => editing.start(open.bookingId)}>비용 고치기</button>
            </>
          )}
        </ReadSheet>
      )}
    </>
  );
}
