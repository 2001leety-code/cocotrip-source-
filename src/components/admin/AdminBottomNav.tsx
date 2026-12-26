import { useLayoutEffect, useSyncExternalStore } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CalendarDays, ChartNoAxesColumn, CreditCard, Inbox, LayoutGrid, ListChecks } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { adminNavCopy } from '@/lib/adminNavCopy';
import { isGlanceHome, onGlanceHomeChange } from '@/lib/controlHome';
import { useShortView } from '@/lib/shortView';
import { feelPresses } from '@/lib/pressFeel';
import '@/styles/control-skin.css';

const ITEMS = [
  { key: 'today', to: '/admin/ai-center', icon: ListChecks },
  { key: 'calendar', to: '/admin/calendar', icon: CalendarDays },
  { key: 'inquiries', to: '/admin/ai-center#ops-inbox', icon: Inbox },
  { key: 'payments', to: '/admin/payments', icon: CreditCard },
  { key: 'all', to: '/admin', icon: LayoutGrid },
] as const;

/** 새 첫 화면을 켜면 넷으로 줄인다. 문의와 결제는 생겼을 때 첫 화면 위로 올라온다. */
const GLANCE_ITEMS = [
  ITEMS[0],
  ITEMS[1],
  { key: 'numbers', to: '/admin/sales', icon: ChartNoAxesColumn },
  ITEMS[4],
] as const;

type Key = (typeof ITEMS)[number]['key'] | 'numbers';

const NUMBER_PAGES = new Set(['/admin/sales', '/admin/analytics', '/admin/promo-stats', '/admin/quality', '/admin/intent-classifier']);

function activeKey(pathname: string, hash: string): Key {
  if (pathname === '/admin/ai-center') return hash === '#ops-inbox' ? 'inquiries' : 'today';
  if (pathname === '/admin/claims') return 'inquiries';
  if (pathname === '/admin/calendar' || pathname === '/admin/all-bookings') return 'calendar';
  if (pathname === '/admin/payments' || pathname === '/admin/payment-reviews') return 'payments';
  return 'all';
}

function glanceKey(pathname: string): Key {
  if (pathname === '/admin/ai-center') return 'today';
  if (NUMBER_PAGES.has(pathname)) return 'numbers';
  return ['/admin/calendar', '/admin/all-bookings', '/admin/payments'].includes(pathname) ? 'calendar' : 'all';
}

/** 폰에서 엄지로 닿는 아래 메뉴. 넓은 화면에서는 숨긴다. */
export function AdminBottomNav() {
  const { pathname, hash, search } = useLocation();
  const copy = adminNavCopy[useLanguage().language];
  const glance = useSyncExternalStore(onGlanceHomeChange, isGlanceHome, () => false);
  const active = glance ? glanceKey(pathname) : activeKey(pathname, hash);
  const items = glance ? GLANCE_ITEMS : ITEMS;
  const view = new URLSearchParams(search).get('view');
  /** 새 모습의 화면(미리 보기도)에서는 메뉴도 같은 밤길 색. */
  const warm = useShortView() || (glance && view !== 'long') || view === 'glance';
  useLayoutEffect(() => {
    if (!warm) return;
    document.documentElement.dataset.warm = '';
    feelPresses();
    return () => { delete document.documentElement.dataset.warm; };
  }, [warm]);
  return (
    <nav aria-label={copy.nav} translate="no"
      className={`fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.1] bg-[#111318] pb-[env(safe-area-inset-bottom)] md:hidden ${warm ? 'cg-nav' : ''}`}>
      <ul className={`grid ${glance ? 'grid-cols-4' : 'grid-cols-5'}`}>
        {items.map(({ key, to, icon: Icon }) => (
          <li key={key}>
            <Link to={to} aria-current={active === key ? 'page' : undefined}
              onClick={() => { if (key === 'today' && pathname === '/admin/ai-center') window.scrollTo({ top: 0 }); }}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-300 ${active === key ? 'text-white' : 'text-slate-400'}`}>
              <Icon className={`h-5 w-5 ${active === key ? 'text-violet-300' : ''}`} aria-hidden="true" />
              <span className="max-w-full truncate px-0.5">{copy[key]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** 새 첫 화면이 넓은 화면에서 쓰는 옆 메뉴(control-glance.css 의 .cg-side). */
export function AdminSideNav() {
  const { pathname } = useLocation();
  const copy = adminNavCopy[useLanguage().language];
  const active = glanceKey(pathname);
  return (
    <nav aria-label={copy.nav} className="cg-side">
      {GLANCE_ITEMS.map(({ key, to, icon: Icon }) => (
        <Link key={key} to={to} aria-current={active === key ? 'page' : undefined}><Icon className="h-5 w-5" aria-hidden="true" />{copy[key]}</Link>
      ))}
    </nav>
  );
}
