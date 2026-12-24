// 전용 전세 차량 인라인 예약·문의 카드.
// 실제 표시 가격은 src/data/pricing_spec.json 어댑터에서만 읽고,
// 문의 가격은 서버가 api/_pricing_spec.json과 플랜 원본으로 다시 계산한다.
import { useState } from 'react';
import { Car, MessageCircle } from 'lucide-react';
import { InlineBookingCard, type InlineBookingOption } from './InlineBookingCard';
import { CharterInquireModal } from './CharterInquireModal';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { DAILY_TOUR_PRICES } from '@/data/charterPricing';
import { charterTourKeysForRegion, detectCharterRecommendation, tourCardsForPlanKey } from '@/data/planTourMatch';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import { STARIA_GUEST_CAP } from '@/lib/passengerCap.js';
import type { PlanDay, PlanDocument } from '../../types';

type CharterLang = 'ko' | 'en' | 'ja' | 'zh';

interface CharterInlineAdProps {
  /** plan.input.region 또는 destination — 사용자 main city 식별 */
  region?: string;
  defaultDate?: string;
  defaultPax?: number;
  planId?: string;
  /** 서버 재계산 문의에 필요한 플랜 원본. */
  plan?: PlanDocument;
}

interface CharterCatalogEntry {
  key: string;
  productType: string;
  ko: string;
  en: string;
  ja: string;
  zh: string;
  cities: string[];
}

interface ResolvedCharterEntry extends CharterCatalogEntry {
  priceKRW: number;
  hours: number;
  expectedUSD: number;
}

// productType 키는 api/_shared/resolve-line-item.js CHARTER_MAP과 동기.
// 가격·시간은 아래 카탈로그에 두지 않고 DAILY_TOUR_PRICES 정본에서 결합한다.
const ALL_CHARTERS: CharterCatalogEntry[] = [
  { key: 'seoul-city', productType: 'charter_seoul_city', cities: ['seoul'], ko: '서울 시내 투어', en: 'Seoul City Tour', ja: 'ソウル市内ツアー', zh: '首尔市区一日游' },
  { key: 'seoul-suburb', productType: 'charter_seoul_suburb', cities: ['seoul'], ko: '서울 근교 (남이섬·가평·수원)', en: 'Seoul Suburb (Nami Island, Gapyeong, Suwon)', ja: 'ソウル近郊 (南怡島·加平·水原)', zh: '首尔近郊 (南怡岛·加平·水原)' },
  { key: 'dmz', productType: 'charter_dmz', cities: ['seoul'], ko: 'DMZ 투어', en: 'DMZ Tour', ja: 'DMZツアー', zh: 'DMZ 一日游' },
  { key: 'chuncheon-day', productType: 'charter_chuncheon', cities: ['seoul', 'gangneung'], ko: '춘천 당일 투어', en: 'Chuncheon Day Tour', ja: '春川日帰りツアー', zh: '春川一日游' },
  { key: 'sokcho-day', productType: 'charter_sokcho', cities: ['seoul', 'gangneung'], ko: '속초·설악산 당일 투어', en: 'Sokcho & Seoraksan Day Tour', ja: '束草・雪岳山日帰りツアー', zh: '束草·雪岳山一日游' },
  { key: 'gangneung-day', productType: 'charter_gangneung', cities: ['seoul', 'gangneung'], ko: '강릉 당일 투어', en: 'Gangneung Day Tour', ja: '江陵日帰りツアー', zh: '江陵一日游' },
  { key: 'yongpyong-day', productType: 'charter_yongpyong', cities: ['seoul'], ko: '용평·알펜시아 당일 투어', en: 'Yongpyong & Alpensia Day Tour', ja: '龍平・アルペンシア日帰りツアー', zh: '龙平·阿尔卑西亚一日游' },
  { key: 'high1-day', productType: 'charter_high1', cities: ['seoul'], ko: '하이원 당일 투어', en: 'High1 Resort Day Tour', ja: 'ハイワンリゾート日帰りツアー', zh: 'High1度假村一日游' },
  { key: 'vivaldi-day', productType: 'charter_vivaldi', cities: ['seoul'], ko: '비발디파크 당일 투어', en: 'Vivaldi Park Day Tour', ja: 'ビバルディパーク日帰りツアー', zh: 'Vivaldi Park一日游' },
  { key: 'gyeongju-day', productType: 'charter_gyeongju_seoul', cities: ['gyeongju'], ko: '경주 당일 투어 (서울 출발)', en: 'Gyeongju Day Tour from Seoul', ja: '慶州日帰りツアー（ソウル発）', zh: '庆州一日游（首尔出发）' },
  { key: 'jeonju-day', productType: 'charter_jeonju', cities: ['jeonju'], ko: '전주 당일 투어 (서울 출발)', en: 'Jeonju Day Tour from Seoul', ja: '全州日帰りツアー（ソウル発）', zh: '全州一日游（首尔出发）' },
  { key: 'gyeongju-jeonju', productType: 'charter_gyeongju', cities: ['gyeongju', 'jeonju'], ko: '경주·전주 당일 투어 (부산 출발)', en: 'Gyeongju or Jeonju Day Tour from Busan', ja: '慶州・全州日帰りツアー（釜山発）', zh: '庆州·全州一日游（釜山出发）' },
  { key: 'busan-day', productType: 'charter_busan', cities: ['busan'], ko: '부산 데이 투어', en: 'Busan Day Tour', ja: '釜山デーツアー', zh: '釜山一日游' },
];

