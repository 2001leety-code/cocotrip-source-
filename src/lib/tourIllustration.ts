// 우리가 그린 투어 대표 그림(public/tour-covers/) 판정 + 그림이라고 알리는 한 줄 (2026-12-23).
// 사이트 사진은 직접 찍은 것만 쓰기로 했는데(운영자 12/22) 새 코스는 아직 찍은 사진이 없다. 그래서 그림을 걸고 사진이 아니라고 적는다.
// 직접 찍은 사진이 오면 tours.ts 의 thumbnail·images 를 바꾸고, 다 바뀌면 이 파일과 폴더를 지운다.
// 그림 원본 = scripts/tour-cover-art/generate.py
import type { Language } from '@/i18n';

export function isTourIllustration(path: unknown): boolean {
  return typeof path === 'string' && /^\/tour-covers\/[a-z0-9-]+\.webp$/.test(path);
}

export const TOUR_ILLUSTRATION_NOTE: Record<Language, string> = {
  ko: '코코트립이 그린 그림이에요. 실제 모습과 다를 수 있어요.',
  en: 'Illustration by CocoTrip, not a photo. The real places look different.',
  ja: 'CocoTripが描いたイラストです。実際の景色とは異なります。',
  zh: '这是CocoTrip绘制的插图，并非照片，与实景有所不同。',
};
