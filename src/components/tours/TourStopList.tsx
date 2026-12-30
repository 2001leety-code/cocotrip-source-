// TourStopList — TourDetailPage에서 stops 시간순 인터리브 렌더.
// Stop -> Transit -> Stop -> Transit -> ... PlanDetailPage 패턴 차용.
import { Footprints, Car, Train, MapPin, Clock, ExternalLink } from 'lucide-react';
import type { TourStop, TourTransit, I18nString } from '@/data/tours';
import type { Language } from '@/i18n';
import { resolvePhotoUrl } from '@/lib/tours-firestore';
import { isKoglType1Photo } from '@/lib/koglPhotos';
import { formatFeeRange } from '@/lib/tourFeeRange';
import { exteriorLabel, oldTowerDescription, oldTowerTip, towerNames, TOWER_ACCESS, TOWER_NOTICE } from './seoulTowerNotice';
import { KoglPhotoCredit } from './KoglPhotoCredit';

function txt(field: I18nString | undefined, lang: Language): string {
  if (!field) return '';
  return field[lang] || field.en || field.ko || '';
}

function TransitIcon({ method }: { method: TourTransit['method'] }) {
  if (method === 'walk') return <Footprints className="h-3.5 w-3.5" />;
  if (method === 'transit') return <Train className="h-3.5 w-3.5" />;
  return <Car className="h-3.5 w-3.5" />;
}

function transitLabel(t: TourTransit, lang: Language): string {
  const map: Record<TourTransit['method'], Record<Language, string>> = {
    walk:    { ko: '도보',     en: 'Walk',    ja: '徒歩',     zh: '步行' },
    transit: { ko: '대중교통', en: 'Transit', ja: '公共交通', zh: '公共交通' },
    car:     { ko: '차량 이동', en: 'Drive',  ja: '車移動',   zh: '驾车' },
  };
  const minSuffix = lang === 'ko' ? '분' : lang === 'ja' ? '分' : lang === 'zh' ? '分钟' : 'min';
  const distLabel = t.distance_km ? ` · ${t.distance_km}km` : '';
  return `${map[t.method][lang]} ${t.minutes}${minSuffix}${distLabel}`;
}

// 2026-12-23: 점심 정류장은 입장료가 0원일 뿐 밥값은 손님이 낸다. '무료'라고 적으면 점심이 공짜로 읽힌다.
//   'meal' = 밥 먹는 곳(이름에 점심), 'visit+meal' = 구경하는 곳인데 점심도 먹는다(설명에 점심 — 3일 투어 첫날 북촌·인사동).
type MealStop = 'meal' | 'visit+meal' | null;
function mealStop(stop: TourStop): MealStop {
  if (/lunch|dinner|dakgalbi|hanjeongsik/i.test((stop.name && stop.name.en) || '')) return 'meal';
  return /\blunch\b/i.test((stop.description && stop.description.en) || '') ? 'visit+meal' : null;
}

function entryFeeLabel(krw: number | undefined, maxKrw: number | undefined, lang: Language, meal: MealStop): string {
  if (!krw || krw === 0) {
    if (meal === 'visit+meal') {
      return lang === 'ko' ? '입장 무료 · 식사비 별도' : lang === 'ja' ? '入場無料・食事代は別途' : lang === 'zh' ? '免费入场 · 餐费另付' : 'Free entry · meal paid separately';
    }
    if (meal) {
      return lang === 'ko' ? '식사비 별도' : lang === 'ja' ? '食事代は別途' : lang === 'zh' ? '餐费另付' : 'Meal paid separately';
    }
    return lang === 'ko' ? '무료' : lang === 'ja' ? '無料' : lang === 'zh' ? '免费' : 'Free';
  }
  return formatFeeRange(krw, maxKrw);
}

function stayLabel(min: number, lang: Language): string {
  if (lang === 'ko') return `${min}분`;
  if (lang === 'ja') return `${min}分`;
  if (lang === 'zh') return `${min}分钟`;
  return `${min}min`;
}

interface TourStopListProps {
  stops: TourStop[];
  language: Language;
  timingIsReliable?: boolean;
  showTowerNotice?: boolean;
}