// 정본 키가 빠지거나 값이 잘못되면 해당 옵션만 숨긴다. 임의 가격으로 후퇴하지 않는다.
const RESOLVED_CHARTERS: ResolvedCharterEntry[] = ALL_CHARTERS
  .map((entry): ResolvedCharterEntry | null => {
    const pricing = DAILY_TOUR_PRICES[entry.key];
    const priceKRW = Number(pricing && pricing.priceKRW);
    const hours = Number(pricing && pricing.hours);
    const expectedUSD = charterUsdFromKrw(priceKRW);
    if (!Number.isSafeInteger(priceKRW) || priceKRW <= 0 || !Number.isFinite(hours) || hours <= 0 || expectedUSD <= 0) {
      return null;
    }
    return { ...entry, priceKRW, hours, expectedUSD };
  })
  .filter((entry): entry is ResolvedCharterEntry => entry !== null);

const HEADER: Record<CharterLang, { title: string; subtitle: string; pickupNote: string }> = {
  ko: {
    title: '전용 전세 차량 예약',
    subtitle: '영어 가능 기사 + 차량 + 연료 포함',
    pickupNote: '🏨 호텔 픽업 → 투어 → 호텔 복귀 (전 일정 프라이빗)',
  },
  en: {
    title: 'Private Charter Car',
    subtitle: 'English driver + car + fuel included',
    pickupNote: '🏨 Hotel pickup → tour → hotel drop-off (fully private)',
  },
  ja: {
    title: '専用チャーター車予約',
    subtitle: '英語対応ドライバー＋車両＋燃料込み',
    pickupNote: '🏨 ホテルピックアップ → ツアー → ホテルへ送迎 (完全プライベート)',
  },
  zh: {
    title: '专用包车预订',
    subtitle: '英文司机+车辆+燃油全含',
    pickupNote: '🏨 酒店接送 → 游览 → 返回酒店 (全程专属)',
  },
};

