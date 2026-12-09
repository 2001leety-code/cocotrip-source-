/**
 * "가고 싶은 곳이 있나요?" 칸 — 링크·가게 이름 → 장소 카드 → [넣기] → "꼭 갈 곳" 칩 (꼭 갈 곳 1차 A5, 2026-12-09).
 *
 * 지키는 것
 * - [넣기]를 누르기 전에는 onChange 를 부르지 않는다. 후보가 여럿이면 고르기 전에는 [넣기]가 안 눌린다.
 * - 이 칸은 위자드 [다음]의 조건이 아니다. 찾는 중·실패에도 [다음]은 그대로 눌린다.
 * - 식이: mustVisitDietStatus(장소, 식이) 하나로 판정한다. 경고를 빼는 값이 없다. conflict = [넣기] 안 눌림 + 이유,
 *   unverified = 노란 줄(넣기는 됨). 문구는 식당을 전제로 쓰지 않는다(먹는 곳 아닌 곳에도 뜬다).
 * - 넣을 때 늘 sanitizeMustVisitPlaces 를 거친다(9칸·5곳·중복 하나).
 * - 움직임 없음(찾는 중은 글자로만). 근거 문장은 글자로만 그린다.
 */
import { useState } from 'react';
import { MapPin, Utensils, X, Star } from 'lucide-react';
import {
  MUST_VISIT_LIMITS, mustVisitFoodKind, sanitizeMustVisitPlaces, type MustVisitPlace,
} from '@/pages/PlannerPage/lib/mustVisitPlaces';
import { findLinkPlaces, type LinkPlace, type LinkPlacesResult } from './linkPlacesApi';
import { mustVisitDietLine } from './mustVisitDietLine';
import { CITY_CHIPS } from './data';
import type { WizardDict } from './types';

interface Props {
  p: WizardDict;
  language: string;
  cityKeys: string[];
  diets: string[];
  value: MustVisitPlace[];
  onChange: (next: MustVisitPlace[]) => void;
  onAddCity: (cityKey: string) => void;
  /** 시험용 — 기본은 실제 끝점. */
  findImpl?: typeof findLinkPlaces;
}

// 누르는 곳 48px(계획 끝난 증거). .ec-night .ec-btn(min-height 44)가 Tailwind min-h 보다 세서 인라인으로 건다.
const TAP = { minHeight: 48 };

const toNine = (pl: LinkPlace): MustVisitPlace => ({
  id: pl.id, name: pl.name, nameKo: pl.nameKo, category: pl.category, address: pl.address,
  lat: pl.lat, lng: pl.lng, city: pl.city, source: pl.source,
});

