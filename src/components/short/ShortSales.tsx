import { useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import type { DailyEntry, RecentEntry, SalesResponse } from '@/pages/AdminSales';
import { AffiliatePerformance } from '@/components/admin/AffiliatePerformance';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortFacts, ShortNote, ShortRow, ShortTabs } from '@/components/short/ShortParts';
import { booksRateNote, bucketMoney, bucketWon, dueIn, leftOut, wonFirst, type BooksRate } from '@/lib/booksRate';
import { money } from '@/lib/controlGlance';

type Tab = 'daily' | 'product' | 'recent' | 'partner';
const dayName = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
const dollars = (usd: number) => money(usd, 2);
const paid = (row: RecentEntry) => (row.amountUSD === null ? wonFirst(row) : dollars(row.amountUSD));
/** 금액 가운데 만나는 날 받는 몫. */
const balanceFacts = (row: RecentEntry): [string, string][] => (row.balanceKRW ? [[row.dueKRW ? '그중 만나는 날 받을 잔금' : '그중 현장에서 받은 잔금', `${row.balanceKRW.toLocaleString('ko-KR')}원`]] : []);
const STATUS: Record<string, string> = { confirmed: '확정', cancelled: '취소', completed: '운행종료',  CONFIRMED: '확정', CANCELED: '취소', CANCELLED: '취소', REFUNDED: '환불' };

/** 날마다 막대. 손가락을 대면 그날 금액이 위 줄에 나온다. */
function Chart({ daily, rate, period }: { daily: DailyEntry[]; rate: BooksRate; period: ReactNode }) {
  const [picked, setPicked] = useState<number | null>(null);
  const at = picked !== null && picked < daily.length ? daily[picked] : null;
  const total = daily.reduce((sum, day) => sum + day.usd, 0);
  const count = daily.reduce((sum, day) => sum + day.count, 0);
  const add = (key: 'unknown' | 'wonKRW' | 'dueKRW') => daily.reduce((sum, day) => sum + (day[key] || 0), 0);
  const seen = at ? at : { usd: total, count, unknown: add('unknown'), wonKRW: add('wonKRW'), dueKRW: add('dueKRW') };
  const top = Math.max(1, ...daily.map((day) => day.usd));
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width) setPicked(Math.min(daily.length - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * daily.length))));
  };
  const move = (step: number) => setPicked((now) => Math.min(daily.length - 1, Math.max(0, (now === null ? daily.length - (step < 0 ? 0 : 1) : now) + step)));
  return (
    <div className="cs-chart">
      <div className="cs-bar">
        <p className="min-w-0 text-[15px] font-semibold text-white" aria-live="polite">{at ? dayName(at.date) : '모두'} {bucketMoney(seen, dollars)}
          <span className="block text-[13px] font-normal text-slate-400">{[`예약 ${seen.count}건`, leftOut(seen.unknown), !at && bucketWon(seen, rate) ? `참고 ${bucketWon(seen, rate)}` : '', at ? dueIn(seen.dueKRW) : ''].filter(Boolean).join(' · ')}</span></p>
        {period}
      </div>
      <div className="cs-bars mt-2" role="slider" tabIndex={0} aria-label="날짜 고르기" aria-valuemin={1} aria-valuemax={daily.length} aria-valuenow={picked === null ? daily.length : picked + 1}
        aria-valuetext={[`${at ? dayName(at.date) : '모두'} ${bucketMoney(seen, dollars)}`, `예약 ${seen.count}건`, leftOut(seen.unknown)].filter(Boolean).join(', ')}
        onPointerDown={pick} onPointerMove={(event) => { if (event.pointerType === 'mouse' || event.buttons > 0) pick(event); }} onPointerLeave={(event) => { if (event.pointerType === 'mouse') setPicked(null); }} onBlur={() => setPicked(null)}
        onKeyDown={(event) => { const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]; if (step) { event.preventDefault(); move(step); } }}>
        {daily.map((day, i) => <span key={day.date} className="cg-day">{day.usd > 0 && <b className={i === picked ? 'is-picked' : i === daily.length - 1 ? 'is-today' : ''} style={{ height: `${Math.max(3, (day.usd / top) * 100)}%` }} />}</span>)}
      </div>
      {daily.length > 0 && <div className="cs-ends border-t border-white/20 pt-1"><span>{dayName(daily[0].date)}</span><span>오늘</span></div>}
    </div>
  );
}