const INQUIRY_COPY: Record<CharterLang, { title: string; body: string; button: string; estimate: string; duration: (hours: number) => string }> = {
  ko: {
    title: '결제 전에 먼저 확인하고 싶으신가요?',
    body: '차량과 픽업 조건을 상담받을 수 있어요. 현재 가격표와 이 플랜을 다시 확인해 참고 견적으로 접수합니다.',
    button: '이 일정으로 견적 문의',
    estimate: '서버 계산 참고 예상가',
    duration: (hours) => `${hours}시간`,
  },
  en: {
    title: 'Want to check the details before paying?',
    body: 'Ask about the vehicle and pickup. We recheck this plan against the current price list before accepting a reference quote request.',
    button: 'Request a quote for this plan',
    estimate: 'Server-calculated reference estimate',
    duration: (hours) => `${hours} hrs`,
  },
  ja: {
    title: '決済前に内容を確認しますか？',
    body: '車両や送迎条件を相談できます。現在の料金表とこのプランを再確認し、参考見積もりとして受け付けます。',
    button: 'この日程で見積もりを依頼',
    estimate: 'サーバー計算の参考価格',
    duration: (hours) => `${hours}時間`,
  },
  zh: {
    title: '付款前想先确认详情吗？',
    body: '可咨询车辆和接送条件。我们会根据当前价目表重新核对该行程，再受理参考报价申请。',
    button: '按此行程申请报价',
    estimate: '服务器计算的参考价',
    duration: (hours) => `${hours}小时`,
  },
};

// 각 차터 옵션의 대략적인 투어 계획.
const TOUR_DETAILS: Record<string, Record<CharterLang, string>> = {
  charter_seoul_city: {
    ko: '경복궁 → 인사동 → 명동 → N서울타워 (예시 코스, 변경 가능)',
    en: 'Gyeongbokgung → Insadong → Myeongdong → N Seoul Tower (sample, customizable)',
    ja: '景福宮 → 仁寺洞 → 明洞 → Nソウルタワー (サンプル·変更可)',
    zh: '景福宫 → 仁寺洞 → 明洞 → N首尔塔 (示例·可调整)',
  },
  charter_seoul_suburb: {
    ko: '남이섬 → 가평 (쁘띠프랑스 / 이탈리아마을) → 수원 화성 (예시 코스)',
    en: 'Nami Island → Gapyeong (Petite France / Italian Village) → Suwon Hwaseong',
    ja: '南怡島 → 加平 (プチフランス / イタリア村) → 水原華城',
    zh: '南怡岛 → 加平 (小法国村 / 意大利村) → 水原华城',
  },
  charter_dmz: {
    ko: '임진각 → 평화곤돌라 → 오두산 통일전망대 → 파주 프리미엄 아울렛 (예시 코스)',
    en: 'Imjingak → Peace Gondola → Odusan Observatory → Paju Premium Outlets (sample)',
    ja: '臨津閣 → 平和ゴンドラ → 烏頭山統一展望台 → 坡州プレミアムアウトレット (サンプル)',
    zh: '临津阁 → 和平缆车 → 乌头山统一展望台 → 坡州名牌折扣购物中心 (示例)',
  },
  charter_chuncheon: {
    ko: '춘천 닭갈비와 시내 (예시 코스)',
    en: 'Chuncheon dakgalbi and the city (sample)',
    ja: '春川タッカルビと市内 (サンプル)',
    zh: '春川鸡排与市区 (示例)',
  },
  charter_sokcho: {
    ko: '설악산 → 속초 중앙시장 (예시 코스)',
    en: 'Seoraksan → Sokcho Central Market (sample)',
    ja: '雪岳山 → 束草中央市場 (サンプル)',
    zh: '雪岳山 → 束草中央市场 (示例)',
  },
  charter_gangneung: {
    ko: '강릉 안목해변 → 경포대 (예시 코스)',
    en: 'Gangneung Anmok Beach → Gyeongpodae (sample)',
    ja: '江陵アンモック海岸 → 鏡浦台 (サンプル)',
    zh: '江陵安木海边 → 镜浦台 (示例)',
  },
  charter_yongpyong: {
    ko: '용평 또는 알펜시아 리조트 (장비 대여 별도)',
    en: 'Yongpyong or Alpensia Resort (gear rental separate)',
    ja: '龍平またはアルペンシアリゾート (装備レンタル別)',
    zh: '龙平或阿尔卑西亚度假村 (装备租赁另计)',
  },
  charter_high1: {
    ko: '하이원 리조트 (장비 대여 별도)',
    en: 'High1 Resort (gear rental separate)',
    ja: 'ハイワンリゾート (装備レンタル別)',
    zh: 'High1度假村 (装备租赁另计)',
  },
  charter_vivaldi: {
    ko: '비발디파크 (장비 대여 별도)',
    en: 'Vivaldi Park (gear rental separate)',
    ja: 'ビバルディパーク (装備レンタル別)',
    zh: 'Vivaldi Park (装备租赁另计)',
  },
  charter_gyeongju_seoul: {
    ko: '경주 불국사 → 석굴암 → 첨성대 (예시 코스)',
    en: 'Gyeongju Bulguksa → Seokguram → Cheomseongdae (sample)',
    ja: '慶州佛国寺 → 石窟庵 → 瞻星台 (サンプル)',
    zh: '庆州佛国寺 → 石窟庵 → 瞻星台 (示例)',
  },
  charter_jeonju: {
    ko: '전주 한옥마을 (예시 코스)',
    en: 'Jeonju Hanok Village (sample)',
    ja: '全州韓屋村 (サンプル)',
    zh: '全州韩屋村 (示例)',
  },
  charter_gyeongju: {
    ko: '경주 불국사와 첨성대, 또는 전주 한옥마을 (예시 코스)',
    en: 'Gyeongju Bulguksa and Cheomseongdae, or Jeonju Hanok Village (sample)',
    ja: '慶州の仏国寺と瞻星台、または全州韓屋村 (サンプル)',
    zh: '庆州佛国寺与瞻星台，或全州韩屋村 (示例)',
  },
  charter_busan: {
    ko: '해운대 → 광안대교 → 감천문화마을 → 자갈치시장 (예시)',
    en: 'Haeundae → Gwangan Bridge → Gamcheon Village → Jagalchi Market',
    ja: '海雲台 → 広安大橋 → 甘川文化村 → チャガルチ市場',
    zh: '海云台 → 广安大桥 → 甘川文化村 → 札嘎其市场',
  },
};

