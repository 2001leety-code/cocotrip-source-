// ShareButton: Web Share API + clipboard fallback + public/private toggle.
// Main ShareButton for OutroSlide, ShareMiniIcon for IntroSlide.
import { useState } from 'react';
import { Share2, Link2, Globe, Lock } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { trackShare } from '@/lib/analytics';
import { authFetch } from '@/lib/authFetch';
import { toast } from 'sonner';
import type { PlanDocument } from '../types';
import '@/styles/cream-plan-parts.css';
import { getPlanDetailDict } from '../types';
import { tripTitleForGuest } from '../../../../api/_shared/diet-dishes.js';

interface ShareButtonProps {
  planId: string;
  plan: PlanDocument;
  isOwner: boolean;
}

/** Fire-and-forget share reward call */
async function claimShareReward(
  planId: string,
  shareMethod: string,
  rewardLabel: string,
) {
  try {
    // 서버가 토큰(auth.uid)으로 본인+플랜 소유 확인 — body.userId 제거 (loyalty IDOR fix).
    const res = await authFetch('/api/loyalty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'earn-share',
        planId,
        shareMethod,
      }),
    });
    const data = await res.json();
    // 서버 규격은 { ok, data }. 하루 한도를 넘으면 earnedCoins 가 0 이다.
    if (data.ok && data.data?.earnedCoins > 0) {
      toast.success(rewardLabel || '+20 Trip Coins earned!');
    }
  } catch (e) {
    console.warn('[ShareButton] reward error:', e);
    // 리워드 실패해도 공유 자체는 성공 — 조용히
  }
}

export function ShareButton({ planId, plan, isOwner }: ShareButtonProps) {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const pd = getPlanDetailDict(t);
  const sh = pd.share || {};
  const [isPublic, setIsPublic] = useState<boolean>(plan?.isPublic || false);
  const [toggling, setToggling] = useState(false);

  const shareUrl = `https://cocotripkr.com/my-plans/${planId}?shared=1`;

  const handleShare = async () => {
    const title = tripTitleForGuest(plan, language) || 'Korea Trip';
    let shareMethod = '';

    if (navigator.share) {
      try {
        await navigator.share({ title, url: shareUrl });
        trackShare('native', planId);
        shareMethod = 'native';
      } catch (e: unknown) {
        if (e instanceof Error && e.name !== 'AbortError') console.warn('[ShareButton] share error:', e);
        return; // 사용자 취소/실패 시 포인트 지급 X
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareUrl);
        toast.success(sh.shareSuccess || 'URL copied!');
        trackShare('clipboard', planId);
        shareMethod = 'clipboard';
      } catch {
        toast.error((sh as Record<string, string>).shareCopyFail || 'Failed to copy URL');
        return;
      }
    }

    // 리워드 지급 (fire-and-forget, 소유자만)
    if (isOwner && user?.uid && shareMethod) {
      claimShareReward(planId, shareMethod, sh.shareReward);
    }
  };

  const handleToggle = async (checked: boolean) => {
    if (!isOwner || toggling) return;
    setToggling(true);
    try {
      await updateDoc(doc(db, 'plans', planId), { isPublic: checked });
      setIsPublic(checked);
      toast.success(checked
        ? (sh.sharePublic || 'Public')
        : (sh.sharePrivate || 'Private')
      );
    } catch (e) {
      console.error('[ShareButton] toggle error:', e);
      toast.error((sh as Record<string, string>).shareUpdateFail || 'Failed to update');
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="mt-4 space-y-3 plan-part">
      {/* Public/Private Toggle - owner only */}
      {isOwner && (
        <div className="flex items-center justify-between bg-white/[0.04] border border-white/[0.08] rounded-2xl p-4">
          <div className="flex items-center gap-3">
            {isPublic
              ? <Globe className="w-5 h-5 text-[#7C5CFC]" />
              : <Lock className="w-5 h-5 text-white/55" />
            }
            <div>
              <p className="text-sm font-semibold">
                {isPublic ? (sh.sharePublic || 'Public') : (sh.sharePrivate || 'Private')}
              </p>
              <p className="text-xs text-white/55">
                {isPublic
                  ? (sh.togglePublicConfirm || 'Anyone with the link can view')
                  : (sh.privateNotice || 'Only you can view this plan')
                }
              </p>
            </div>
          </div>
          <Switch
            checked={isPublic}
            onCheckedChange={handleToggle}
            disabled={toggling}
          />
        </div>
      )}

      {/* Share Button */}
      <button
        onClick={handleShare}
        disabled={isOwner && !isPublic}
        className="w-full py-4 rounded-2xl text-base font-bold text-white flex items-center justify-center gap-2 border border-[#7C5CFC]/30 bg-[#7C5CFC]/10 hover:bg-[#7C5CFC]/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <Share2 className="w-5 h-5 text-[#7C5CFC]" />
        {sh.shareButton || 'Share'}
      </button>
    </div>
  );
}

// Mini icon for IntroSlide
// #14 fix: 비공개 플랜(isPublic===false)이면 버튼 비활성화 + 토스트 안내.
// ShareButton(메인)은 isOwner && !isPublic 가드가 있으나 ShareMiniIcon은 누락됐었음.
export function ShareMiniIcon({ planId, plan, isOwner }: { planId: string; plan: PlanDocument; isOwner?: boolean }) {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const sh = (getPlanDetailDict(t).share || {}) as Record<string, string>;
  const isPublic = plan?.isPublic || false;

  const handleShare = async () => {
    // 소유자이고 비공개이면 링크 공유 차단 (받는 사람이 접근 거부됨)
    if (isOwner && !isPublic) {
      toast(sh.privateNotice || 'Only you can view this plan — make it public first.');
      return;
    }

    const shareUrl = `https://cocotripkr.com/my-plans/${planId}?shared=1`;
    const title = tripTitleForGuest(plan, language) || 'Korea Trip';
    let shareMethod = '';

    if (navigator.share) {
      try {
        await navigator.share({ title, url: shareUrl });
        trackShare('native_mini', planId);
        shareMethod = 'native_mini';
      } catch { /* AbortError ok */ }
    } else {
      try {
        await navigator.clipboard.writeText(shareUrl);
        toast.success(sh.shareSuccess || 'URL copied!');
        trackShare('clipboard_mini', planId);
        shareMethod = 'clipboard_mini';
      } catch { /* ok */ }
    }

    // 리워드 지급 (소유자만 — plan.uid == user.uid)
    if (user?.uid && plan?.uid === user.uid && shareMethod) {
      claimShareReward(planId, shareMethod, sh.shareReward);
    }
  };

  const disabled = isOwner && !isPublic;

  return (
    <button
      onClick={handleShare}
      disabled={disabled}
      data-testid="plan-share-mini"
      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-ec-line bg-ec-raised px-4 text-[14px] font-semibold text-ec-ink-2 transition-colors hover:border-ec-brand hover:text-ec-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ec-brand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
      aria-label={t.a11y?.share || 'Share'}
    >
      <Link2 className="h-4 w-4" aria-hidden />
      <span>{sh.shareButton || 'Share'}</span>
    </button>
  );
}
