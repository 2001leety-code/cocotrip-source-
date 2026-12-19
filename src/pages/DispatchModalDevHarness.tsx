import { useLayoutEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import DispatchModal, { type DispatchModalBooking } from '@/components/admin/DispatchModal';

/**
 * 배차 창 화면 확인용 (개발 전용 /admin/preview-dispatch-modal).
 * 가짜 예약 + 가짜 fetch — 서버·카톡·저장 호출 없음.
 * ?scenario=text-fail 글 불러오기 실패 · ?scenario=closed 저장 시 409 (취소된 예약)
 */
const FAKE_BOOKING: DispatchModalBooking = {
  id: 'CT-PREVIEW-1',
  tourName: 'airport_pickup',
  date: '2027-03-04',
  driver: '',
  driverVehicle: '',
  dispatchMemo: '',
  actualEndTime: '',
  extraCost: 0,
};

// api/_shared/dispatch-helpers.js 가 이 가짜 공항 예약으로 실제로 만든 두 글(2026-12-19).
const FAKE_TEXT = [
  '새 배차 요청',
  '예약번호: CT-PREVIEW-1',
  '상품: 공항 픽업/이동',
  '차종: 스타리아',
  '날짜: 2027-03-04',
  '시간: 10:30',
  '인원: 3명',
  '픽업: 인천국제공항',
  '드롭오프: Sample Hotel, Myeong-dong',
  '피켓 이름: SAMPLE NAME',
  '공항: 터미널 T1 · 편명 KE000 · 짐 5개',
  '추가 선택: 이름 피켓, 카시트',
  '요청사항: 유모차 1대 있습니다',
  '',
  '운행이 끝나면 1개월 안에 이 예약 정보를 지워 주세요.',
].join('\n');
const FAKE_ROOM_TEXT = [
  '3/4 인공픽업 / 피켓',
  '오전 10:30 픽업',
  '인공 > 명동',
  '3명 / 5캐리어 / (가격)k무',
].join('\n');

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export default function DispatchModalDevHarness() {
  const scenario = new URLSearchParams(useLocation().search).get('scenario') || '';
  const [open, setOpen] = useState(true);
  const [log, setLog] = useState<string[]>([]);

  // 자식 창의 fetch(useEffect)보다 먼저 가짜 fetch 를 달아야 하므로 layout effect 로 단다.
  useLayoutEffect(() => {
    const original = window.fetch;
    let textCalls = 0;
    window.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      setLog((l) => [...l, `${body.action} ${JSON.stringify(body)}`]);
      await new Promise((r) => setTimeout(r, 400));
      if (body.action === 'dispatch-text') {
        textCalls += 1;
        if (scenario === 'text-fail' && textCalls <= 2) // 개발 모드(StrictMode)는 처음에 두 번 부른다
          return jsonResponse(500, { ok: false, error: '가짜 서버 오류', code: 'FAKE' });
        return jsonResponse(200, { ok: true, data: { text: FAKE_TEXT, roomText: FAKE_ROOM_TEXT } });
      }
      if (scenario === 'closed') return jsonResponse(409, { ok: false, error: '취소·환불된 예약이라 배차할 수 없습니다', code: 'BOOKING_CLOSED' });
      return jsonResponse(200, { ok: true, data: { orderID: body.orderID, driverName: body.driverName } });
    };
    return () => { window.fetch = original; };
  }, [scenario]);

  return (
    <main className="min-h-screen bg-[#0a0b14] p-5 text-white">
      <h1 className="text-lg font-bold">배차 창 · 로컬 미리보기</h1>
      <p className="mt-1 text-sm text-gray-400">가짜 예약·가짜 서버 — 실제 저장·전송 없음</p>
      <button type="button" onClick={() => setOpen(true)} className="mt-3 rounded-lg bg-gray-800 px-4 py-2 text-sm">창 다시 열기</button>
      <pre data-testid="fake-log" className="mt-3 whitespace-pre-wrap text-xs text-gray-500">{log.join('\n')}</pre>
      {open && (
        <DispatchModal
          booking={FAKE_BOOKING}
          getIdToken={async () => 'fake-token'}
          onClose={() => setOpen(false)}
        />
      )}
    </main>
  );
}
