import { useEffect, useRef } from 'react';
import { holdBack } from '@/lib/sheetBack';

/** 폰의 뒤로 단추로 이 창만 닫는다. Sheet 를 쓰지 않는 예전 창(달력, 무드, 기사님 등록)에 붙인다. */
export function useBackCloses(open: boolean, onClose: () => void) {
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => (open ? holdBack(() => latest.current()) : undefined), [open]);
}
