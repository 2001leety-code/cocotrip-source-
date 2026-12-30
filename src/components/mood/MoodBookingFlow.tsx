/**
 * 차 부르기 네 걸음: 무엇을 → 언제 → 어디로 → 확인.
 * 적은 값과 돈 계산, 예약 요청은 모두 MoodPortal 이 쥐고 있고, 여기는 보여 주고 받아 적기만 한다.
 */
import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from 'react';
import vanPhoto from '@/assets/mood/van.webp';
import { AddressAutocomplete, type AddressResult } from '@/components/charter/AddressAutocomplete';
import { MoodMonth } from '@/components/mood/MoodMonth';
import { useTapRest } from '@/components/mood/moodCalm';
import { hasMoodBookingStarted } from '@/lib/moodBookingDates';
import { MoodDigits, MoodStamp, MoodVan } from '@/components/mood/moodMotion';
import {
  SERVICE_LABEL, clockLabel, formatBalance, moodDateParts, shortPlace, sketchRoute, type MoodRoute,
} from '@/components/mood/moodPortalData';
import { MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE, type MoodBookingBlockStatus, type MoodBookingDateRestriction } from '@/lib/moodBookingAvailability';
import { formatMoodRouteScheduleStopSummary, normalizeMoodRouteSchedule, type MoodRouteScheduleStop } from '@/lib/moodRouteSchedule';
import {
  MOOD_AIRPORT_CODES, MOOD_AIRPORT_LABEL, MOOD_AIRPORT_PRICE_KRW, MOOD_MAX_DURATION_HOURS, MOOD_MIN_DURATION_HOURS, MOOD_RATES, MOOD_SURCHARGE_PER_KM,
  formatKRW, type MoodAirportCode, type MoodServiceType, type MoodTotalBreakdown,
} from '@/lib/moodPricing';
import { holdBackSteps } from '@/lib/sheetBack';

const MoodRouteMap = lazy(() => import('@/components/MoodRouteMap').then((m) => ({ default: m.MoodRouteMap })));
const MoodCourseShareEditor = lazy(() => import('@/components/mood/MoodCourseShareEditor').then((m) => ({ default: m.MoodCourseShareEditor })));

const STEPS = ['무엇을', '언제', '어디로', '확인'];
const TICK = <span className="mp-tick" aria-hidden="true"><svg width="18" height="14" viewBox="0 0 18 14"><path d="M1 7l5 5L17 1" fill="none" stroke="currentColor" strokeWidth="3" /></svg></span>;
const CHEVRON = <svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true"><path d="M1 1l7 7 7-7" fill="none" stroke="currentColor" strokeWidth="2.6" /></svg>;

export interface MoodFlowForm {
  serviceType: MoodServiceType; servicePicked: boolean; pickService: (type: MoodServiceType) => void;
  airportCode: MoodAirportCode; setAirportCode: (code: MoodAirportCode) => void;
  airportDirection: 'pickup' | 'sending'; setAirportDirection: (direction: 'pickup' | 'sending') => void;
  date: string; setDate: (iso: string) => void;
  startTime: string; setStartTime: (time: string) => void;
  durationHours: number; setDurationHours: (next: (hours: number) => number) => void;
  origin: string; originAC: AddressResult | null; setOriginPlace: (place: AddressResult | null) => void;
  destination: string; destinationAC: AddressResult | null; setDestinationPlace: (place: AddressResult | null) => void;
  waypoints: string[]; waypointsAC: (AddressResult | null)[]; addWaypoint: () => void; removeWaypoint: (index: number) => void;
  setWaypointPlace: (index: number, place: AddressResult | null) => void;
  schedule: MoodRouteScheduleStop[]; scheduleOpen: boolean; setScheduleOpen: (open: boolean) => void;
  setScheduleTime: (index: number, field: 'arrivalTime' | 'pickupTime', value: string) => void;
  setStopWait: (index: number, minutes: number) => void;
  influencerName: string; setInfluencerName: (name: string) => void;
  note: string; setNote: (note: string) => void;
  courseItems: { address: string; percentageIndex: number }[]; coursePercentages: number[]; setCoursePercentages: (next: number[]) => void;
}

