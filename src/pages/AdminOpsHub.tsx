import { motion } from 'framer-motion';
import { useSearchParams } from 'react-router-dom';
import DispatchTimeline from '@/components/admin/DispatchTimeline';
import TelegramLogs from '@/components/admin/TelegramLogs';
import ProfitSettlement from '@/components/admin/ProfitSettlement';
import ConversionFunnel from '@/components/admin/ConversionFunnel';
import ReviewManagement from '@/components/admin/ReviewManagement';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';

const TABS = [
  { id: 'dispatch', label: '배차' },
  { id: 'telegram', label: '기사 연락' },
  { id: 'profit', label: '정산' },
  { id: 'funnel', label: '방문·결제' },
  { id: 'review', label: '리뷰·문의' },
] as const;

type TabId = typeof TABS[number]['id'];

export default function AdminOpsHub() {
  // 탭은 주소가 정한다: 다른 화면에 갔다가 뒤로 와도 보던 탭이 그대로 남는다.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: TabId = TABS.some((t) => t.id === tabParam) ? (tabParam as TabId) : 'dispatch';
  const setActiveTab = (next: TabId) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  return (
    <div className="min-h-screen bg-[#111318] text-white">
      <AdminPageHeader title="배차와 정산" />
      <div className="mx-auto max-w-6xl px-4 pb-8 pt-2">
        {/* Tab Navigation */}
        <div className="-mx-4 mb-5 flex overflow-x-auto border-b border-white/[0.08] px-1 scrollbar-none">
          {TABS.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[48px] shrink-0 whitespace-nowrap border-b-2 px-3 text-[15px] font-semibold ${
                activeTab === tab.id
                  ? 'border-violet-300 text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
        >
          {activeTab === 'dispatch' && <DispatchTimeline />}
          {activeTab === 'telegram' && <TelegramLogs />}
          {activeTab === 'profit' && <ProfitSettlement />}
          {activeTab === 'funnel' && <ConversionFunnel />}
          {activeTab === 'review' && <ReviewManagement />}
        </motion.div>
      </div>
    </div>
  );
}
