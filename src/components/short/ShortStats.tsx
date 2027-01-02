import { useState } from 'react';
import type { KpiCard, MonthBucket, ShareSlice, TourCount } from '@/pages/AdminAnalytics';
import { PagedRows, ShortNote, ShortTabs } from '@/components/short/ShortParts';
import { bucketMoney, leftOut } from '@/lib/booksRate';
import { money } from '@/lib/controlGlance';

/** 통계 짧게 보기: 이번 달 네 숫자는 늘 보이고, 달마다와 상품은 갈래로. */
export function ShortStats({ kpis, live, unknown, months, tours, shares, rate, rateChecked, empty }: {
  kpis: KpiCard[]; live: boolean; unknown: string; months: MonthBucket[]; tours: TourCount[]; shares: ShareSlice[]; rate: number | null; rateChecked: boolean; empty: boolean;
}) {
  const [tab, setTab] = useState<'months' | 'tours' | 'shares'>('months');
  const [picked, setPicked] = useState(months.length - 1);
  const top = Math.max(1, ...months.map((month) => month.count));
  const at = months[Math.min(picked, months.length - 1)];
  const most = Math.max(1, ...tours.map((tour) => tour.count));
  const none = live ? '이번 달에는 아직 예약이 없어요.' : unknown;
  return (
    <>
      <div className="cs-four">
        {['이번 달 매출', '이번 달 예약', 'AI 플래너 비율', '예약 한 건 평균'].map((name, i) => {
          const kpi = kpis[i];
          return <div key={name}><span>{name}</span><b>{live ? kpi.value : unknown}</b><span className={!live || (!kpi.left && kpi.isUp === null) ? '' : kpi.left ? '!text-amber-200' : kpi.isUp ? '!text-emerald-300' : '!text-rose-300'}>{live ? kpi.left || kpi.trend : ''}</span></div>;
        })}
      </div>
      <ShortTabs label="통계 보기" value={tab} onChange={setTab} tabs={[
        { key: 'months', label: '달마다', count: live ? `${months.reduce((all, month) => all + month.count, 0)}건` : null }, { key: 'tours', label: '많이 팔린 것', count: live ? `${tours.length}개` : null },
        { key: 'shares', label: '종류', count: live ? `${shares.length}가지` : null },
      ]} />
      {tab === 'months' && (!live || empty ? <div className="cs-empty">{live ? '지난 8개월과 앞으로의 예약이 아직 없어요.' : unknown}</div> : (
        <div className="cs-chart">
          <p className="cs-bar text-[15px] font-semibold text-white" aria-live="polite">{Number(at.ymKey.slice(0, 4))}년 {at.monthLabel} {at.count}건<span className="text-[14px] font-normal text-slate-300">{[bucketMoney({ ...at, usd: at.revenueUSD }, (usd) => money(usd, 2)), leftOut(at.unknown)].filter(Boolean).join(' · ')}</span></p>
          <div className="cs-months">
            {months.map((month, i) => (
              <button key={month.ymKey} type="button" aria-pressed={i === picked} aria-label={`${month.monthLabel} ${month.count}건`} onClick={() => setPicked(i)}>
                <span className="cs-month-room"><i style={{ height: month.count > 0 ? `${Math.max(3, (month.count / top) * 100)}%` : '2px' }} /></span>
                <span>{month.monthLabel}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {tab === 'tours' && <PagedRows label="이번 달 많이 팔린 상품" items={tours} keyOf={(tour) => tour.productType} rowHeight={54} empty={none} render={(tour) => (
        <div className="cs-share"><span><strong>{tour.displayName}</strong><span className="shrink-0 tabular-nums">{tour.count}건</span></span><i style={{ width: `${(tour.count / most) * 100}%` }} /></div>
      )} />}
      {tab === 'shares' && <PagedRows label="이번 달 상품 종류" items={shares} keyOf={(slice) => slice.category} rowHeight={54} empty={none} render={(slice) => (
        <div className="cs-share"><span><strong>{slice.category}</strong><span className="shrink-0 tabular-nums">{slice.count}건 · {slice.percent}%</span></span><i style={{ width: `${slice.percent}%` }} /></div>
      )} />}
      <div className="cs-bar border-t border-white/[0.09]">
        <ShortNote title="통계를 세는 법" label="이용하는 날로 세요">
          <p>이용하는 날 기준입니다. 이용일이 없는 AI 플래너는 산 날로 셉니다. 매출 화면은 모두 산 날 기준이라 숫자가 다를 수 있습니다. 시험 결제는 뺍니다. 보증금만 먼저 받은 예약은 만나는 날 받을 잔금까지 더한 예약 값으로 셉니다. 금액이 안 적힌 예약(달력에서 금액 없이 넣은 예약, 원화로만 적힌 예약)은 건수에는 넣고 매출과 평균에서는 뺍니다.</p>
          <p>{rate ? `원화는 1달러 ${rate.toLocaleString('ko-KR')}원으로 바꾼 참고 금액입니다.` : rateChecked ? '환율을 받지 못해 달러 금액만 보여 줍니다.' : '환율을 확인하는 중입니다.'}</p>
        </ShortNote>
      </div>
    </>
  );
}
