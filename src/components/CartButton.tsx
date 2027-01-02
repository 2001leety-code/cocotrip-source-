/**
 * CartButton — 장바구니 담기 버튼 + 사이드 패널 (WishlistButton 패턴 복제).
 *
 * 플래그 OFF (isCartEnabled=false) → outer 가 null 렌더 (inner 미렌더 = useCart 미구독)
 *   → 현행 100% 무영향. Rules of Hooks: early return 은 hook 없는 outer 에서만.
 * ⚠️ 1차 PR(FOUNDATION): 담기/보기/제거만. 결제 버튼 없음 (2차 PR sum-one-order).
 *    priceKRW/priceUSD 표시 전용 — 결제는 booking 키로 backend 재계산 (P311).
 */
import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { ShoppingCart, X, Trash2, Calendar } from 'lucide-react';
import { useCart } from '@/hooks/useCart';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { isCartEnabled, type CartItemBooking } from '@/lib/cart-types';
import { cartDisplayUsd } from '@/lib/cart-display';
import { charterRideDetailsChanged } from '@/lib/cart-storage';
import { cartPickupTime, cartPickupLabel, cartAddedLabel } from '@/lib/cartPickupTime';
import { customerThemeClass } from '@/lib/customerNight';
import { HOME_V3 } from '@/lib/homeV3Flag';
// CartCheckout 는 결제 진입(showCheckout) 시에만 필요 → lazy split (main 번들 환원, size-limit 130KB).
const CartRideTitle = lazy(() => import('./CartRideTitle'));
const CartCheckout = lazy(() => import('./CartCheckout').then((m) => ({ default: m.CartCheckout })));
// This file is in the first-paint bundle: the cream clothes are fetched only while the V3 look is on.
if (HOME_V3) void import('@/styles/cream-booking.css');
/** Windows on <body> stand outside the page's theme box: cream pages hand the class on, every other page adds nothing. */
const creamScope = () => (customerThemeClass(window.location.pathname) === 'ec-cream' ? ' ec-cream' : '');

interface CartAddProps {
  id: string;
  booking: CartItemBooking;
  displayName: string;
  thumbnailUrl?: string;
  priceKRW?: number;
  priceUSD?: number;
  className?: string;
  /** 아이콘 전용 (카드 오버레이용 — 위시리스트 하트 옆) */
  compact?: boolean;
}

// ── 담기 버튼 (상품 카드 삽입) ──
export function CartAddButton(props: CartAddProps) {
  if (!isCartEnabled()) return null;
  return <CartAddButtonInner {...props} />;
}

function CartAddButtonInner({ id, booking, displayName, thumbnailUrl, priceKRW, priceUSD, className, compact }: CartAddProps) {
  const { add, remove, isInCart, items } = useCart();
  const { t } = useLanguage();
  const c = (t as { cart?: Record<string, string> }).cart || {};
  // 같은 차터 id 라도 탑승 세부가 바뀌었으면 '담기'(교체)로 보여 준다 — 제거 아님.
  const existing = Array.isArray(items) ? items.find(i => i.id === id) : undefined;
  const inCart = isInCart(id) && !(existing && charterRideDetailsChanged(existing, { id, booking }));

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (inCart) {
      await remove(id);
    } else {
      await add({ id, booking, displayName, thumbnailUrl, priceKRW, priceUSD });
    }
  };

  const label = inCart ? (c.added || 'In cart') : (c.add || 'Add to cart');

  // 아이콘 전용 (카드 오버레이 — 위시리스트 하트 옆 패리티). 자체 backdrop 컨테이너
  // 포함 → 플래그 OFF 시 outer 가 null = 빈 래퍼도 미렌더.
  if (compact) {
    return (
      <div
        className="rounded-full backdrop-blur-sm"
        style={{ background: 'rgba(8,4,18,0.65)', border: '1px solid rgba(255,255,255,0.12)' }}
      >
        <button onClick={handleClick} className="p-2 rounded-full transition-all hover:bg-white/10" aria-label={label}>
          <ShoppingCart size={16} className={inCart ? 'text-[#7C5CFC]' : 'text-white/55 hover:text-white/70'} />
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={handleClick}
      className={className || `inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold transition-colors ${
        inCart
          ? 'bg-[#7C5CFC]/20 text-[#7C5CFC] border border-[#7C5CFC]/30'
          : 'bg-white/[0.06] text-white/80 border border-white/10 hover:bg-white/[0.1]'
      }`}
      aria-label={label}
    >
      <ShoppingCart size={15} />
      {label}
    </button>
  );
}

