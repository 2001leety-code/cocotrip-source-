import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { LanguageProvider, type LanguageScope } from '@/hooks/useLanguage';
import { auth } from '@/lib/firebase-auth';
import { syncAdminMark } from '@/lib/languageAccess';
import { closeGuestChats } from '@/lib/guestChatCookies';

/** The owner's controller must not inherit a customer's last selected language. */
export function RouteLanguageProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  // Firebase's first call is its answer, not a loading state. An error says nothing about who this is, so the mark
  // stays. Not useAuth(): that would add its token-refresh timer to the whole app.
  useEffect(() => {
    void closeGuestChats();
    return onAuthStateChanged(auth, user => {
      if (user) void closeGuestChats(true);
      syncAdminMark(user);
    }, () => {});
  }, []);
  const scope: LanguageScope = pathname === '/admin' || pathname.startsWith('/admin/') ? 'admin' : 'customer';
  // Re-read the correct preference when crossing the admin/customer boundary,
  // including SPA navigation. Ordinary navigation inside either scope is stable.
  // Policy pages share the customer scope on purpose: another key would rebuild the app and drop a half-filled form.
  return <LanguageProvider key={scope} scope={scope} pathname={pathname}>{children}</LanguageProvider>;
}
