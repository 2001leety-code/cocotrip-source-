import type { Language } from '@/i18n';
import { bookingPickupTime, hhmm } from '../../api/_shared/pickup-time.js';
import { cleanPickupText } from '../../api/_shared/booking-contact.js';
import { cartAirportDetails } from '../../api/_shared/cart-ride-details.js';
import { originCodeLabel } from '../components/charter/destinationDisplayLabels';
import { sameDayDispatchNotice } from '../components/charter/useSameDayDispatch';
import { isMeetingPointProduct } from './meetingPoint';
import { cartPickupTime, isCartRideProduct } from './cartPickupTime';

export interface PickupRide {
  time?: string;
  place?: string;
  /** 나이트투어 — 입력한 호텔·시각 대신 집합 장소 글(meetingPointFor)을 언어별로 보여 준다. */
  meeting?: true;
  /** 차량 상품 당일 배차 안내 — 주문 생성 시점의 한국 날짜로 고정. */
  dispatch?: string;
}

export interface PickupSnapshot extends PickupRide {
  orderID: string;
}

export interface PickupInput {
  productType?: unknown;
  pickupTime?: unknown;
  pickupLocation?: unknown;
  itineraryData?: unknown;
  memo?: unknown;
  airport?: unknown;
  lang?: string;
  dateStart?: unknown;
}

