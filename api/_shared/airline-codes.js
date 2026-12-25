// 편명은 한국에 오는 항공사 코드로 시작할 때만 읽는다. 글자 꼴만 보면 "AED 451"·"USD 451" 같은 결제금액이 편명으로 나간다.
// 표에 없는 항공사는 보이지 않고 운영자에게 묻게 된다 → 그때 표에 더한다.
const AIRLINES = 'KE OZ 7C LJ TW BX RS ZE YP RF WE KAL AAR JJA JNA TWB ABL ASV ESR APZ EOK '
  + 'NH JL MM GK NU IJ ZG JW CX HX UO HB NX CI BR IT JX AE CA MU CZ HU ZH MF SC FM 3U HO 9C KN TV GS JD QW PN EU G5 8L GJ DZ '
  + 'SQ TR VN VJ QH VU TG FD XJ SL VZ PG MH AK D7 OD PR 5J Z2 GA QZ BI QV K6 8M AI OM M0 HY KC DV S7 SU HZ '
  + 'EK EY QR TK ET AF KL LH LX OS BA VS AY LO AZ SK IB UX DE DL UA AA AC WS TS HA AS QF NZ JQ FJ SB';

/** 정규식에 넣는 꼴: 'KE|OZ|…'. 기사 텔레그램 글(booking-details.js)과 링크 화면(driver-ride-notes.js)이 같이 쓴다. */
export const AIRLINE_CODES = AIRLINES.replace(/ /g, '|');