// ── 장바구니 사이드 패널 (헤더 아이콘 + 슬라이드) ──
export function CartPanel({ onOpen }: { onOpen?: () => void } = {}) {
  if (!isCartEnabled()) return null;
  return <CartPanelInner onOpen={onOpen} />;
}

function CartPanelInner({ onOpen }: { onOpen?: () => void }) {
  const { items, remove, clear, loading } = useCart();
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const c = (t as { cart?: Record<string, string> }).cart || {};
  const [isOpen, setIsOpen] = useState(false);
  const [showCheckout, setShowCheckout] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  // Cream: list and checkout each start at the top of the panel with focus on its title (scroll list no. 9).
  const titleRef = useRef<HTMLHeadingElement>(null);
  const checkoutOnScreen = useRef(showCheckout);
  useEffect(() => {
    if (checkoutOnScreen.current === showCheckout) return;
    checkoutOnScreen.current = showCheckout;
    if (!isOpen || !creamScope()) return;
    panelRef.current?.scrollTo?.({ top: 0 });
    titleRef.current?.focus({ preventScroll: true });
  }, [showCheckout, isOpen]);

  return (
    <>
      {/* 트리거 (헤더 아이콘) */}
      <button
        onClick={() => { onOpen?.(); setIsOpen(true); }}
        className="relative inline-flex min-w-[44px] min-h-[44px] items-center justify-center rounded-ec-sm text-ec-ink-2 transition-colors hover:text-ec-ink hover:bg-ec-page"
        aria-label={c.title || 'Cart'}
      >
        <ShoppingCart size={20} />
        {items.length > 0 && (
          <span className="absolute top-1 right-1 w-4 h-4 bg-ec-brand rounded-full text-[9px] font-bold text-ec-on-brand flex items-center justify-center">
            {items.length}
          </span>
        )}
      </button>

      {/* 슬라이드 패널 — createPortal 로 document.body 렌더: 헤더의 transform/filter(브랜드 글로우) 조상에
          position:fixed 가 갇혀 화면 전체를 못 덮고 본문이 잘리던 사고 방지 (2026-06-11). */}
      {isOpen && createPortal(
        // Use the existing full-screen modal layer, above header and mobile booking chrome.
        <div className={`fixed inset-0 z-[10000] bg-black/50 backdrop-blur-sm${creamScope()}`}>
          <div
            ref={panelRef}
            className="absolute right-0 top-0 h-full w-full max-w-sm bg-[#0c1220] border-l border-white/10 shadow-2xl animate-slide-in-right overflow-y-auto customer-cart-panel"
          >
            <div className="sticky top-0 z-10 bg-[#0c1220]/95 backdrop-blur-sm border-b border-white/10 p-4 flex items-center justify-between customer-cart-header">
              <div className="flex items-center gap-2">
                <ShoppingCart size={18} className="text-[#7C5CFC] customer-cart-icon" />
                <h2 ref={titleRef} tabIndex={creamScope() ? -1 : undefined} className="text-white font-semibold text-lg customer-cart-title">{c.title || 'Cart'}</h2>
                <span className="text-white/55 text-sm">({items.length})</span>
              </div>
              <button onClick={() => setIsOpen(false)} aria-label={t.a11y?.close || 'Close'} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-1.5 rounded-lg hover:bg-white/10">
                <X size={18} className="text-white/50" />
              </button>
            </div>

            {!user && (
              <div className="mx-4 mt-4 p-3 rounded-lg bg-[#7C5CFC]/10 border border-[#7C5CFC]/20">
                <p className="text-xs text-[#7C5CFC] customer-cart-note">
                  {c.signInHint || '💡 Sign in to keep your cart across devices'}
                </p>
              </div>
            )}

            {/* 🔴 순서 주의: showCheckout 을 items.length===0 보다 **먼저** 판정한다.
                결제 완료/PAYMENT_REVIEW 후 CartCheckout 이 장바구니를 비우는데(중복결제 방지),
                empty 분기가 앞서면 그 순간 CartCheckout 이 언마운트되어 결과 화면(성공 안내,
                그리고 "다시 결제하지 마세요" 경고)이 아예 렌더되지 않는다.
                showCheckout 은 아래 item 목록 분기에서만 true 가 되므로(= items 존재가 전제)
                빈 장바구니로 체크아웃 화면에 갇힐 일은 없다. */}
            {/* 결제 화면은 계정이 바뀌어 새 장바구니를 읽는 동안에도 둔다 — 왜 멈췄는지 알리는 말이 그 화면에 있다. */}
            {loading && !showCheckout ? (
              <div className="flex items-center justify-center py-20">
                <div className="w-6 h-6 border-2 border-[#7C5CFC] border-t-transparent animate-spin rounded-full" />
              </div>
            ) : showCheckout ? (
              <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="w-6 h-6 border-2 border-[#7C5CFC] border-t-transparent animate-spin rounded-full" /></div>}>
                <CartCheckout
                  onClose={() => { setShowCheckout(false); setIsOpen(false); }}
                  onBack={() => setShowCheckout(false)}
                />
              </Suspense>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-white/55">
                <ShoppingCart size={40} className="mb-3 opacity-30" />
                <p className="text-sm">{c.empty || 'Your cart is empty'}</p>
              </div>
            ) : (
              <div className="p-4 space-y-3">
                {items.map(item => (
                  <div
                    key={item.id}
                    className="group bg-white/[0.04] rounded-xl p-3 border border-white/5 hover:border-[#7C5CFC]/30 transition-all customer-cart-item"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-white text-sm font-medium break-words customer-cart-item-name">
                          {item.displayName?.includes(' → ') || item.booking?.memo?.startsWith('Charter: ')
                            ? <Suspense fallback="…"><CartRideTitle name={item.displayName} lang={language} /></Suspense>
                            : item.displayName}
                        </p>
                        {cartPickupTime(item.booking) ? <p className="text-white/60 text-xs customer-cart-item-pickup">{cartPickupLabel(language)}: {cartPickupTime(item.booking)} KST</p> : null}
                        <div className="flex items-center gap-2 mt-1.5">
                          {cartDisplayUsd(item) !== null ? (
                            <span className="text-[#C4956A] font-semibold text-sm customer-cart-price">${cartDisplayUsd(item)}</span>
                          ) : null}
                          <span className="text-white/55 text-[10px] customer-cart-meta">
                            {item.booking?.passengers && t.charterWizard?.maxUnit
                              ? `${item.booking.passengers}${language === 'en' ? ' ' : ''}${t.charterWizard.maxUnit}`
                              : null}
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={() => remove(item.id)}
                        className="p-1.5 rounded-lg opacity-0 group-hover:opacity-100 hover:bg-red-500/10 transition-all customer-cart-remove"
                        aria-label={c.remove || 'Remove'}
                      >
                        <Trash2 size={14} className="text-red-400/60" />
                      </button>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 text-white/55 text-[10px] customer-cart-meta">
                      <Calendar size={10} />
                      <span>{cartPickupTime(item.booking) && `${cartAddedLabel(language)} `}{new Date(item.addedAt).toLocaleDateString()}</span>
                    </div>
                  </div>
                ))}

                {/* PR2e: 결제 트리거 — showCheckout 시 위 분기에서 CartCheckout(검수)만 렌더(단순 목록 숨김). */}
                <div className="pt-1 space-y-2">
                  <button
                    onClick={() => setShowCheckout(true)}
                    className="w-full py-3 rounded-xl text-sm font-bold text-white bg-[#7C5CFC] hover:bg-[#6a4ce0] transition-colors customer-cart-checkout"
                  >
                    {c.checkout || 'Proceed to checkout'}
                  </button>
                  <button
                    onClick={() => clear()}
                    className="text-xs text-red-400/70 hover:text-red-400 inline-flex items-center gap-1 customer-cart-clear"
                  >
                    <Trash2 size={12} /> {c.clear || 'Clear cart'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}

      <style>{`
        @keyframes slide-in-right {
          from { transform: translateX(100%); }
          to   { transform: translateX(0); }
        }
        .animate-slide-in-right {
          animation: slide-in-right 0.25s ease-out;
        }
      `}</style>
    </>
  );
}