function hoursSummary(options: ResolvedCharterEntry[], lang: CharterLang): string {
  const values = [...new Set(options.map((option) => option.hours))].sort((a, b) => a - b);
  const range = values.length === 1 ? String(values[0]) : `${values[0]}–${values[values.length - 1]}`;
  if (lang === 'ko') return `${range}시간/일`;
  if (lang === 'ja') return `1日${range}時間`;
  if (lang === 'zh') return `每天${range}小时`;
  return `${range} hrs/day`;
}

function optionDetail(entry: ResolvedCharterEntry, lang: CharterLang): string {
  const duration = lang === 'ko' ? `${entry.hours}시간`
    : lang === 'ja' ? `${entry.hours}時間`
      : lang === 'zh' ? `${entry.hours}小时`
        : `${entry.hours} hrs`;
  const route = TOUR_DETAILS[entry.productType] && TOUR_DETAILS[entry.productType][lang];
  return route ? `${duration} · ${route}` : duration;
}

export function CharterInlineAd({ region, defaultDate, defaultPax, planId, plan }: CharterInlineAdProps) {
  const { user } = useAuth();
  const { language } = useLanguage();
  const [inquireOpen, setInquireOpen] = useState(false);
  const lang = (['ko', 'en', 'ja', 'zh'].includes(language) ? language : 'en') as CharterLang;

  const planInput = plan?.input || {};
  const planRegions = Array.isArray(planInput.regions) ? planInput.regions : [];
  const planPrimaryRegion = String(
    planRegions[0] || planInput.destination || planInput.area || planInput.region || '',
  );
  const allowedTourKeys = charterTourKeysForRegion(plan ? planPrimaryRegion : region || 'Seoul');
  const optionTourKeys = (allowedTourKeys || charterTourKeysForRegion(region || 'Seoul'))?.flatMap(tourCardsForPlanKey);
  const filtered = RESOLVED_CHARTERS.filter((entry) => (
    optionTourKeys ? optionTourKeys.includes(entry.key) : entry.cities.includes('seoul')
  ));
  if (filtered.length === 0) return null;

  const options: InlineBookingOption[] = filtered.map((entry) => ({
    productType: entry.productType,
    label: entry[lang],
    priceKRW: entry.priceKRW,
    expectedUSD: entry.expectedUSD,
    detail: optionDetail(entry, lang),
  }));

  const days = ((plan && plan.itinerary && plan.itinerary.days) || []) as PlanDay[];
  const allStops = days.flatMap((planDay, day) => (planDay.stops || []).map((stop) => ({
    day,
    name: [stop.name, stop.display_name, stop['name_ko']]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
      .join(' '),
    nameEn: String(stop['name_en'] || ''),
  })));
  const detection = detectCharterRecommendation(allStops, allowedTourKeys === null
    ? { preferHighestPrice: true }
    : { allowedTourKeys, preferHighestPrice: true });
  const detectedCatalog = detection.tourType
    ? RESOLVED_CHARTERS.find((entry) => entry.key === detection.tourType)
    : undefined;
  // 스타리아 값이라 8명부터는 보이지 않는다(위 카드가 스프린터 값으로 보낸다, 2026-12-23).
  const inquiryQuote = !(Number(defaultPax) > STARIA_GUEST_CAP) && detection.recommended && detection.pricing && detection.tourType && detectedCatalog
    ? {
        tourKey: detection.tourType,
        label: (detectedCatalog && detectedCatalog[lang]) || detection.pricing.en || detection.pricing.ko || detection.tourType,
        priceKRW: detection.pricing.priceKRW,
        hours: detection.pricing.hours,
      }
    : null;

  const h = HEADER[lang];
  const q = INQUIRY_COPY[lang];

  return (
    <>
      <InlineBookingCard
        title={h.title}
        subtitle={`${hoursSummary(filtered, lang)} · ${h.subtitle}\n${h.pickupNote}`}
        icon={<Car className="w-6 h-6 text-[#B9A4FF]" style={{ color: 'var(--plan-part-ink, #B9A4FF)' }} />}
        accent="violet"
        options={options}
        defaultDate={defaultDate}
        defaultPax={defaultPax}
        userEmail={user?.email || ''}
        planId={planId}
        extraFields="charter"
      />

      {inquiryQuote && (
        <section
          aria-label={q.title}
          className="-mt-3 mb-6 rounded-2xl border border-violet-400/20 bg-violet-500/[0.06] p-4 plan-part"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-violet-400/25 bg-violet-400/10">
              <MessageCircle aria-hidden="true" className="h-5 w-5 text-violet-200" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-white">{q.title}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-white/60">{q.body}</p>
              <p className="mt-2 text-[13px] font-semibold text-violet-200">
                {q.estimate} · {inquiryQuote.label} · ₩{inquiryQuote.priceKRW.toLocaleString('ko-KR')} / {q.duration(inquiryQuote.hours)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setInquireOpen(true)}
            className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-xl bg-violet-500 px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-200 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
          >
            {q.button}
          </button>
        </section>
      )}

      {inquireOpen && inquiryQuote && (
        <CharterInquireModal
          open={inquireOpen}
          onClose={() => setInquireOpen(false)}
          plan={plan}
          days={days}
          recommendedTour={inquiryQuote.label}
          quotedKRW={inquiryQuote.priceKRW}
          hours={inquiryQuote.hours}
          tourKey={inquiryQuote.tourKey}
          planId={planId || ''}
        />
      )}
    </>
  );
}