const LANGS = ['ko', 'en', 'ja', 'zh'];
const AIRPORT_CODES = ['ICN', 'GMP', 'PUS', 'CJU'];

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function obj(v: unknown): Record<string, unknown> | null {
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function text(v: unknown): string {
  const s = str(cleanPickupText(str(v)));
  return s && s !== '-' && !/^custom$/i.test(s) ? s : '';
}

function time(v: unknown): string {
  const s = str(hhmm(str(v)));
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? `${s} KST` : '';
}

function terminal(wizard: Record<string, unknown>, airport: unknown, itinerary: Record<string, unknown> | null): string {
  const a = obj(airport);
  for (const v of [
    wizard.originTerminal, wizard.terminal, obj(wizard.airport)?.terminal, obj(itinerary?.airport)?.terminal,
    a?.terminal, typeof airport === 'string' ? airport : '',
  ]) {
    const m = /(?:^|[^A-Z0-9])T([12])(?![0-9])/i.exec(str(v));
    if (m) return `T${m[1]}`;
  }
  return '';
}

function wizardPlace(wizard: Record<string, unknown>, airport: unknown, lang: string, itinerary: Record<string, unknown> | null): string {
  const code = str(wizard.origin).toUpperCase();
  let place = text(wizard.originName);
  if (!place && code === 'CUSTOM') place = text(wizard.originCustom);
  if (!place && code && code !== 'CUSTOM') place = text(originCodeLabel(code, (LANGS.includes(lang) ? lang : 'en') as Language, code));
  if (!place || code !== 'ICN' || (wizard.service && wizard.service !== 'airport_transfer')) return place;
  const t = terminal(wizard, airport, itinerary);
  return t && !new RegExp(`(?:^|[^A-Z0-9])${t}(?![0-9])`, 'i').test(place) ? `${place} ${t}` : place;
}

/** 결제 확정 표시용 픽업 시간·장소 사본. 실패하면 null, throw 하지 않는다. */
export function snapshotPickup(orderID: unknown, input: PickupInput): PickupSnapshot | null {
  try {
    const id = str(orderID);
    const productType = str(input?.productType);
    if (!id || /^ai[-_]planner/i.test(productType)) return null;
    if (isMeetingPointProduct(productType)) return Object.freeze({ orderID: id, meeting: true as const });
    const itinerary = obj(input.itineraryData);
    const wizard = obj(itinerary?.wizard);
    const isRide = /^(airport|charter|concert_van)_/i.test(productType);

    let t = time(bookingPickupTime({ itineraryData: itinerary, memo: input.memo }));
    if (!t && !wizard && isRide) t = time(input.pickupTime);

    let place = text(input.pickupLocation);
    if (wizard) place = wizardPlace(wizard, input.airport, str(input.lang), itinerary);
    else if (isRide && AIRPORT_CODES.includes(place.toUpperCase())) place = wizardPlace({ origin: place }, input.airport, str(input.lang), itinerary);
    // 2026-12-18: ride bookings (cart and single) pass the origin CODE (SEL_METRO, BUS_METRO, TAE…) — show the customer name, as the review screen does.
    else if (isCartRideProduct(productType) && /^[A-Z][A-Z0-9_]*$/.test(place)) place = wizardPlace({ origin: place }, input.airport, str(input.lang), itinerary);

    const dispatch = (isRide || wizard) && !/^tour/i.test(productType)
      ? sameDayDispatchNotice(str(input.dateStart) || str(wizard?.startDate), str(input.lang))
      : '';

    if (!t && !place && !dispatch) return null;
    const snap: PickupSnapshot = { orderID: id };
    if (t) snap.time = t;
    if (place) snap.place = place;
    if (dispatch) snap.dispatch = dispatch;
    return Object.freeze(snap);
  } catch {
    return null;
  }
}

/** 같은 주문의 사본일 때만 표시값을 돌려준다. */
export function pickupForOrder(snapshot: PickupSnapshot | null | undefined, orderID: unknown): PickupRide | null {
  try {
    if (!snapshot || typeof orderID !== 'string' || !orderID || snapshot.orderID !== orderID) return null;
    if (snapshot.meeting) return { meeting: true };
    const ride: PickupRide = {};
    if (snapshot.time) ride.time = snapshot.time;
    if (snapshot.place) ride.place = snapshot.place;
    if (snapshot.dispatch) ride.dispatch = snapshot.dispatch;
    return ride.time || ride.place || ride.dispatch ? ride : null;
  } catch {
    return null;
  }
}

export interface CartPickupRide {
  no: number;
  name: string;
  ride: PickupRide;
}

export interface CartPickupSnapshot {
  orderID: string;
  rows: ReadonlyArray<{ no: number; name: string; snap: PickupSnapshot }>;
}

type CartPickupItem = { displayName?: unknown; booking?: PickupInput | null } | null | undefined;

/** 장바구니 결제 확정 표시용 사본 — 상품 순번·표시명·픽업만 남긴다(메모·연락처 보관 안 함). */
export function snapshotCartPickups(orderID: unknown, items: ReadonlyArray<CartPickupItem> | null | undefined, lang: string): CartPickupSnapshot | null {
  try {
    const id = str(orderID);
    if (!id || !Array.isArray(items)) return null;
    const rows: { no: number; name: string; snap: PickupSnapshot }[] = [];
    items.forEach((item, i) => {
      const b = item?.booking;
      // 2026-12-16: 터미널은 정리한 공항 값(airport_·ICN·T1/T2)만 — 장소에 한 번 붙는다.
      const airport = cartAirportDetails(b?.productType, b?.pickupLocation, b?.airport);
      let snap = snapshotPickup(id, { productType: b?.productType, pickupLocation: b?.pickupLocation, memo: b?.memo, airport, lang, dateStart: b?.dateStart });
      // 2026-12-16: 차량 상품(공항·전세차·tour_hourly·kpop_shuttle)은 장바구니에 담긴 고객 선택 시각이 memo 보다 우선,
      //   당일·1~2일 전 배차 안내도 같은 공통 함수. 투어는 위 슬롯 시각만(기본 09:00 안 읽음).
      const at = cartPickupTime(b);
      const dispatch = isCartRideProduct(b?.productType) ? sameDayDispatchNotice(str(b?.dateStart), lang) : '';
      if ((at || dispatch) && !snap?.meeting) {
        const next: PickupSnapshot = { ...(snap || { orderID: id }) };
        if (at) next.time = `${at} KST`;
        if (dispatch) next.dispatch = dispatch;
        snap = Object.freeze(next);
      }
      if (snap) rows.push(Object.freeze({ no: i + 1, name: str(item?.displayName), snap }));
    });
    return rows.length ? Object.freeze({ orderID: id, rows: Object.freeze(rows) }) : null;
  } catch {
    return null;
  }
}

/** 같은 주문일 때만 항목별 표시값. 아니면 빈 배열. */
export function cartPickupsForOrder(snapshot: CartPickupSnapshot | null | undefined, orderID: unknown): CartPickupRide[] {
  try {
    if (!snapshot || typeof orderID !== 'string' || !orderID || snapshot.orderID !== orderID) return [];
    const out: CartPickupRide[] = [];
    for (const r of snapshot.rows) {
      const ride = pickupForOrder(r.snap, orderID);
      if (ride) out.push({ no: r.no, name: r.name, ride });
    }
    return out;
  } catch {
    return [];
  }
}
