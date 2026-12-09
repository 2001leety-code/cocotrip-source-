/**
 * 일정 화면 "꼭 갈 곳" 칸 (꼭 갈 곳 1차 A6, 2026-12-09).
 * 손님이 기사님·현지 분께 보여 주는 칸 — 한글 이름·한글 주소를 크게, 지도 열기 2개(네이버·구글).
 * - 자료는 input.planner_intent_v1.mustVisitPlaces 하나. 늘 sanitizeMustVisitPlaces 를 거친다. 비면(옛 일정·깨진 값) 칸을 안 그린다.
 * - 식이 줄은 위자드 카드·확인 화면과 같은 mustVisitDietLine(같은 함수·같은 문구 열쇠). 식이 = input.dietary + input.dietaryRestrictions.
 * - 이름·주소는 글자로만 그린다. 스위치는 걸지 않는다(발효 전에는 목록을 만들 길이 없다).
 */
import { AlertTriangle } from 'lucide-react';
import { sanitizeMustVisitPlaces } from '@/pages/PlannerPage/lib/mustVisitPlaces';
import { mustVisitDietLine } from '@/components/WizardForm/mustVisitDietLine';
import type { WizardDict } from '@/components/WizardForm/types';

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function MustVisitPanel({ p, input }: { p: WizardDict; input: unknown }) {
  const inp = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const intent = inp.planner_intent_v1 && typeof inp.planner_intent_v1 === 'object' ? (inp.planner_intent_v1 as Record<string, unknown>) : {};
  const places = sanitizeMustVisitPlaces(intent.mustVisitPlaces);
  if (!places.length) return null;
  const diets = [...strs(inp.dietary), ...strs(inp.dietaryRestrictions)];
  const linkClass = 'ec-btn ec-btn-secondary ec-btn-sm';
  // .ec-night .ec-btn(min-height 44) 가 Tailwind min-h 보다 세서, 일정 화면 48px 는 인라인으로 건다.
  const linkStyle = { minHeight: 48 };

  return (
    <section className="mt-8" aria-labelledby="must-visit-panel-title" data-testid="must-visit-panel">
      <div className="mb-3 px-1">
        <h2 id="must-visit-panel-title" className="text-[16px] sm:text-lg font-bold text-white leading-tight">
          {p.mustVisitReviewLabel || 'Must-visit places'}
        </h2>
        <p className="text-[14px] text-white/65 mt-1 leading-snug">
          {p.mustVisitPanelDesc || "These aren't in this itinerary. When you go, show this screen to your driver or a local."}
        </p>
      </div>
      <ul className="space-y-3">
        {places.map((m) => {
          const line = mustVisitDietLine(p, m, diets);
          const naverQuery = m.nameKo || m.address;
          return (
            <li key={m.id} className="plan-night-rec-card border p-3.5" data-testid="must-visit-panel-item">
              {m.name !== m.nameKo && <p className="text-[14px] text-white/80">{m.name}</p>}
              {m.nameKo && <p lang="ko" className="text-[22px] font-bold text-white leading-snug break-keep">{m.nameKo}</p>}
              {m.address && <p lang="ko" className="text-[16px] text-white/90 mt-0.5 break-keep">{m.address}</p>}
              {/* 안 맞음 = 굵게 + 경고 아이콘(운영자 2026-12-10). 확인 못 함은 그대로. 문구는 안 바꾼다. */}
              {line && (
                <p className={`text-[13px] text-ec-notice mt-2${line.status === 'conflict' ? ' font-semibold' : ''}`} data-testid={`must-visit-panel-diet-${line.status}`}>
                  {line.status === 'conflict' && <AlertTriangle aria-hidden="true" className="inline-block w-4 h-4 mr-1 align-[-3px]" />}
                  {line.text}
                </p>
              )}
              <div className="flex flex-wrap gap-2 mt-3">
                {naverQuery && (
                  <a href={`https://map.naver.com/p/search/${encodeURIComponent(naverQuery)}`} target="_blank" rel="noopener noreferrer" className={linkClass} style={linkStyle}>
                    {p.mustVisitOpenNaver || 'Open in Naver Map'}
                  </a>
                )}
                <a href={`https://www.google.com/maps?q=${m.lat},${m.lng}`} target="_blank" rel="noopener noreferrer" className={linkClass} style={linkStyle}>
                  {p.mustVisitOpenGoogle || 'Open in Google Maps'}
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
