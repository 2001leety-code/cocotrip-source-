/**
 * MoodGuideModal — MOOD 포털 이용 안내 & Q&A (직원용, 2026-07-05 운영자 요청)
 *
 * 헤더 ❓ 버튼으로 열림. 요금 숫자는 전부 moodPricing 상수에서 파생 —
 * 요율 개정 시 안내문이 자동으로 따라감 (하드코딩 금지, derive-not-dedup).
 * 예약 변경·취소·공유 기능을 직원이 포털 안에서 바로 처리하는 안내.
 */
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  MOOD_RATES,
  MOOD_MIN_DURATION_HOURS,
  MOOD_DISTANCE_THRESHOLD_KM,
  MOOD_SURCHARGE_PER_KM,
  MOOD_AIRPORT_PRICE_KRW,
  MOOD_AIRPORT_LABEL,
  MOOD_AIRPORT_CODES,
  formatKRW,
} from '@/lib/moodPricing';

const C = {
  card: '#0C2534',
  cardBorder: '1px solid rgba(255,255,255,0.16)',
  accentSolid: '#FFC915',
  text: '#ffffff',
  textDim: 'rgba(255,255,255,0.8)',
  boxBg: 'rgba(255,255,255,0.08)',
  boxBorder: '1px solid rgba(255,255,255,0.18)',
};

interface MoodGuideModalProps {
  open: boolean;
  onClose: () => void;
}

