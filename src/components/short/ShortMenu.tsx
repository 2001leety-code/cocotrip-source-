import { useState, useSyncExternalStore } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bell, BellRing, BookOpen, Calculator, CalendarDays, CalendarX, ChartColumn, ChartPie, CirclePlus, ClipboardCheck, CreditCard, FileText, Fingerprint, Flag, Footprints, Gauge, GraduationCap, Inbox, KeyRound, Languages, ListFilter, ListTodo, MailWarning, Map as MapIcon, MapPin, MessageCircleQuestion, Newspaper, Package, Percent, Route, Search, Send, Star, Table, Ticket, TriangleAlert, Users, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ReadSheet } from '@/components/glance/Sheet';
import { ShortTabs, ShortWarn } from '@/components/short/ShortParts';
import { keysAreReady, onControlLock } from '@/lib/controlLockState';
import { QUOTES_PAGE } from '@/lib/depositQuotes';

type Tab = 'guest' | 'money' | 'mood' | 'goods' | 'look';
type Panel = 'visitors' | 'sheet' | 'tour';
const CARD: Record<string, string> = { '입금 확인 대기': '입금 대기', '오늘 실결제': '오늘 입금', '이번 달 매출': '이번 달 입금' };
interface Item { icon: LucideIcon; name: string; note: string; href?: string; press?: () => void; busy?: boolean }