export function WizardLinkPlaces({ p, language, cityKeys, diets, value, onChange, onAddCity, findImpl = findLinkPlaces }: Props) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<LinkPlacesResult | null>(null);
  const [picks, setPicks] = useState<Record<number, string>>({});
  const [hidden, setHidden] = useState<number[]>([]);

  const full = value.length >= MUST_VISIT_LIMITS.maxPlaces;
  const cityName = (key: string) => p[`city_${key}`] || key;

  const find = async () => {
    const q = input.trim();
    if (!q || loading || full) return;
    setLoading(true);
    setResult(null);
    setPicks({});
    setHidden([]);
    const r = await findImpl(q, cityKeys, language);
    setResult(r);
    setLoading(false);
  };

  const add = (index: number, place: LinkPlace) => {
    onChange(sanitizeMustVisitPlaces([...value, toNine(place)]));
    setHidden((h) => [...h, index]);
  };

  const remove = (id: string) => onChange(value.filter((v) => v.id !== id));

  const message = (() => {
    if (!result) return '';
    if (result.status === 'not_found') {
      return result.kind === 'instagram'
        ? (p.linkPlacesNotFoundInsta || "We couldn't find it. Paste the post's caption or the place name.")
        : (p.linkPlacesNotFoundName || "We couldn't find it. Type the place name.");
    }
    if (result.status === 'unsupported') return p.linkPlacesUnsupported || "We can't read this link. Type the place name instead.";
    if (result.status === 'busy') return p.linkPlacesBusy || "We can't look this up right now. Try again in a moment — you can still go to the next step.";
    return '';
  })();

  const cards = result && (result.status === 'ok' || result.status === 'candidates')
    ? result.places.map((pl, i) => ({ pl, i })).filter(({ i }) => !hidden.includes(i))
    : [];

  return (
    <section aria-labelledby="wizard-link-places-title" data-testid="wizard-link-places">
      <p id="wizard-link-places-title" className="text-sm text-ec-ink-3 mb-1 font-medium">
        {p.linkPlacesTitle || 'Got a place you want to go?'} <span className="text-ec-ink-3">({p.wizardOptional || 'optional'})</span>
      </p>
      <p className="text-[12px] text-ec-ink-3 leading-relaxed mb-2.5">
        {p.linkPlacesDesc || "Paste an Instagram, TikTok, YouTube or Google Maps link, or type a place name, and we'll keep it in your must-visit list. It won't be added to this itinerary."}
      </p>

      <div className="flex gap-2">
        <input
          type="text"
          value={input}
          maxLength={500}
          disabled={full}
          aria-label={p.linkPlacesInputLabel || 'Link or place name'}
          placeholder={p.linkPlacesInputPh || 'https://… or a place name'}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } }}
          className="ec-field flex-1 min-w-0"
        />
        <button type="button" onClick={() => void find()} disabled={loading || full || !input.trim()} aria-busy={loading}
          className="ec-btn ec-btn-secondary shrink-0" style={TAP}>
          {loading ? (p.linkPlacesFinding || 'Looking it up…') : (p.linkPlacesFind || 'Find')}
        </button>
      </div>

      {full && <p className="text-[12px] text-ec-ink-3 mt-2" role="status">{p.linkPlacesFull || 'You can add up to 5 must-visit places.'}</p>}
      {message && <p className="text-[12px] text-ec-notice mt-2" role="status">{message}</p>}

      {cards.map(({ pl, i }) => {
        const options = [pl, ...(pl.alternatives || [])];
        const needsPick = options.length > 1;
        const chosen = needsPick ? options.find((o) => o.id === picks[i]) : pl;
        const shown = chosen || pl;
        const dietLine = mustVisitDietLine(p, shown, diets);
        const diet = dietLine ? dietLine.status : 'none';
        const outside = chosen ? chosen.inTripCity === false : false;
        const kindIcon = mustVisitFoodKind(shown) === 'food' ? <Utensils className="w-5 h-5" /> : <MapPin className="w-5 h-5" />;
        const categoryLeaf = String(shown.category || '').split('>').pop() || '';
        return (
          <div key={`${i}-${pl.id}`} className="ec-option mt-3 block text-left" data-testid="link-place-card">
            <div className="flex gap-3">
              {shown.photo
                ? <img src={shown.photo} alt="" width={56} height={56} className="w-14 h-14 rounded object-cover shrink-0" loading="lazy" />
                : <span className="w-14 h-14 shrink-0 flex items-center justify-center text-ec-ink-3" aria-hidden="true">{kindIcon}</span>}
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-ec-ink-3">{[categoryLeaf, shown.city ? cityName(shown.city) : ''].filter(Boolean).join(' · ')}</p>
                <p className="text-[14px] font-bold leading-tight">{shown.name}</p>
                {shown.nameKo && shown.nameKo !== shown.name && <p className="text-[12px] text-ec-ink-3" lang="ko">{shown.nameKo}</p>}
                {typeof shown.rating === 'number' && Number.isFinite(shown.rating) && (
                  <p className="text-[12px] text-ec-ink-3 flex items-center gap-1"><Star className="w-3 h-3" aria-hidden="true" />{shown.rating.toFixed(1)}</p>
                )}
                {pl.evidence && <p className="text-[12px] text-ec-ink-3 mt-1 break-words">“{pl.evidence}”</p>}
              </div>
            </div>

            {needsPick && (
              <fieldset className="mt-2">
                <legend className="text-[12px] text-ec-ink-3 mb-1">{p.linkPlacesPickOne || 'Which one is it? Pick one.'}</legend>
                {options.map((o) => (
                  <label key={o.id} className="flex items-center gap-2 min-h-[48px] text-[13px]">
                    <input type="radio" name={`link-place-pick-${i}`} checked={picks[i] === o.id}
                      onChange={() => setPicks((s) => ({ ...s, [i]: o.id }))} />
                    <span>{o.name}{o.nameKo && o.nameKo !== o.name ? ` · ${o.nameKo}` : ''}{o.address ? ` — ${o.address}` : ''}</span>
                  </label>
                ))}
              </fieldset>
            )}

            {dietLine && (
              <p className="text-[12px] text-ec-notice mt-2" data-testid={`link-place-diet-${dietLine.status}`}>{dietLine.text}</p>
            )}
            {outside && diet !== 'conflict' && (
              <p className="text-[12px] text-ec-notice mt-2">
                {(p.linkPlacesNotInTrip || "This place is in {city}, which isn't in your trip.").replace('{city}', cityName(shown.city))}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 mt-3">
              {outside && diet !== 'conflict' ? (
                <>
                  {CITY_CHIPS.some((c) => c.key === shown.city) && (
                    <button type="button" className="ec-btn ec-btn-primary ec-btn-sm" style={TAP} disabled={full}
                      onClick={() => { onAddCity(shown.city); add(i, shown); }}>
                      {(p.linkPlacesAddCity || 'Add {city}').replace('{city}', cityName(shown.city))}
                    </button>
                  )}
                  <button type="button" className="ec-btn ec-btn-secondary" style={TAP} disabled={full} onClick={() => add(i, shown)}>
                    {p.linkPlacesAddAnyway || 'Add anyway'}
                  </button>
                  <button type="button" className="ec-btn ec-btn-quiet" style={TAP} onClick={() => setHidden((h) => [...h, i])}>
                    {p.linkPlacesSkip || 'Skip'}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="ec-btn ec-btn-primary ec-btn-sm" style={TAP}
                    disabled={full || diet === 'conflict' || (needsPick && !chosen)}
                    onClick={() => chosen && add(i, chosen)}>
                    {p.linkPlacesAdd || 'Add'}
                  </button>
                  <button type="button" className="ec-btn ec-btn-quiet" style={TAP} onClick={() => setHidden((h) => [...h, i])}>
                    {p.linkPlacesNotThis || 'Not this one'}
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}

      {value.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-5 mt-4" aria-label={p.mustVisitReviewLabel || 'Must-visit places'}>
          {value.map((v) => {
            const outsideTrip = !!v.city && !cityKeys.includes(v.city);
            return (
              <li key={v.id} className="ec-chip inline-flex items-center gap-1" data-testid="must-visit-chip">
                <span>{v.name}</span>
                {outsideTrip && <span className="text-ec-notice text-[11px]">· {p.linkPlacesOutsideTrip || 'Not in your cities'}</span>}
                <button type="button" className="inline-flex items-center justify-center min-w-[48px] min-h-[48px] -my-3.5 -mr-3.5"
                  aria-label={(p.linkPlacesRemove || 'Remove {name}').replace('{name}', v.name)} onClick={() => remove(v.id)}>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