/** 섹션 카드 공통 래퍼. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl p-3.5" style={{ background: C.boxBg, border: C.boxBorder }}>
      <p className="text-[12px] font-bold mb-1.5" style={{ color: C.accentSolid }}>{title}</p>
      <div className="text-[12px] leading-relaxed" style={{ color: C.textDim }}>{children}</div>
    </div>
  );
}

export function MoodGuideModal({ open, onClose }: MoodGuideModalProps) {
  if (!open) return null;
  // 공항별 정액 문구 — 상수에서 파생(하드코딩 금지). 예: "인천공항 110,000원 · 김포공항 80,000원"
  const airportFixedText = MOOD_AIRPORT_CODES
    .map((code) => `${MOOD_AIRPORT_LABEL[code]} ${formatKRW(MOOD_AIRPORT_PRICE_KRW[code])}`)
    .join(' · ');
  return createPortal(
    <div
      className="mood-surface fixed inset-0 z-[9999] flex items-end sm:items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mood-guide-title"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div
        className="relative w-full max-w-md mx-3 mb-3 sm:mb-0 max-h-[85vh] overflow-y-auto rounded-2xl p-5 flex flex-col gap-3"
        style={{ background: C.card, border: C.cardBorder }}
      >
        <div className="flex items-center justify-between">
          <h2 id="mood-guide-title" className="text-base font-bold" style={{ color: C.text }}>
            MOOD 포털 <span style={{ color: C.accentSolid }}>이용 안내</span>
          </h2>
          <button type="button" onClick={onClose} aria-label="닫기" className="mood-icon-button inline-flex h-11 w-11 items-center justify-center rounded-xl text-white/70 hover:bg-white/[0.06]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <Section title="이 포털은">
          무드 전용 차량·매니저·공항 이동 예약 창구입니다. 예약하면 <b style={{ color: C.text }}>선불 잔액에서 자동 차감</b>되고,
          운영자가 배차를 진행합니다.
        </Section>

        <Section title="요금">
          <ul className="list-disc pl-4 space-y-1">
            <li>차량: <b style={{ color: C.text }}>{formatKRW(MOOD_RATES.vehicle)}/시간</b> (최소 {MOOD_MIN_DURATION_HOURS}시간)</li>
            <li>매니저: <b style={{ color: C.text }}>{formatKRW(MOOD_RATES.manager)}/시간</b> (최소 {MOOD_MIN_DURATION_HOURS}시간)</li>
            <li>공항 픽업/샌딩: <b style={{ color: C.text }}>{airportFixedText}</b> 정액 (직행 기준, 시간 무관 — 예약 시 공항을 고르세요)</li>
            <li>공항에 <b style={{ color: C.text }}>경유지</b>가 생기면 직행 대비 늘어난 거리에 km당 {formatKRW(MOOD_SURCHARGE_PER_KM)} (예: 집→용산역→공항)</li>
            <li>차량·매니저는 총 이동거리 {MOOD_DISTANCE_THRESHOLD_KM}km 이상이면 km당 {formatKRW(MOOD_SURCHARGE_PER_KM)} 거리요금 + 톨비 실비</li>
          </ul>
          <p className="mt-1.5">화면의 예상 금액은 참고용이고, 확정 금액은 서버가 실제 경로(거리·톨비)로 계산합니다.</p>
        </Section>

        <Section title="예약하는 법 (2가지)">
          <p><b style={{ color: C.text }}>① 차 부르기</b>: 무엇을 → 언제 → 어디로 → 확인, 네 걸음이에요. 위의 초록 표지판을 누르면 그 걸음으로 돌아가 고칠 수 있어요. 주소가 아직 없으면 "주소 없이 다음"을 누르세요.</p>
          <p className="mt-1.5"><b style={{ color: C.text }}>② 일정 붙여넣기</b>: 카톡으로 받은 일정 글을 그대로 붙여넣고 "일정 분석"을 누르면
            장소·서비스가 자동 인식됩니다. 확인만 하고 예약하세요.</p>
          <ul className="list-disc pl-4 mt-1.5 space-y-1">
            <li>빨간 칸(주소 못 찾음)은 <b style={{ color: C.text }}>🔍 검색</b>으로 장소를 찾아 선택하면 됩니다.</li>
            <li>날짜가 2개인 일정은 날짜 칩이 떠요 — <b style={{ color: C.text }}>날짜별로 각각</b> 예약하세요.</li>
            <li>항공편(KE765 등)은 자동으로 예약 메모에 붙습니다.</li>
          </ul>
        </Section>

        <Section title="예약 확인·정산">
          <ul className="list-disc pl-4 space-y-1">
            <li>현황에서 날짜나 '한 달 보기'로 예약을 찾고, 표를 누르면 동선, 금액, 영수증이 나와요. 화면을 아래로 당기면 새로 읽어요.</li>
            <li>운행이 끝나면 <b style={{ color: C.text }}>실제 이용 시간 기준으로 최종 정산</b>됩니다 — 차액은 잔액에 자동 반영.</li>
            <li>잔액이 부족해도 예약은 되지만 잔액이 마이너스로 표시돼요. 충전은 운영자에게 요청.</li>
          </ul>
        </Section>

        <Section title="자주 묻는 질문">
          <div className="space-y-2">
            <p><b style={{ color: C.text }}>Q. 예약을 취소하고 싶어요</b><br />
              현황에서 예약 표를 누른 뒤 맨 아래 <b style={{ color: C.text }}>취소 단추를 꾹</b> 누르세요. 길게 누르기 어려우면 바로 아래 글을 누르면 두 번 묻고 취소해요.
              운행 전(예약 확정 상태)이면 전액이 잔액으로 즉시 환불됩니다. 정산이 끝난 예약은 운영자에게 문의하세요.</p>
            <p><b style={{ color: C.text }}>Q. 시간·장소를 바꾸고 싶어요</b><br />
              예약 표를 눌러 <b style={{ color: C.text }}>예약 내용 바꾸기</b>를 누르세요. 날짜·시간·서비스·주소·경유지·메모를 바꿀 수 있고,
              운영자가 새 동선과 금액을 제안하고, MOOD 담당자가 내역을 확인해야 최종 반영됩니다.</p>
            <p><b style={{ color: C.text }}>Q. 인플루언서에게 상세 내용을 보내고 싶어요</b><br />
              예약 표에서 <b style={{ color: C.text }}>동선표 보내기</b>를 누르면 지도·번호 동선·예상/최종 비용과 코스별 부담 금액이 한 카드에 나옵니다.
              화면을 캡처하거나 상세 내용 복사 버튼으로 카카오톡에 붙여 넣으세요.</p>
            <p><b style={{ color: C.text }}>Q. 주소를 계속 못 찾아요</b><br />
              장소 이름 대신 도로명주소로 검색해 보세요. 자주 가는 곳은 운영자에게 말하면 주소록에 등록해 드립니다 (다음부터 자동 인식).</p>
            <p><b style={{ color: C.text }}>Q. 이용 시간이 늘어나면?</b><br />
              운행 종료 후 실제 시간으로 재정산되니 그대로 이용하시면 됩니다.</p>
            <p><b style={{ color: C.text }}>Q. 앱처럼 쓰고 싶어요</b><br />
              크롬에서 이 페이지를 연 뒤 메뉴(⋮) → "홈 화면에 추가"를 누르면 MOOD 앱으로 설치됩니다.</p>
            <p><b style={{ color: C.text }}>Q. 예상 금액과 청구 금액이 달라요</b><br />
              예상은 화면 참고용이고 확정은 서버가 실제 도로 거리·톨비로 계산합니다. 상세 내역은 예약의 영수증에서 확인하세요.</p>
          </div>
        </Section>

        <button
          type="button"
          onClick={onClose}
          className="mood-primary-action min-h-11 w-full rounded-xl px-4 text-sm font-bold"
          style={{ background: '#FFC915', color: '#17191d' }}
        >
          확인했어요
        </button>
      </div>
    </div>,
    document.body,
  );
}

export default MoodGuideModal;