export function ShortSales({ data, labels, period, days, late }: {
  data: SalesResponse; labels: [string, string, string, string]; period: ReactNode; days: number;
  /** 고른 기간을 아직 못 읽었다. 앞 기간의 금액을 새 기간 아래에 두지 않는다. */
  late?: 'reading' | 'failed';
}) {
  const [tab, setTab] = useState<Tab>('daily');
  const [open, setOpen] = useState<RecentEntry | null>(null);
  const rate = data.exchangeRate;
  const kpis = [data.kpi.today, data.kpi.week, data.kpi.month, data.kpi.ytd];
  const products = Object.entries(data.byProduct).sort((a, b) => b[1].usd - a[1].usd);
  const sum = products.reduce((all, [, bucket]) => all + bucket.usd, 0);
  const most = Math.max(1, ...products.map(([, bucket]) => bucket.usd));
  const out = data.excluded;
  const left = out ? [out.adminBypass > 0 ? `본인 시험 결제 ${out.adminBypass}건` : '', out.canceled > 0 ? `취소 ${out.canceled}건` : ''].filter(Boolean).join(', ') : '';
  return (
    <>
      <div className="cs-four">
        {kpis.map((bucket, i) => <div key={labels[i]}><span>{labels[i]} · {bucket.count.toLocaleString()}건</span><b>{bucketMoney(bucket, dollars)}</b><span className={bucket.unknown ? '!text-amber-200' : ''}>{leftOut(bucket.unknown) || bucketWon(bucket, rate)}</span></div>)}
      </div>
      {dueIn(data.kpi.month.dueKRW) && <p className="pt-2 text-[13px] leading-5 text-slate-300">이번 달 매출: {dueIn(data.kpi.month.dueKRW)}</p>}
      <ShortTabs label="매출 보기" value={tab} onChange={setTab} tabs={[
        { key: 'daily', label: '날마다', count: late ? null : `${data.daily.reduce((all, day) => all + day.count, 0)}건` }, { key: 'product', label: '상품별', count: `${products.length}개` },
        { key: 'recent', label: '최근 예약', count: `${data.recent.length}건` }, { key: 'partner', label: '제휴', count: '보기' },
      ]} />
      {tab === 'daily' && (late
        ? <><div className="cs-bar justify-end">{period}</div><div className="cs-empty">{late === 'failed' ? <>최근 {days}일 매출을 못 읽었어요.<br />0원이라는 뜻이 아니에요.</> : `최근 ${days}일 매출을 읽는 중이에요.`}</div></>
        : <Chart daily={data.daily} rate={rate} period={period} />)}
      {tab === 'product' && (
        <PagedRows label="이번 달 상품별 매출" items={products} keyOf={([name]) => name} rowHeight={54} empty="이번 달에는 아직 팔린 상품이 없어요." render={([name, bucket]) => (
          <div className="cs-share"><span><strong>{name}</strong><span className="shrink-0 tabular-nums">{bucketMoney(bucket, dollars)} · {bucket.count}건 · {bucket.unknown ? leftOut(bucket.unknown) : `${sum > 0 ? Math.round((bucket.usd / sum) * 100) : 0}%`}</span></span><i style={{ width: `${(bucket.usd / most) * 100}%` }} /></div>
        )} />
      )}
      {tab === 'recent' && (
        <PagedRows label="최근 예약" items={data.recent} keyOf={(row) => row.bookingRef} empty="아직 예약이 없어요." render={(row) => (
          <ShortRow when={row.tourDate ? `${Number(row.tourDate.slice(5, 7))}/${Number(row.tourDate.slice(8, 10))}` : '날짜\n없음'} title={row.productLabel ? row.productLabel : row.productType} sub={`손님 ${row.paxCount}명`}
            value={paid(row)} word={STATUS[row.status] ? STATUS[row.status] : row.status} tone={row.status.toUpperCase() === 'CONFIRMED' ? 'plain' : 'quiet'} onOpen={() => setOpen(row)} />
        )} />
      )}
      {tab === 'partner' && <AffiliatePerformance days={days} short />}
      <div className="cs-bar border-t border-white/[0.09]">
        <ShortNote title="매출을 세는 법" label={left ? `${left}은 뺐어요` : '세는 법'}>
          <p>취소를 뺀 예약 기준입니다.{left ? ` ${left}은 매출에서 뺐어요.` : ''} 전체 예약(취소 포함)은 {data.totalBookings.toLocaleString()}건입니다.</p>
          <p>보증금만 먼저 받은 예약은 만나는 날 받을 잔금까지 더한 예약 값으로 셉니다. 원화는 1달러 1,350원으로 바꿔 더합니다.</p>
          <p>금액이 안 적힌 예약(달력에서 금액 없이 넣은 예약, 원화로만 적힌 예약)은 건수에는 넣고 금액에서는 뺍니다.</p>
          <p>{booksRateNote(rate, data.exchangeRateAt)}. 결제하거나 정산하는 금액이 아닙니다.</p>
        </ShortNote>
        {(tab === 'partner') && period}
      </div>
      {open && (
        <ReadSheet title={open.productLabel ? open.productLabel : open.productType} onClose={() => setOpen(null)}>
          <ShortFacts rows={[['이용일', open.tourDate], ['인원', `${open.paxCount}명`], ['금액', paid(open)], ...balanceFacts(open), ['상태', STATUS[open.status] ? STATUS[open.status] : open.status], ['손님', open.customerEmail], ['예약번호', open.bookingRef]]} />
        </ReadSheet>
      )}
    </>
  );
}
