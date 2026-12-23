import { Link, useLocation } from 'react-router-dom';
import { CalendarDays, CreditCard, Inbox, LayoutGrid, ListChecks } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { adminNavCopy } from '@/lib/adminNavCopy';

const ITEMS = [
  { key: 'today', to: '/admin/ai-center', icon: ListChecks },
  { key: 'calendar', to: '/admin/calendar', icon: CalendarDays },
  { key: 'inquiries', to: '/admin/ai-center#ops-inbox', icon: Inbox },
  { key: 'payments', to: '/admin/payments', icon: CreditCard },
  { key: 'all', to: '/admin', icon: LayoutGrid },
] as const;

function activeKey(pathname: string, hash: string): (typeof ITEMS)[number]['key'] {
  if (pathname === '/admin/ai-center') return hash === '#ops-inbox' ? 'inquiries' : 'today';
  if (pathname === '/admin/claims') return 'inquiries';
  if (pathname === '/admin/calendar' || pathname === '/admin/all-bookings') return 'calendar';
  if (pathname === '/admin/payments' || pathname === '/admin/payment-reviews') return 'payments';
  return 'all';
}

/** 폰에서 엄지로 닿는 아래 메뉴. 넓은 화면에서는 숨긴다. */
export function AdminBottomNav() {
  const { pathname, hash } = useLocation();
  const copy = adminNavCopy[useLanguage().language];
  const active = activeKey(pathname, hash);
  return (
    <nav aria-label={copy.nav} translate="no"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.1] bg-[#111318] pb-[env(safe-area-inset-bottom)] md:hidden">
      <ul className="grid grid-cols-5">
        {ITEMS.map(({ key, to, icon: Icon }) => (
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