export function TourStopList({ stops, language, showTowerNotice = false, timingIsReliable = true }: TourStopListProps) {
  // 공공누리 1유형 사진이 한 장이라도 보이면 목록 아래 출처 한 줄(운영자 2026-12-10).
  const showKoglCredit = stops.some((s) => isKoglType1Photo(s.photo) && !!resolvePhotoUrl(s.photo));
  return (
    <div className="space-y-2">
      {stops.map((stop, i) => (
        <div key={i}>
          {timingIsReliable && stop.transit_from_prev && i > 0 && (
            <TransitArrow transit={stop.transit_from_prev} language={language} />
          )}
          <TourStopCard tower={showTowerNotice && towerNames.includes(txt(stop.name, language))} stop={stop} language={language} timingIsReliable={timingIsReliable} />
        </div>
      ))}
      {showKoglCredit && <KoglPhotoCredit language={language} />}
    </div>
  );
}

function TransitArrow({ transit, language }: { transit: TourTransit; language: Language }) {
  return (
    <div className="flex items-center gap-2 py-3 pl-5 text-xs text-ec-ink-3">
      <div className="h-4 w-px bg-ec-line-2" />
      <TransitIcon method={transit.method} />
      <span>{transitLabel(transit, language)}</span>
      {transit.note && <span>· {txt(transit.note, language)}</span>}
    </div>
  );
}

function TourStopCard({ stop, language, timingIsReliable, tower }: { tower: boolean; stop: TourStop; language: Language; timingIsReliable: boolean }) {
  const name = txt(stop.name, language);
  const description = txt(stop.description, language);
  const tip = txt(stop.tip, language);

  return (
    <div className="tour-detail-stop-card flex flex-col gap-4 p-4 sm:flex-row">
      {stop.photo && !(tower && stop.photo === '/서울/서울 (21).jpg') && (() => {
        // P117 (2026-05-20): TourStop.photo 가 string | TourPhoto 둘 다 허용 →
        // resolvePhotoUrl 통합. legacy_public_path 폴백 자동.
        const photoUrl = resolvePhotoUrl(stop.photo);
        if (!photoUrl) return null;
        return (
          <div className="h-44 w-full shrink-0 overflow-hidden rounded-ec-md bg-ec-sunken sm:h-32 sm:w-32 md:h-36 md:w-36">
            <img src={photoUrl} alt={name} className="w-full h-full object-cover" loading="lazy" />
          </div>
        );
      })()}

      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2 mb-1">
          {timingIsReliable && (
            <span className="text-xs font-bold tabular-nums text-ec-brand">
              {stop.time}
            </span>
          )}
          <h3 className="min-w-0 text-base font-bold text-ec-ink">{name}</h3>
        </div>

        <div className="mb-2 flex items-center gap-3 text-xs text-ec-ink-3">
          {timingIsReliable && (
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {stayLabel(stop.stay_min, language)}
            </span>
          )}
          <span className="flex items-center gap-1">
            <MapPin className="w-3 h-3" />
            {tower && stop.entry_fee_krw === 29000 && !stop.entry_fee_max_krw ? exteriorLabel[language] : entryFeeLabel(stop.entry_fee_krw, stop.entry_fee_max_krw, language, mealStop(stop))}
          </span>
        </div>

        <p className="mb-2 text-sm leading-relaxed text-ec-ink-2">{tower && oldTowerDescription.includes(description) ? TOWER_NOTICE[language] : description}</p>

        {tip && (
          <p className="text-xs italic leading-relaxed text-ec-ink-3">
            {language === 'ko' ? '팁: ' : language === 'ja' ? 'ヒント: ' : language === 'zh' ? '小贴士：' : 'Tip: '}
            {tower && oldTowerTip.includes(tip) ? TOWER_ACCESS[language] : tip}
          </p>
        )}

        {stop.naver_map_url && (
          <a
            href={stop.naver_map_url}
            target="_blank"
            rel="noopener noreferrer"
            className="tour-detail-map-link mt-2"
          >
            <ExternalLink className="w-3 h-3" />
            {language === 'ko' ? '네이버 지도' : language === 'ja' ? 'Naverマップ' : language === 'zh' ? 'Naver地图' : 'Naver Map'}
          </a>
        )}
      </div>
    </div>
  );
}
