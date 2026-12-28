// 하루 안내를 페이지에 거는 껍데기. 그림과 움직임은 view.ts, 자료는 model.ts 가 맡는다.
import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { canUseWebGL } from '@/lib/maps/mapRules';
import { listPeriod } from '@/lib/planPeriodCopy';
import type { PlanDocument } from '../types';
import { GUIDE_COPY } from './copy';
import { betterSteps } from './legParts';
import { createMapBase, loadPaperMap } from './mapBase';
import { buildGuidePlan, guideCities, pickStartDay } from './model';
import { guidePhotoFor } from './photos';
import { koreaToday } from './store';
import { mountGuide, type GuideMaps, type GuideSpot } from './view';
import type { GuideLang, GuidePlace, GuidePlan } from './types';
import { forgetPlace, wantsPlace, watchPlace } from './whereAmI';
import './guide.css';

// 우리 사이트가 글꼴을 받는 방식 그대로(Google Fonts, 서비스워커가 저장). 이 화면을 열 때만 받는다.
const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Anton&family=Barlow+Condensed:wght@700&family=Covered+By+Your+Grace&family=Italiana&family=Lato:wght@400;700;900&family=Noto+Sans+KR:wght@700;900&family=Nothing+You+Could+Do&display=swap';
const FONT_WAIT_MS = 1500;
// 전체 일정을 보고 돌아오면 보던 날로. 페이지를 새로 열거나 날이 바뀌면 오늘부터.
const lastDay = new Map<string, { day: number; on: string }>();
const dayKey = (who: string, planId: string) => `${who}:${planId}`; // 앞사람이 펼쳐 둔 날이 다음 사람에게 나오지 않게
function startDay(key: string, guide: GuidePlan): number {
  const last = lastDay.get(key);
  return last && last.on === koreaToday() ? last.day : pickStartDay(guide);
}

const LOCAL_FONT: Partial<Record<string, string>> = { ja: 'Noto+Sans+JP', zh: 'Noto+Sans+SC' }; // 폰에 자기 글꼴이 있으면 받지 않는다

function loadFonts(lang: string): Promise<unknown> {
  const local = LOCAL_FONT[lang];
  if (local && !document.querySelector(`link[data-plan-guide-local="${lang}"]`)) {
    const extra = document.createElement('link');
    extra.rel = 'stylesheet';
    extra.href = `https://fonts.googleapis.com/css2?family=${local}:wght@400;700;900&display=swap`;
    extra.setAttribute('data-plan-guide-local', lang);
    document.head.appendChild(extra);
  }
  if (!document.querySelector('link[data-plan-guide-fonts]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONTS_HREF;
    link.setAttribute('data-plan-guide-fonts', '');
    document.head.appendChild(link);
  }
  const wait = new Promise((resolve) => { setTimeout(resolve, FONT_WAIT_MS); });
  const link = document.querySelector('link[data-plan-guide-fonts]') as HTMLLinkElement;
  const sheet = link.sheet ? Promise.resolve() : new Promise((resolve) => { link.addEventListener('load', resolve, { once: true }); link.addEventListener('error', resolve, { once: true }); });
  const faces = ['46px "Covered By Your Grace"', '26px "Nothing You Could Do"', '64px Italiana', '90px Anton', '700 40px "Barlow Condensed"', '700 18px Lato', '900 27px Lato'];
  const ready = sheet.then(() => Promise.all(faces.map((f) => document.fonts.load(f)))).catch(() => undefined);
  return Promise.race([ready, wait]);
}

/** 식당 이름이 관광지와 똑같을 때가 있다("경복궁" 고깃집). 먹는 곳에는 시장과 거리와 동네 사진만 붙인다. */
const FOOD_AREA = /(시장|거리|골목|마을|길|타운|동|뮤지엄)$/;
const photoFor = (p: GuidePlace, city: string | undefined, lang: GuideLang) => ((p.kind === 'eat' || p.kind === 'cafe') && !FOOD_AREA.test(p.nameKo.replace(/\s*\(.*\)$/, '')) ? null : guidePhotoFor(p.nameKo, city || null, lang));

function withPhotos(guide: GuidePlan, cities: string[]): GuidePlan {
  return {
    ...guide,
    days: guide.days.map((day, i) => ({ ...day, places: day.places.map((p) => ({ ...p, photo: photoFor(p, cities[i], guide.lang) })) })),
  };
}

/** 화면 안 지도. 지도를 그릴 수 없는 폰은 지금까지의 표지판 화면이다. */
function mapsFor(lang: GuideLang): GuideMaps | undefined {
  if (!canUseWebGL()) return undefined;
  return { base: () => createMapBase(lang), warm: () => { loadPaperMap().catch(() => undefined); }, better: betterSteps, watch: watchPlace, wants: wantsPlace, forget: forgetPlace };
}

export interface PlanGuideProps {
  plan: PlanDocument;
  planId: string;
  language: string;
  /** 보는 사람의 칸(store.guideWho). */
  who: string;
  onFullPlan: () => void;
}

export default function PlanGuide({ plan, planId, language, who, onFullPlan }: PlanGuideProps) {
  const host = useRef<HTMLDivElement>(null);
  const spot = useRef<GuideSpot | null>(null);
  const full = useRef(onFullPlan);
  useEffect(() => { full.current = onFullPlan; }, [onFullPlan]);

  const guide = useMemo(() => {
    try {
      const built = buildGuidePlan(plan, { planId, lang: language as GuideLang });
      const until = listPeriod(plan, built.lang)?.text;
      return { ...withPhotos(built, guideCities(plan)), ...(until ? { until } : {}) };
    } catch { return null; } // 바꾸다 멈추면 지금까지의 화면으로
  }, [plan, planId, language]);
  // 같은 내용이 다시 오면(저장소가 같은 플랜을 또 보내는 일이 잦다) 화면을 새로 그리지 않는다.
  const same = JSON.stringify(guide);

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    let view: { destroy: () => void } | null = null;
    let gone = false;
    const current = JSON.parse(same) as GuidePlan | null;
    if (!current) { full.current(); return; }
    void loadFonts(current.lang).then(() => {
      if (gone) return;
      const at = spot.current || { screen: 'board' as const, day: startDay(dayKey(who, planId), current), stop: 0 };
      view = mountGuide(root, { guide: current, maps: mapsFor(current.lang), who, at, onMove: (next) => { spot.current = next; lastDay.set(dayKey(who, planId), { day: next.day, on: koreaToday() }); }, onFullPlan: () => full.current() });
    }).catch(() => { if (!gone) full.current(); }); // 그리다 멈추면 지금까지의 화면으로
    return () => { gone = true; view?.destroy(); };
  }, [same, planId, who]);

  // 위치를 켠 것은 이 사람이 이 플랜을 보는 동안만이다. 다른 플랜이나 다음 사람에게 저절로 켜지지 않는다.
  useEffect(() => forgetPlace, [planId, who]);

  useEffect(() => {
    document.body.classList.add('pg-open');
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.classList.remove('pg-open'); document.body.style.overflow = before; };
  }, []);

  return createPortal(
    <section ref={host} className="pg-root ec-no-print" aria-label={GUIDE_COPY[guide ? guide.lang : 'en'].aria.guide} data-testid="plan-guide" />,
    document.body,
  );
}
