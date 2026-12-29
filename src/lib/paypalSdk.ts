/** PayPal 단추 하나만 쓰는 화면이 부르는 작은 로더. 결제 버튼·장바구니와 같은 #paypal-sdk 를 함께 쓴다(같은 값, 같은 mode 표시). */
export interface PaypalButtons { render: (target: HTMLElement) => Promise<void>; close?: () => Promise<void> }
export interface PaypalSdk { Buttons: (options: Record<string, unknown>) => PaypalButtons }

const sdk = () => (window as unknown as { paypal?: PaypalSdk }).paypal;

export function loadPaypal(timeoutMs = 20_000): Promise<PaypalSdk> {
  const sandbox = import.meta.env.VITE_PAYPAL_ENV === 'sandbox';
  const clientId = sandbox ? import.meta.env.VITE_PAYPAL_SANDBOX_CLIENT_ID : import.meta.env.VITE_PAYPAL_CLIENT_ID;
  const mode = sandbox ? 'sandbox' : 'live';
  return new Promise((resolve, reject) => {
    if (!clientId) { reject(new Error('PAYPAL_CLIENT_ID')); return; }
    const timer = window.setTimeout(() => reject(new Error('PAYPAL_TIMEOUT')), timeoutMs);
    const done = () => {
      window.clearTimeout(timer);
      const ready = sdk();
      if (ready) resolve(ready); else reject(new Error('PAYPAL_BLOCKED')); // 광고 차단이 빈 파일을 준 경우
    };
    const fail = () => { window.clearTimeout(timer); document.getElementById('paypal-sdk')?.remove(); reject(new Error('PAYPAL_BLOCKED')); };
    let tag = document.getElementById('paypal-sdk') as HTMLScriptElement | null;
    if (tag && tag.dataset.mode !== mode) { tag.remove(); tag = null; (window as unknown as { paypal?: PaypalSdk }).paypal = undefined; }
    if (tag && sdk()) { done(); return; }
    if (!tag) {
      tag = document.createElement('script');
      tag.id = 'paypal-sdk'; tag.async = true; tag.dataset.mode = mode;
      tag.src = `https://www.paypal.com/sdk/js?client-id=${clientId}&currency=USD&intent=capture&components=buttons`;
      document.body.appendChild(tag);
    }
    tag.addEventListener('load', done);
    tag.addEventListener('error', fail);
  });
}