/** 시각 판. 숫자가 바뀐 칸만 넘어간다. 판을 누르면 폰의 시각 고르기가 뜬다. */
function FlapClock({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const text = /^\d{2}:\d{2}$/.test(value) ? value : '--:--';
  return (
    <span className="mp-flap mp-sign-font">
      {[...text].map((char, index) => (char === ':' ? <b key={index} aria-hidden="true">:</b> : <span key={index} aria-hidden="true"><i key={char}>{char}</i></span>))}
      <input type="time" aria-label="시작 시각" value={value} onChange={(event) => onChange(event.target.value)} />
    </span>
  );
}

/** 적힌 시각에서 꼭 그만큼만 옮긴다. 날이 바뀌면 null (단추를 끈다). */
function shiftTime(value: string, minutes: number): string | null {
  const [h, m] = (/^\d{2}:\d{2}$/.test(value) ? value : '10:00').split(':').map(Number);
  const total = h * 60 + m + minutes;
  if (total < 0 || total >= 24 * 60) return null;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** 길 그림. 실제 길 좌표를 칸에 맞춰 그리고 차가 한 번 따라간다. 지도 앱을 부르지 않아 가볍다. */
function RouteSketch({ route }: { route: MoodRoute }) {
  const [width, height] = [354, 250];
  const line = sketchRoute(route.path, width, height);
  if (!line) return null;
  return (
    <div className="mp-map" key={line.d}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <path d="M-200 50H600M-200 125H600M-200 200H600M45-200V450M130-200V450M215-200V450M300-200V450" stroke="#d3c8b6" strokeWidth="2" />
        <path className="mp-draw" pathLength={1} d={line.d} fill="none" stroke="#fff" strokeWidth="15" strokeLinecap="round" strokeLinejoin="round" />
        <path className="mp-draw" pathLength={1} d={line.d} fill="none" stroke="#0B5D3B" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={line.start[0]} cy={line.start[1]} r="11" fill="#fff" stroke="#17191d" strokeWidth="5" />
        <g transform={`translate(${line.end[0]} ${line.end[1]})`}>
          <g className="mp-pin"><path d="M0 0l-17-28a19 19 0 1 1 34 0z" fill="#B93424" /><circle cx="0" cy="-37" r="7" fill="#fff" /></g>
        </g>
        <g className="mp-runner-move mp-runner-g">
          <g className="mp-runner-hide">
            <rect x="-22" y="-20" width="44" height="17" rx="5" fill="#0C2534" /><rect x="-17" y="-17" width="13" height="7" fill="#F9F1E4" /><rect x="-1" y="-17" width="13" height="7" fill="#F9F1E4" />
            <circle cx="-13" cy="-3" r="5" fill="#07161f" /><circle cx="13" cy="-3" r="5" fill="#07161f" />
          </g>
          <animateMotion dur="1.5s" begin="0.7s" fill="freeze" calcMode="spline" keyTimes="0;1" keyPoints="0;0.93" keySplines="0.5 0 0.2 1" path={line.d} />
        </g>
      </svg>
      <span className="mp-map-tag">{route.km.toLocaleString('ko-KR')}km{route.durationMin > 0 ? `, ${route.durationMin}분` : ''}{route.tollKRW > 0 ? `, 톨비 ${formatKRW(route.tollKRW)}` : ''}</span>
    </div>
  );
}

function Letters({ text }: { text: string }) {
  return <span key={text} className="mp-letters"><span className="sr-only">{text}</span><span aria-hidden="true">{[...text].map((c, i) => <span key={i} style={{ animationDelay: `${Math.min(i, 12) * 45}ms` }}>{c === ' ' ? '\u00a0' : c}</span>)}</span></span>;
}

function BoardRow({ role, text, address, active, onEdit, onRemove }: { role: string; text: string; address?: string; active: boolean; onEdit: () => void; onRemove?: () => void }) {
  return (
    <div className="mp-board-row">
      <button type="button" className="mp-b" aria-current={active} onClick={onEdit}>
        <small>{role}</small>
        {text ? <span className="mp-sign-font"><Letters text={text} /></span> : <span className="mp-sign-font is-empty">눌러서 찾기</span>}
        {text && address && address !== text && <em>{address}</em>}
      </button>
      {onRemove && <button type="button" className="mp-x mp-b" aria-label={`${role} 삭제`} onClick={onRemove}><svg width="15" height="15" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 2l14 14M16 2L2 16" stroke="currentColor" strokeWidth="2.8" /></svg></button>}
    </div>
  );
}

type Spot = 'origin' | 'destination' | number | null;
const spotInput = (spot: Spot) => document.getElementById(typeof spot === 'number' ? `mood-wp-${spot}` : `mood-${spot}`);

export function MoodBookingFlow({
  form, step, setStep, leaving, today, allowPast, month, moveMonth, restrictionOf, countOf, block, timeLimitedButAllowed, breakdown, balanceKRW,
  route, routeLoading, routeError, routeProblem, submitting, done, submitLabel, submitDisabled, message, ticketRef, onSubmit, onClose,
}: {
  form: MoodFlowForm; step: number; setStep: (step: number) => void; leaving: boolean; today: string; allowPast: boolean;
  month: string; moveMonth: (delta: number) => void;
  restrictionOf: (iso: string) => MoodBookingDateRestriction | null; countOf: (iso: string) => number;
  block: MoodBookingBlockStatus; timeLimitedButAllowed: boolean;
  breakdown: MoodTotalBreakdown; balanceKRW: number;
  route: MoodRoute | null; routeLoading: boolean; routeError: string | null; routeProblem: string | null;
  submitting: boolean; done: boolean; submitLabel: string; submitDisabled: boolean; message: { kind: 'ok' | 'err'; text: string } | null;
  ticketRef: RefObject<HTMLDivElement | null>; onSubmit: () => void; onClose: () => void;
}) {
  const airport = form.serviceType === 'airport';
  const addresses = [form.origin, ...form.waypoints, form.destination];
  const schedule = normalizeMoodRouteSchedule(form.schedule, addresses.length, form.startTime);
  const { setScheduleOpen } = form;
  const hasWaypoints = form.waypoints.length > 0;
  useEffect(() => {
    if (step === 2 && hasWaypoints) setScheduleOpen(true);
  }, [step, hasWaypoints, setScheduleOpen]);
  const names = [
    form.originAC?.name || shortPlace(form.origin),
    ...form.waypoints.map((w, i) => form.waypointsAC[i]?.name || shortPlace(w)),
    form.destinationAC?.name || shortPlace(form.destination),
  ];
  const [spot, setSpot] = useState<Spot>(() => (!form.origin.trim() ? 'origin' : !form.destination.trim() ? 'destination' : null));
  const [mapOpen, setMapOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [back, setBack] = useState(false);
  const [finding, setFinding] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(false);

  const held = useRef<ReturnType<typeof holdBackSteps> | null>(null);
  const go = (to: number) => { if (submitting || done) return; setBack(to < step); setStep(to); held.current?.steps(to + 1); };
  const backOne = useRef((): boolean => false);
  // 첫 걸음에서 뒤로는 내려가며 닫힌다(true). 보내는 중에는 아무 일도 하지 않는다.
  useEffect(() => { backOne.current = () => { if (submitting || done) return false; if (step > 0) { go(step - 1); return false; } onClose(); return true; }; });
  useEffect(() => {
    held.current = holdBackSteps(() => backOne.current());
    const { release } = held.current;
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { release(); document.body.style.overflow = overflow; };
  }, []);
  useEffect(() => { held.current?.steps(step + 1); if (body.current) body.current.scrollTop = 0; }, [step]);
  // 한 곳을 고르면 다시 맨 위로 가서, 고른 곳이 표지판에 적힌 것을 보여 준다.
  const picked = () => { setFinding(false); body.current?.scrollTo?.({ top: 0 }); };
  useEffect(() => {
    if (!wantFocus.current || spot === null) return;
    wantFocus.current = false;
    spotInput(spot)?.focus();
  }, [spot]);
  // 이미 열린 칸이면 바뀌는 것이 없어 위의 일이 돌지 않는다. 그때는 곧바로 적는 칸으로 간다.
  const edit = (to: Spot) => { if (to === spot) { spotInput(to)?.focus(); return; } wantFocus.current = true; setSpot(to); };
  // 글자판이 화면 아래 절반을 덮는다. 적는 칸을 맨 위로 올려 검색 결과가 글자판 위에 보이게 한다.
  const lift = () => {
    setFinding(true);
    const up = () => { const el = body.current; const box = el?.querySelector<HTMLElement>('.mp-ac'); if (el && box) el.scrollTop += box.getBoundingClientRect().top - el.getBoundingClientRect().top - 6; };
    requestAnimationFrame(up);
    window.setTimeout(up, 350);
  };

  const { month: m, day, weekday } = moodDateParts(form.date);
  const what = airport ? `${MOOD_AIRPORT_LABEL[form.airportCode]} ${form.airportDirection === 'pickup' ? '픽업' : '샌딩'}` : `${SERVICE_LABEL[form.serviceType]} ${form.durationHours}시간`;
  const mile = [airport ? '공항' : SERVICE_LABEL[form.serviceType], `${day}일 ${form.startTime}`, names[names.length - 1] || '주소 없이', ''];
  const past = !allowPast && form.date < today;
  // 오늘인데 시각이 지났으면 막지는 않고(이미 떠난 차를 적는 일이 있다) 직원이 취소할 수 없게 된다는 것만 미리 알린다.
  const lateStart = !allowPast && !past && Boolean(form.date && form.startTime) && hasMoodBookingStarted(form.date, form.startTime);
  const lateNote = lateStart && <p className="mp-note is-stop" role="status">이미 지난 시각이에요. 이대로 예약하면 취소는 운영자에게 부탁해야 해요.</p>;
  const bothEnds = Boolean(form.origin.trim() && form.destination.trim());
  const nextLabel = step === 0
    ? form.servicePicked ? '다음' : '무엇을 부를지 골라 주세요'
    : step === 1
      ? past ? '지난 날짜예요' : !form.date ? '날짜를 골라 주세요' : !form.startTime ? '시작 시각을 골라 주세요' : block.blocked
        ? !block.availabilityReady ? '예약 차단 설정 확인 필요' : block.rule?.mode === 'full_day' ? '해당 날짜 예약 불가' : '선택 시각 예약 불가'
        : '다음'
      : step === 2 ? routeProblem || (addresses.some((a) => a.trim()) ? '다음' : '주소 없이 다음') : submitLabel;
  const nextDisabled = step === 0 ? !form.servicePicked
    : step === 1 ? past || !form.date || !form.startTime || block.blocked
      : step === 2 ? Boolean(routeProblem) : submitDisabled;
  const earlier = shiftTime(form.startTime, -30);
  const later = shiftTime(form.startTime, 30);
  // '다음'과 '예약하기'는 같은 자리다. 걸음이나 금액이 막 바뀌었으면 연달아 누른 것으로 보고 받지 않는다.
  const restKey = step === 3 ? `3|${submitLabel}|${message?.text || ''}|${submitting}` : String(step);
  const rested = useTapRest(restKey, step === 3 ? 'money' : 'step');
  const pickOrigin = (place: AddressResult | null) => { form.setOriginPlace(place); if (place) { picked(); setSpot(form.destination.trim() ? null : 'destination'); } };
  const pickDestination = (place: AddressResult | null) => { form.setDestinationPlace(place); if (place) { picked(); setSpot(form.origin.trim() ? null : 'origin'); } };

  return (
    <div className={`mp mood-surface mp-flow ${leaving ? 'is-leaving' : ''}`} role="dialog" aria-modal="true" aria-label="차 부르기">
      <div className="mp-flow-top"><h2>차 부르기</h2><button type="button" className="mp-b" onClick={onClose} disabled={submitting || done}>닫기</button></div>
      <div className="mp-track">
        <div className="mp-track-in">
          {STEPS.map((name, index) => (
            <button key={name} type="button" className={`mp-mile ${index === step ? 'is-now' : ''} ${index < step ? 'is-done' : ''}`} style={{ left: `${index * 25}%` }}
              disabled={index > step} aria-current={index === step ? 'step' : undefined} aria-label={index < step ? `${name} 고치기, ${mile[index]}` : name} onClick={() => go(index)}>
              <span key={index < step ? mile[index] : name}>{index < step ? mile[index] : name}</span>
            </button>
          ))}
          <TrackVan step={step} />
        </div>
      </div>

      <div className={`mp-step ${finding && step === 2 && spot !== null ? 'is-finding' : ''}`} ref={body}>
        <div key={step} className={`mp-step-in ${back ? 'is-back' : ''}`}>
          {step === 0 && (
            <>
              <h3 className="mp-q">무엇이 필요하세요?</h3>
              <button type="button" className={`mp-opt mp-b is-car ${airport ? 'is-short' : ''}`} aria-pressed={form.servicePicked && form.serviceType === 'vehicle'} onClick={() => form.pickService('vehicle')}>
                <h4>차와 기사님</h4><p>한 시간 {formatKRW(MOOD_RATES.vehicle)}, {MOOD_MIN_DURATION_HOURS}시간부터</p>
                <img src={vanPhoto} alt="" width="272" height="150" decoding="async" />
                {form.servicePicked && form.serviceType === 'vehicle' && TICK}
              </button>
              <div className="mp-opts">
                <button type="button" className="mp-opt mp-b is-air" aria-pressed={form.servicePicked && airport} onClick={() => form.pickService('airport')}>
                  <h4>공항</h4><p>{MOOD_AIRPORT_CODES.map((code) => <span key={code} style={{ display: 'block' }}>{MOOD_AIRPORT_LABEL[code].replace('공항', '')} {formatKRW(MOOD_AIRPORT_PRICE_KRW[code])}</span>)}</p>
                  <svg width="50" height="50" viewBox="0 0 24 24" aria-hidden="true"><path fill="#FFC915" d="M21 15.5v-2l-8-5V3.2a1.5 1.5 0 0 0-3 0v5.3l-8 5v2l8-2.5v5.5l-2 1.5V21.5l3.5-1 3.5 1V20l-2-1.5V13z" /></svg>
                  {form.servicePicked && airport && TICK}
                </button>
                <button type="button" className="mp-opt mp-b is-man" aria-pressed={form.servicePicked && form.serviceType === 'manager'} onClick={() => form.pickService('manager')}>
                  <h4>매니저</h4><p className="mp-dim">한 시간<br />{formatKRW(MOOD_RATES.manager)},<br />{MOOD_MIN_DURATION_HOURS}시간부터</p>
                  {form.servicePicked && form.serviceType === 'manager' && TICK}
                </button>
              </div>
              {form.servicePicked && airport && (
                <div className="mp-month-in">
                  <div className="mp-field"><span className="mp-label">어느 공항인가요?</span>
                    <div className="mp-seg">{MOOD_AIRPORT_CODES.map((code) => <button key={code} type="button" className="mp-b" aria-pressed={form.airportCode === code} onClick={() => form.setAirportCode(code)}>{MOOD_AIRPORT_LABEL[code]}<small>{formatKRW(MOOD_AIRPORT_PRICE_KRW[code])} 정액</small></button>)}</div>
                  </div>
                  <div className="mp-field"><span className="mp-label">어느 쪽인가요?</span>
                    <div className="mp-seg">{([['pickup', '공항에서 태우기', '픽업'], ['sending', '공항으로 보내기', '샌딩']] as const).map(([dir, label, sub]) => <button key={dir} type="button" className="mp-b" aria-pressed={form.airportDirection === dir} onClick={() => form.setAirportDirection(dir)}>{label}<small>{sub}</small></button>)}</div>
                  </div>
                </div>
              )}
            </>
          )}

          {step === 1 && (
            <>
              <h3 className="mp-q">언제 갈까요?</h3>
              <MoodMonth month={month} onMonth={moveMonth} selected={form.date} today={today} onPick={form.setDate}
                isDisabled={allowPast ? undefined : (iso) => iso < today}
                mark={(iso) => ({ restriction: restrictionOf(iso), count: countOf(iso), open: true })}
                title={<input type="date" aria-label="날짜" value={form.date} min={allowPast ? undefined : today} onChange={(event) => { if (event.target.value) form.setDate(event.target.value); }} />} />
              <div className="mp-ctl"><span>출발 시각</span>
                <div className="mp-stepper">
                  <button type="button" className="mp-b" aria-label="30분 앞으로" disabled={!earlier} onClick={() => { if (earlier) form.setStartTime(earlier); }}>−</button>
                  <FlapClock value={form.startTime} onChange={form.setStartTime} />
                  <button type="button" className="mp-b" aria-label="30분 뒤로" disabled={!later} onClick={() => { if (later) form.setStartTime(later); }}>+</button>
                </div>
              </div>
              {!airport && (
                <div className="mp-ctl"><span>쓰는 시간</span>
                  <div className="mp-stepper">
                    <button type="button" className="mp-b" aria-label="시간 감소" disabled={form.durationHours <= MOOD_MIN_DURATION_HOURS} onClick={() => form.setDurationHours((h) => h - 1)}>−</button>
                    <span className="mp-hours"><span className="mp-sign-font" aria-live="polite">{form.durationHours}시간</span><span className="mp-gauge"><i style={{ transform: `scaleX(${Math.min(1, form.durationHours / 14)})` }} /></span></span>
                    <button type="button" className="mp-b" aria-label="시간 증가" disabled={form.durationHours >= MOOD_MAX_DURATION_HOURS} onClick={() => form.setDurationHours((h) => h + 1)}>+</button>
                  </div>
                </div>
              )}
              {block.blocked && form.startTime && (
                <p className="mp-note is-stop" role="alert">{block.availabilityReady ? `${block.rule?.reason} 때문에 ${form.date} ${form.startTime} 시작 예약을 할 수 없습니다.` : MOOD_BOOKING_AVAILABILITY_UNAVAILABLE_MESSAGE}</p>
              )}
              {lateNote}
              {timeLimitedButAllowed && (
                <p className="mp-note" role="status">시간 제한 통과: {form.date} {form.startTime} 시작 가능 · 제한은 시작 시각에만 적용됩니다. 주소·동선 확인 후 예약해 주세요.</p>
              )}
            </>
          )}

          {step === 2 && (
            <>
              <h3 className="mp-q">어디로 갈까요?</h3>
              <div className="mp-board">
                <svg viewBox="0 0 26 104" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M13 104L0 83H9.5V24H16.5V83H26Z" fill="#fff" /><circle cx="13" cy="13" r="9" fill="none" stroke="#fff" strokeWidth="5" /></svg>
                <BoardRow role="타는 곳" text={names[0]} address={addresses[0]} active={spot === 'origin'} onEdit={() => edit('origin')} />
                {form.waypoints.map((_, i) => <BoardRow key={i} role={`경유지 ${i + 1}`} text={names[i + 1]} address={addresses[i + 1]} active={spot === i} onEdit={() => edit(i)} onRemove={() => { form.removeWaypoint(i); setSpot((s) => (typeof s === 'number' ? null : s)); }} />)}
                <BoardRow role="내리는 곳" text={names[names.length - 1]} address={addresses[addresses.length - 1]} active={spot === 'destination'} onEdit={() => edit('destination')} />
              </div>
              {spot !== null && (
                <div className="mp-ac" key={String(spot)} onFocus={(event) => { if (event.target instanceof HTMLInputElement) lift(); }}>
                  {spot === 'origin' && <AddressAutocomplete pickAtOnce id="mood-origin" label="출발지" language="ko" placeholder="강남역, 롯데호텔처럼 적어 주세요" value={undefined} onChange={pickOrigin} />}
                  {typeof spot === 'number' && <AddressAutocomplete pickAtOnce id={`mood-wp-${spot}`} label={`경유지 ${spot + 1}`} language="ko" placeholder="들를 곳을 적어 주세요" value={undefined} onChange={(place) => { form.setWaypointPlace(spot, place); if (place) { picked(); setSpot(null); } }} />}
                  {spot === 'destination' && <AddressAutocomplete pickAtOnce id="mood-destination" label="도착지" language="ko" placeholder="인천공항, 명동처럼 적어 주세요" value={undefined} onChange={pickDestination} />}
                </div>
              )}
              {routeLoading && <div className="mp-map mp-map-wait mp-go"><span>길을 재는 중…</span><MoodVan dark style={{ width: 74, left: 0, bottom: 26, animation: 'mp-across 1.15s linear infinite' }} /></div>}
              {routeError && !routeLoading && <p className="mp-note is-stop" role="alert"><b>길을 재지 못했어요.</b> 주소를 확인한 뒤 다시 골라 주세요. ({routeError})</p>}
              {route && !routeLoading && <RouteSketch route={route} />}
              {airport && bothEnds && !form.waypoints.some((w) => w.trim()) && <p className="mp-note">공항 직행은 거리와 상관없이 정액이에요.</p>}
              {bothEnds && (
                <div className="mp-row">
                  {form.waypoints.length < 5 ? <button type="button" className="mp-link" onClick={() => { form.addWaypoint(); edit(form.waypoints.length); }}>+ 들를 곳 넣기</button> : <span />}
                  <button type="button" className="mp-link" aria-expanded={mapOpen} onClick={() => setMapOpen((open) => !open)}>{mapOpen ? '지도 접기' : '지도로 보기'}</button>
                </div>
              )}
              {mapOpen && (
                <div className="mood-route-map-touch"><Suspense fallback={<p className="mp-under">지도를 불러오는 중…</p>}>
                  <MoodRouteMap origin={form.origin} waypoints={form.waypoints} destination={form.destination} route={route} accent="#0B5D3B" inputBg="#E3DACB" inputBorder="1px solid #cbbfae" textDim="#655c51" />
                </Suspense></div>
              )}
              <div className="mp-fold-box">
                <button type="button" aria-expanded={form.scheduleOpen} aria-controls="mood-manual-route-schedule" onClick={() => form.setScheduleOpen(!form.scheduleOpen)}>
                  <span>상세 일정 <span className="mp-dim">· 도착·재출발·대기</span></span>{CHEVRON}
                </button>
                {form.scheduleOpen && (
                  <div id="mood-manual-route-schedule" className="mp-fold-in">
                    <p className="mp-dim" style={{ fontSize: 13, fontWeight: 600 }}>일정 시각은 운영·공유용입니다. 수정해도 이용시간과 금액은 자동으로 바뀌지 않습니다.</p>
                    {addresses.map((_, index) => {
                      const stop = schedule[index];
                      const isOrigin = index === 0; const isDestination = index === addresses.length - 1; const isWaypoint = !isOrigin && !isDestination;
                      const role = isOrigin ? '출발지' : isDestination ? '도착지' : `경유지 ${index}`;
                      return (
                        <div key={role} className="mp-sched">
                          <p>{index + 1}. {role} <span className="mp-dim">{names[index] || '주소 미입력'}</span></p>
                          <p className="mp-ok" style={{ fontSize: 13 }}>{formatMoodRouteScheduleStopSummary(stop, index, addresses.length)}</p>
                          {isOrigin ? <p className="mp-dim" style={{ fontSize: 13 }}>출발 {form.startTime ? form.startTime : '미입력'} · 앞에서 고른 시작 시각과 연결됨</p> : (
                            <div style={{ display: 'grid', gap: 8, marginTop: 6, gridTemplateColumns: isWaypoint ? '1fr 1fr' : '1fr' }}>
                              <label>도착 시각<input type="time" value={stop.arrivalTime || ''} onChange={(event) => form.setScheduleTime(index, 'arrivalTime', event.target.value)} /></label>
                              {isWaypoint && <label>재출발(픽업)<input type="time" value={stop.pickupTime || ''} onChange={(event) => form.setScheduleTime(index, 'pickupTime', event.target.value)} /></label>}
                            </div>
                          )}
                          {isWaypoint && (
                            <div className="mp-waits">
                              {[30, 60, 120].map((minutes) => <button key={minutes} type="button" className="mp-b min-h-11" disabled={!stop.arrivalTime} onClick={() => form.setStopWait(index, minutes)}>{minutes === 30 ? '30분' : `${minutes / 60}시간`} 대기</button>)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div ref={ticketRef} className={`mp-stub ${done ? 'mp-hit' : ''}`}>
                <div className="mp-stub-head">
                  <div className="mp-stub-date"><u>{m}월 {weekday}</u><span className="mp-sign-font">{day}</span></div>
                  <div style={{ minWidth: 0 }}><h3>{bothEnds ? `${names[0]} → ${names[names.length - 1]}` : what}</h3><p>{clockLabel(form.startTime)}{airport ? '' : `부터 ${form.durationHours}시간`}, {airport ? what : form.serviceType === 'vehicle' ? '차와\u00a0기사님' : '매니저'}</p></div>
                </div>
                {done && <MoodStamp className="mp-stamp-mid">예약 완료</MoodStamp>}
                {addresses.some((address) => address.trim()) && (
                  <ol className="mp-stops mp-stub-route">
                    {addresses.map((address, index) => address.trim() && (
                      <li key={index}>
                        <small>{formatMoodRouteScheduleStopSummary(schedule[index], index, addresses.length)}</small>{' '}
                        {names[index] || address}
                      </li>
                    ))}
                  </ol>
                )}
                <div className="mp-perf" />
                <label className="mp-in"><span>타는 분</span><input value={form.influencerName} onChange={(event) => form.setInfluencerName(event.target.value)} maxLength={100} placeholder="이름 또는 활동명" aria-label="탑승 인플루언서" /></label>
                <label className="mp-in is-tall"><span>기사님께<br />한마디</span><textarea value={form.note} onChange={(event) => form.setNote(event.target.value)} maxLength={500} rows={2} placeholder="항공편, 짐, 만날 곳" aria-label="예약·전달 메모" aria-describedby="mood-note-hint" /></label>
                <p id="mood-note-hint" className="mp-under" style={{ margin: '-2px 0 8px', textAlign: 'left' }}>이 메모는 복사하는 글과 동선표에도 나와요.</p>
                <div className="mp-line"><span>{what}{airport ? ' (정액)' : ''}</span><span>{formatKRW(breakdown.baseKRW)}</span></div>
                {breakdown.distanceSurchargeKRW > 0
                  ? <div className="mp-line"><span>{airport ? `돌아가는 거리 ${breakdown.km.toLocaleString('ko-KR')}km × ${MOOD_SURCHARGE_PER_KM}원` : `거리 ${breakdown.km.toLocaleString('ko-KR')}km (50km 넘음)`}</span><span>+{formatKRW(breakdown.distanceSurchargeKRW)}</span></div>
                  : route && !airport && <div className="mp-line"><span>거리 {route.km.toLocaleString('ko-KR')}km</span><span>0원</span></div>}
                {(breakdown.tollKRW > 0 || (route && !airport)) && <div className="mp-line"><span>톨비</span><span>{breakdown.tollKRW > 0 ? '+' : ''}{formatKRW(breakdown.tollKRW)}</span></div>}
                <div className="mp-line is-sum"><span>예약하고 남는 돈</span><span>{formatBalance(balanceKRW - breakdown.amountKRW)}</span></div>
                {!done && lateNote}
                {balanceKRW - breakdown.amountKRW < 0 && <p className="mp-bad" style={{ fontSize: 13, marginTop: 4 }}>예약 시 잔액이 마이너스가 됩니다 (외상 허용)</p>}
              </div>
              {bothEnds && (
                <div className="mp-fold-box">
                  <button type="button" aria-expanded={shareOpen} onClick={() => setShareOpen((open) => !open)}><span>비용 나누기 <span className="mp-dim">· MOOD와 인플루언서</span></span>{CHEVRON}</button>
                  {shareOpen && <div className="mp-tool" style={{ marginTop: 0, padding: 10 }}><Suspense fallback={<p className="mp-under">불러오는 중…</p>}>
                    <MoodCourseShareEditor items={form.courseItems} percentages={form.coursePercentages} totalKRW={breakdown.amountKRW} influencerName={form.influencerName} onChange={form.setCoursePercentages} />
                  </Suspense></div>}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="mp-pay"><div className="mp-pay-in">
        {message && <p className={`mp-pay-msg ${message.kind === 'ok' ? 'is-ok' : ''}`} role={message.kind === 'ok' ? undefined : 'alert'}>{message.text}</p>}
        <div className="mp-row"><span>{form.servicePicked ? what : '무엇을 부를까요'}</span><MoodDigits className="mp-big" value={form.servicePicked ? breakdown.amountKRW : 0} /></div>
        <button type="button" className={`mp-next mp-b mp-sign-font ${submitting ? 'is-sending mp-go' : ''}`} disabled={nextDisabled || done} style={done ? { background: '#fff', color: '#17191d' } : undefined}
          onClick={() => { if (!rested()) return; if (step < 3) go(step + 1); else onSubmit(); }}>
          {step === 3 && !nextDisabled && !submitting && !done && <i key={restKey} className="mp-arm" aria-hidden="true" />}
          {done ? '예약됐어요' : submitting ? <><span className="sr-only">예약 중…</span><MoodVan dark /></> : nextLabel}
        </button>
      </div></div>
    </div>
  );
}

/** 길 위의 차. 걸음이 바뀌는 동안에만 바퀴가 돈다. */
function TrackVan({ step }: { step: number }) {
  const [moving, setMoving] = useState(false);
  const last = useRef(step);
  useEffect(() => {
    if (last.current === step) return undefined;
    last.current = step;
     
    setMoving(true);
    const timer = window.setTimeout(() => setMoving(false), 700);
    return () => window.clearTimeout(timer);
  }, [step]);
  return <div className={`mp-track-van ${moving ? 'mp-go' : ''}`} style={{ transform: `translateX(${step * 25}%)` }} aria-hidden="true"><MoodVan /></div>;
}
