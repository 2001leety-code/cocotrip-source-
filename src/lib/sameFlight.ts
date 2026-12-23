// 손님이 적은 두 편명이 같은 비행기인가. 적는 모양의 차이는 보지 않는다:
//   띄어쓰기·하이픈·대소문자·전각 글자(KE 085 = KE-085 = ke085 = ＫＥ０８５), 앞자리 0(KE085 = KE85).
//   항공사 코드(두 글자 KE·7C·B6 또는 세 글자 KAL)와 숫자를 나눠 숫자 쪽의 앞자리 0 만 지운다. 두 편을 적으면(KE085, OZ521) 한 편씩 본다.
const one = (flight: string) => {
  const code = flight.replace(/[^A-Z0-9]/g, '');
  const m = /^([A-Z]{3}|[A-Z0-9]{2})0*(\d+[A-Z]?)$/.exec(code);
  return m ? `${m[1]} ${m[2]}` : code;
};
const flights = (typed?: string) => (typed || '').normalize('NFKC').toUpperCase().split(/[,/&+]/).map(one).filter(Boolean).join(',');

export function sameFlight(a?: string, b?: string): boolean {
  return flights(a) === flights(b);
}
