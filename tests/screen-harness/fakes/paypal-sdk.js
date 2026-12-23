// 가짜 PayPal 버튼: 눌러도 돈은 움직이지 않는다. 승인·취소 두 버튼.
window.paypal = { Buttons: (c) => ({ isEligible: () => true, close: () => {}, render: async (t) => { const el = typeof t === 'string' ? document.querySelector(t) : t; el.innerHTML = '';
  const b = (label, fn) => { const x = document.createElement('button'); x.textContent = label; x.style.cssText = 'display:block;width:100%;padding:12px;margin:4px 0;background:#ffc439;color:#111'; x.onclick = fn; el.append(x); };
  b('FAKE PayPal: approve', async () => { try { const orderID = await c.createOrder(); await c.onApprove({ orderID }, {}); } catch (e) { c.onError?.(e); } }); b('FAKE PayPal: cancel', () => c.onCancel?.({})); } }), FUNDING: {} };