/** 전체 메뉴 짧게 보기: 네 숫자, 갈래 다섯, 고른 갈래의 이름만. 이름 아래 말은 한 줄로 줄이고 지우지 않는다. */
export function ShortMenu({ cards, failed, visitors, open, visitorsView, sheetView, tourForm, onTestPush, pushTesting, quotes = false, paypal = false }: {
  cards: { label: string; value: string; meta: string; href: string; strong: boolean }[]; failed: boolean; visitors: number | null | 'failed';
  open: Record<'drivers' | 'topup' | 'access' | 'places', () => void>;
  visitorsView: ReactNode; sheetView: ReactNode; tourForm: ReactNode; onTestPush: () => void; pushTesting: boolean; /** 견적과 보증금(deposit_quote_enabled) */ quotes?: boolean; /** PayPal로 들어온 돈(paypal_money_enabled) */ paypal?: boolean;
}) {
  const [tab, setTab] = useState<Tab>('guest');
  const [panel, setPanel] = useState<Panel | null>(null);
  const keys = useSyncExternalStore(onControlLock, keysAreReady, () => false);
  const groups: Record<Tab, Item[]> = {
    guest: [
      { icon: ListTodo, name: '오늘', note: '정할 것과 일정', href: '/admin/ai-center' }, { icon: CalendarDays, name: '예약 캘린더', note: '날짜별 예약, 배정', href: '/admin/calendar' },
      { icon: BookOpen, name: '모든 예약', note: '코코트립과 무드', href: '/admin/all-bookings' }, { icon: Inbox, name: '신청과 문의', note: '문의와 답장', href: '/admin/claims' },
      { icon: Route, name: '배차 시간표', note: '기사님마다 하루', href: '/admin/ops?tab=dispatch' }, { icon: Send, name: '기사 연락', note: '수락과 거절', href: '/admin/ops?tab=telegram' },
      { icon: MessageCircleQuestion, name: '리뷰와 문의', note: '예약 손님 문의', href: '/admin/ops?tab=review' }, { icon: Star, name: '후기 관리', note: '공개할지 고르기', href: '/admin/reviews' },
      { icon: Flag, name: '커뮤니티', note: '신고된 글', href: '/admin/community' }, { icon: BellRing, name: '배차 바로가기', note: '알림 받을 기사님', press: open.drivers },
      ...(quotes ? [{ icon: FileText, name: '견적과 보증금', note: '만들기, 잔금 받기', href: QUOTES_PAGE }] : []),
      { icon: GraduationCap, name: '봇 가르치기', note: '못 답한 질문', href: '/admin/teach' },
    ],
    money: [
      { icon: ChartColumn, name: '매출', note: '기간별, 상품별', href: '/admin/sales' }, { icon: CreditCard, name: '결제', note: '입금 확인, 환불', href: '/admin/payments' },
      { icon: TriangleAlert, name: '안 맞는 결제', note: '멈춰 둔 주문', href: '/admin/payment-reviews' }, { icon: Calculator, name: '정산', note: '비용과 회계 엑셀', href: '/admin/ops?tab=profit' },
      { icon: MailWarning, name: '정산과 복구', note: '빠진 메일, 정산', href: '/admin/reconciliation' }, { icon: Ticket, name: '쿠폰 보내기', note: '손님께 쿠폰', href: '/admin/coupons' },
      { icon: Percent, name: '쿠폰 통계', note: '보낸 수, 쓴 수', href: '/admin/promo-stats' },
      ...(paypal ? [{ icon: Wallet, name: 'PayPal 입금', note: '이름, 금액, 수수료', href: '/admin/paypal' }] : []),
    ],
    mood: [
      { icon: Wallet, name: '잔액 충전', note: '입금 확인 뒤', press: open.topup }, { icon: KeyRound, name: '접근 관리', note: '볼 수 있는 이메일', press: open.access }, { icon: MapPin, name: '주소록', note: '자주 가는 곳', press: open.places },
    ],
    goods: [
      { icon: Package, name: '상품 관리', note: '올리고 고치기', href: '/admin/products' }, { icon: CalendarX, name: '투어 가능한 날', note: '받을지 막을지', href: '/admin/availability' },
      { icon: MapIcon, name: '지역 코스', note: 'AI가 쓰는 코스', href: '/admin/zone-courses' }, { icon: Languages, name: '번역 고치기', note: '영어, 일본어, 중국어', href: '/admin/translations' },
      { icon: CirclePlus, name: '간단 상품 등록', note: '제목, 가격, 자리', press: () => setPanel('tour') },
    ],
    look: [
      { icon: Newspaper, name: '어제 한 장', note: '매출, 오류, 손님', href: '/admin/briefing' }, { icon: ClipboardCheck, name: '결정할 일', note: '사이트가 알린 것', href: '/admin/decisions' },
      { icon: ChartPie, name: '통계', note: '어디서 왔는지', href: '/admin/analytics' }, { icon: Footprints, name: '방문과 결제', note: '어디서 떠나는지', href: '/admin/ops?tab=funnel' },
      { icon: Users, name: '방문자', note: visitors === null ? '홈페이지 방문자' : visitors === 'failed' ? '못 읽었어요' : `오늘 ${visitors.toLocaleString()}명`, press: () => setPanel('visitors') }, { icon: Search, name: '플랜 찾기', note: '이메일이나 번호로', href: '/admin/plans' },
      { icon: Gauge, name: 'AI 플랜 품질', note: '약한 지역', href: '/admin/quality' }, { icon: ListFilter, name: '수정 요청 분류', note: 'AI가 알아들었는지', href: '/admin/intent-classifier' },
      { icon: Table, name: '시트 원본', note: '구글 시트 예약', press: () => setPanel('sheet') }, { icon: Bell, name: '알림 시험', note: pushTesting ? '보내는 중' : '내 기기 모두에', press: onTestPush, busy: pushTesting },
      ...(keys ? [{ icon: Fingerprint, name: '들어올 수 있는 기기', note: '지문, 비상 번호', href: '/admin/keys' }] : []),
    ],
  };
  const inner = (item: Item) => <><i aria-hidden="true"><item.icon /></i><span><strong>{item.name}</strong><small>{item.note}</small></span></>;
  return (
    <>
      <div className="cs-kpis">
        {cards.map((card) => <Link key={card.label} to={card.href}><b className={card.strong ? 'text-amber-200' : ''}>{card.value}</b><span>{CARD[card.label] ? CARD[card.label] : card.label}</span></Link>)}
      </div>
      {failed && <ShortWarn>입금 대기를 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
      <ShortTabs label="메뉴 갈래" value={tab} onChange={setTab} tabs={[{ key: 'guest', label: '손님' }, { key: 'money', label: '돈' }, { key: 'mood', label: '무드' }, { key: 'goods', label: '상품' }, { key: 'look', label: '살펴보기' }]} />
      <ul className="cs-menu" style={{ '--two': Math.ceil(groups[tab].length / 2), '--three': Math.ceil(groups[tab].length / 3) } as CSSProperties}>
        {groups[tab].map((item) => (
          <li key={item.name}>{item.href ? <Link to={item.href}>{inner(item)}</Link> : <button type="button" disabled={item.busy} onClick={item.press}>{inner(item)}</button>}</li>
        ))}
      </ul>
      {panel && <ReadSheet title={panel === 'visitors' ? '홈페이지 방문자' : panel === 'sheet' ? '구글 시트 예약 원본' : '간단 상품 등록'} onClose={() => setPanel(null)}>{panel === 'visitors' ? visitorsView : panel === 'sheet' ? sheetView : tourForm}</ReadSheet>}
    </>
  );
}
