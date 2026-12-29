import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOURS } from '@/data/tours';
import { buildTourJsonLd, fullImageUrl } from '@/pages/buildTourJsonLd';

// 서치 콘솔 '판매자 목록': 투어 사진 주소가 '/Type1_광안대교, …(1).jpg' 라 "'image' 입력란의 URL이 잘못되었습니다".
describe('구글에 알려 주는 투어 사진 주소', () => {
  it.each(TOURS.filter((tour) => tour.images[0]).map((tour) => [tour.slug, tour] as const))(
    '%s: https 로 시작하는 온전한 주소이고, 그 사진이 정말 있다',
    (slug, tour) => {
      const { image } = buildTourJsonLd({
        slug, tourTitle: tour.title.en, tourSummary: tour.summary.en, tourImage: tour.images[0], tourPrice: tour.priceFrom,
      }) as { image: string };
      expect(image).toMatch(/^https:\/\/cocotripkr\.com\/[\x21-\x7e]+$/);
      expect(existsSync(`public${decodeURIComponent(new URL(image).pathname)}`)).toBe(true);
    },
  );

  it('이미 온전한 주소는 그대로 둔다', () => {
    expect(fullImageUrl('https://cocotripkr.com/share-seoul-palace.jpg')).toBe('https://cocotripkr.com/share-seoul-palace.jpg');
  });
});
