import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ReadSheet } from '@/components/glance/Sheet';
import { ShortTabs, ShortWarn } from '@/components/short/ShortParts';

type Tab = 'guest' | 'money' | 'mood' | 'goods' | 'look';
type Panel = 'visitors' | 'sheet' | 'tour';
const CARD: Record<string, string> = { '입금 확인 대기': '입금 대기', '오늘 실결제': '오늘 입금', '이번 달 매출': '이번 달 입금' };
interface Item { name: string; note: string; href?: string; press?: () => void; busy?: boolean }

/** 전체 메뉴 짧게 보기: 네 숫자, 갈래 다섯, 고른 갈래의 이름만. 이름 아래 말은 한 줄로 줄이고 지우지 않는다. */
export function ShortMenu({ cards, failed, visitors, open, visitorsView, sheetView, tourForm, onTestPush, pushTesting }: {
  cards: { label: string; value: string; meta: string; href: string; strong: boolean }[]; failed: boolean; visitors: number | null | 'failed';
  open: Record<'drivers' | 'topup' | 'access' | 'places', () => void>;
  visitorsView: ReactNode; sheetView: ReactNode; tourForm: ReactNode; onTestPush: () => void; pushTesting: boolean;
}) {
  const [tab, setTab] = useState<Tab>('guest');
  const [panel, setPanel] = useState<Panel | null>(null);
  const groups: Record<Tab, Item[]> = {
    guest: [
      { name: '오늘', note: '정할 것과 일정', href: '/admin/ai-center' }, { name: '예약 캘린더', note: '날짜별 예약, 배정', href: '/admin/calendar' },
      { name: '모든 예약', note: '코코트립과 무드', href: '/admin/all-bookings' }, { name: '신청과 문의', note: '문의와 답장', href: '/admin/claims' },
      { name: '배차 시간표', note: '기사님마다 하루', href: '/admin/ops?tab=dispatch' }, { name: '기사 연락', note: '수락과 거절', href: '/admin/ops?tab=telegram' },
      { name: '리뷰와 문의', note: '예약 손님 문의', href: '/admin/ops?tab=review' }, { name: '후기 관리', note: '공개할지 고르기', href: '/admin/reviews' },
      { name: '커뮤니티', note: '신고된 글', href: '/admin/community' }, { name: '배차 바로가기', note: '알림 받을 기사님', press: open.drivers },
    ],
    money: [
      { name: '매출', note: '기간별, 상품별', href: '/admin/sales' }, { name: '결제', note: '입금 확인, 환불', href: '/admin/payments' },
      { name: '안 맞는 결제', note: '멈춰 둔 주문', href: '/admin/payment-reviews' }, { name: '정산', note: '비용과 회계 엑셀', href: '/admin/ops?tab=profit' },
      { name: '정산과 복구', note: '빠진 메일, 정산', href: '/admin/reconciliation' }, { name: '쿠폰 보내기', note: '손님께 쿠폰', href: '/admin/coupons' },
      { name: '쿠폰 통계', note: '보낸 수, 쓴 수', href: '/admin/promo-stats' },
    ],
    mood: [
      { name: '잔액 충전', note: '입금 확인 뒤', press: open.topup }, { name: '접근 관리', note: '볼 수 있는 이메일', press: open.access }, { name: '주소록', note: '자주 가는 곳', press: open.places },
    ],
    goods: [
      { name: '상품 관리', note: '올리고 고치기', href: '/admin/products' }, { name: '투어 가능한 날', note: '받을지 막을지', href: '/admin/availability' },
      { name: '지역 코스', note: 'AI가 쓰는 코스', href: '/admin/zone-courses' }, { name: '번역 고치기', note: '영어, 일본어, 중국어', href: '/admin/translations' },
      { name: '간단 상품 등록', note: '제목, 가격, 자리', press: () => setPanel('tour') },
    ],
    look: [
      { name: '어제 한 장', note: '매출, 오류, 손님', href: '/admin/briefing' }, { name: '결정할 일', note: '승인하거나 거절', href: '/admin/decisions' },
      { name: '통계', note: '어디서 왔는지', href: '/admin/analytics' }, { name: '방문과 결제', note: '어디서 떠나는지', href: '/admin/ops?tab=funnel' },
      { name: '방문자', note: visitors === null ? '홈페이지 방문자' : visitors === 'failed' ? '못 읽었어요' : `오늘 ${visitors.toLocaleString()}명`, press: () => setPanel('visitors') }, { name: '플랜 찾기', note: '이메일이나 번호로', href: '/admin/plans' },
      { name: 'AI 플랜 품질', note: '약한 지역', href: '/admin/quality' }, { name: '수정 요청 분류', note: 'AI가 알아들었는지', href: '/admin/intent-classifier' },
      { name: '시트 원본', note: '구글 시트 예약', press: () => setPanel('sheet') }, { name: '알림 시험', note: pushTesting ? '보내는 중' : '내 기기 모두에', press: onTestPush, busy: pushTesting },
    ],
  };
  const inner = (item: Item) => <><strong>{item.name}</strong><span>{item.note}</span></>;
  return (
    <>
      <div className="cs-kpis">
        {cards.map((card) => <Link key={card.label} to={card.href}><b className={card.strong ? 'text-amber-200' : ''}>{card.value}</b><span>{CARD[card.label] ? CARD[card.label] : card.label}</span></Link>)}
      </div>
      {failed && <ShortWarn>입금 대기를 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
      <ShortTabs label="메뉴 갈래" value={tab} onChange={setTab} tabs={[{ key: 'guest', label: '손님' }, { key: 'money', label: '돈' }, { key: 'mood', label: '무드' }, { key: 'goods', label: '상품' }, { key: 'look', label: '살펴보기' }]} />
      <ul className="cs-menu">
        {groups[tab].map((item) => (
          <li key={item.name}>{item.href ? <Link to={item.href}>{inner(item)}</Link> : <button type="button" disabled={item.busy} onClick={item.press}>{inner(item)}</button>}</li>
        ))}
      </ul>
      {panel && <ReadSheet title={panel === 'visitors' ? '홈페이지 방문자' : panel === 'sheet' ? '구글 시트 예약 원본' : '간단 상품 등록'} onClose={() => setPanel(null)}>{panel === 'visitors' ? visitorsView : panel === 'sheet' ? sheetView : tourForm}</ReadSheet>}
    </>
  );
}
