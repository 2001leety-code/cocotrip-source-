import { Link, useLocation } from 'react-router-dom';
import { Home, Package, Sparkles, Luggage } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';

/**
 * 아래 메뉴는 네 개 (운영자 2026-12-28: "하단메뉴가 너무많아"). 여섯 개였을 때의 나머지 둘은 겹쳤다.
 *  - 지도(/map): 저장한 일정의 지도. 일정을 열면 같은 지도가 그 안에 있고, 위쪽 ☰ 메뉴의 '경로 지도'로도 간다.
 *  - 마이(/mypage): 위쪽 ☰ 메뉴 맨 위. 로그인도 거기와 '내 여행'에서 한다.
 */
export function MobileBottomNav() {
  const { pathname } = useLocation();
  const { t } = useLanguage();
  const homeChrome = pathname === '/' ? ' home-dope-chrome' : '';
  const nav = t.nav as Record<string, string | undefined>;

  const items = [
    { to: '/',         also: [],                                  Icon: Home,     label: nav.home || 'Home' },
    { to: '/tours',    also: [],                                  Icon: Package,  label: nav.tours || 'Tours' },
    { to: '/planner',  also: [],                                  Icon: Sparkles, label: nav.planShort || 'Plan a trip' },
    { to: '/my-plans', also: ['/map', '/mypage', '/booking/manage'], Icon: Luggage, label: nav.tripsShort || 'My trips' },
  ];
  const isActive = (to: string, also: string[]) => to === '/'
    ? pathname === '/'
    : [to, ...also].some((path) => pathname === path || pathname.startsWith(`${path}/`));

  // Korea Editorial Concierge (2026-08-10): one paper surface, no dark/light
  // fork. Active state = a 2px rule at the top of the tab plus ink weight —
  // the same "rule, not pill" language the desktop nav uses.
  return (
    <nav
      className={`ec-root ec-no-print mobile-bottom-nav fixed bottom-0 left-0 right-0 z-[200] md:hidden border-t border-ec-line${homeChrome}`}
      style={{
        background: 'var(--ec-surface-shell-solid)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
      aria-label={nav.navigation || 'Navigation'}
    >
      <div className="flex items-stretch h-[56px]">
        {items.map(({ to, also, Icon, label }) => {
          const active = isActive(to, also);
          return (
            <Link
              key={to}
              to={to}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-[3px] flex-1 min-w-0 transition-colors duration-ec-base ease-ec-standard ${
                active ? 'text-ec-brand' : 'text-ec-ink-3'
              }`}
            >
              {active && <span aria-hidden className="absolute top-0 left-5 right-5 h-[2px] bg-ec-brand" />}
              <Icon className="w-[22px] h-[22px]" aria-hidden />
              <span className={`text-[12px] leading-tight truncate max-w-full px-0.5 ${active ? 'font-bold' : 'font-medium'}`}>
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** 하단 네비 높이만큼 콘텐츠 여백 확보 — 페이지 레이아웃 맨 아래에 배치 */
export function MobileBottomSpacer() {
  const location = useLocation();
  if (location.pathname.startsWith('/admin') || location.pathname === '/driver' || location.pathname === '/community' || location.pathname.startsWith('/community/')) return null;
  return <div className="md:hidden h-[72px]" />;
}
