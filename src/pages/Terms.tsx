import '@/styles/home-dope.css';
import '@/styles/home-dope-static.css';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { customerThemeClass } from '@/lib/customerNight';
import { PageHead } from '@/components/page-head/PageHead';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-info.css';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { useLanguage } from '@/hooks/useLanguage';
import { useIsMobile } from '@/hooks/use-mobile';
import { usePageMeta } from '@/hooks/usePageMeta';

// ── 다국어 콘텐츠 ──────────────────────────────────────
const CONTENT = {
  en: {
    pageTitle: 'Terms of Service',
    articles: [
      {
        title: 'Article 1 (Purpose)',
        body: "These terms and conditions aim to stipulate the conditions and procedures for using all travel-related services provided by 주식회사 코코트립 (COCOTRIP, hereinafter referred to as the 'Company').",
      },
      {
        title: 'Article 2 (Booking Method)',
        body: "1. Customers can book travel services through the 'Company' website, phone, or email.\n\n2. When booking, customers must provide accurate traveler information (name, contact information, email, etc.).\n\n3. After the booking request, a 'Company' representative will check availability and provide guidance. The booking is confirmed only after payment is completed.",
      },
      {
        title: 'Article 3 (Fees and Payment)',
        body: '1. Fees for all travel products follow the prices specified on the website and must be paid through designated payment methods (PayPal, bank transfer, etc.).\n\n2. Fees specify included items (vehicle, guide, entrance fees, etc.) and excluded items for each product, so please check them when booking.\n\n3. The amount shown at checkout must be paid before the booking is confirmed; otherwise, the booking may be automatically canceled. When checkout shows a deposit, only the deposit is paid then, and the balance shown there is paid on the day of the service.',
      },
      {
        title: 'Article 4 (Cancellation and Refund Policy)',
        body: 'Cancellations and refunds for travel services are processed according to the following regulations:',
        list: [
          'Cancellation 24 hours or more before the tour start time: Full refund',
          'Cancellation within 24 hours of the tour start time, or no-show: No refund',
          'In case of cancellation due to force majeure such as natural disasters, it will be handled through mutual consultation.',
        ],
      },
      {
        title: 'Article 5 (Seoul Food Map Pass)',
        body: '1. While the Seoul food map is open, one AI Trip Planner payment includes the full map for 60 days, counted from the time the purchase is registered to the customer\'s account. It is a one-time payment and does not renew.\n\n2. The full map opens only on the account that paid. It is not included in plans received with a free coupon.\n\n3. Refunds follow the notice shown at checkout. If the planner payment is refunded, the map pass ends with it.\n\n4. The \'Company\' may add, correct or remove places to keep the map accurate. Prices, opening hours and closed days are set by each shop and may change after the check date shown on the map.',
      },
      {
        title: 'Article 6 (AI Plan Viewing Period)',
        body: '1. An AI plan can be changed or regenerated until the last day of the trip, and viewed until one month after the trip ends. If the plan is bought after the trip dates, both periods count from the day of purchase. Dates follow Korea time.\n\n2. These periods apply only to plans whose dates were shown on the checkout screen before purchase. Plans bought before that have no viewing limit under this Article.\n\n3. If the trip dates change when a plan is regenerated, the periods follow the new dates.\n\n4. A PDF saved during the viewing period stays with the customer. After the period ends, the plan page and its shared links no longer open.',
      },
    ],
  },
  ko: {
    pageTitle: '이용약관',
    articles: [
      {
        title: '제1조 (목적)',
        body: "이 약관은 주식회사 코코트립(이하 '회사')이 제공하는 여행 관련 모든 서비스의 이용 조건 및 절차를 규정하는 것을 목적으로 합니다.",
      },
      {
        title: '제2조 (예약 방법)',
        body: "1. 고객은 '회사' 웹사이트, 전화 또는 이메일을 통해 여행 서비스를 예약할 수 있습니다.\n\n2. 예약 시 고객은 정확한 여행자 정보(성명, 연락처, 이메일 등)를 제공해야 합니다.\n\n3. 예약 요청 후 '회사' 담당자가 가용 여부를 확인하고 안내를 드립니다. 결제가 완료된 후에만 예약이 확정됩니다.",
      },
      {
        title: '제3조 (요금 및 결제)',
        body: '1. 모든 여행 상품의 요금은 웹사이트에 명시된 가격을 따르며, 지정된 결제 수단(PayPal, 계좌이체 등)을 통해 결제해야 합니다.\n\n2. 요금은 각 상품별로 포함 사항(차량, 가이드, 입장료 등)과 불포함 사항이 명시되어 있으므로 예약 시 확인하시기 바랍니다.\n\n3. 결제 화면에 표시된 금액은 예약 확정 전에 결제되어야 하며, 그렇지 않을 경우 예약이 자동 취소될 수 있습니다. 결제 화면에 보증금이 표시된 상품은 보증금만 먼저 결제하고, 함께 표시된 잔금은 이용 당일에 냅니다.',
      },
      {
        title: '제4조 (취소 및 환불 정책)',
        body: '여행 서비스의 취소 및 환불은 아래 규정에 따라 처리됩니다:',
        list: [
          '투어 시작 24시간 이상 전 취소: 전액 환불',
          '투어 시작 24시간 이내 취소 또는 노쇼: 환불 불가',
          '천재지변 등 불가항력에 의한 취소 시 상호 협의하여 처리합니다.',
        ],
      },
      {
        title: '제5조 (서울 맛집 지도 이용권)',
        body: '1. 서울 맛집 지도가 열려 있는 동안, AI 여행 플래너를 한 번 결제하면 전체 지도를 60일 동안 볼 수 있습니다. 60일은 구매가 고객 계정에 등록된 때부터 셉니다. 한 번만 결제되며 자동으로 연장되지 않습니다.\n\n2. 전체 지도는 결제한 계정에서만 열립니다. 무료 쿠폰으로 받은 플랜에는 포함되지 않습니다.\n\n3. 환불은 결제 화면의 안내를 따릅니다. 플래너 결제가 환불되면 지도 이용권도 함께 끝납니다.\n\n4. \'회사\'는 지도를 정확하게 유지하기 위해 가게를 더하거나 고치거나 뺄 수 있습니다. 가격, 영업시간, 휴무일은 각 가게가 정하며 지도에 적힌 확인 날짜 뒤에 바뀔 수 있습니다.',
      },
      {
        title: '제6조 (AI 플랜 이용 기간)',
        body: '1. AI 플랜은 여행 마지막 날까지 고치거나 다시 만들 수 있고, 여행이 끝난 뒤 한 달까지 볼 수 있습니다. 여행 날짜가 지난 뒤에 산 플랜은 산 날부터 셉니다. 날짜는 한국 시간을 따릅니다.\n\n2. 이 기간은 결제 화면에서 구매 전에 기간을 안내받은 플랜에만 적용됩니다. 그 전에 산 플랜에는 이 조의 보기 기한이 없습니다.\n\n3. 다시 만들면서 여행 날짜가 바뀌면 기간도 새 날짜를 따릅니다.\n\n4. 보는 기간에 저장한 PDF는 고객이 계속 가지고 있을 수 있습니다. 기간이 끝나면 플랜 화면과 공유 링크는 열리지 않습니다.',
      },
    ],
  },
  ja: {
    pageTitle: '利用規約',
    articles: [
      {
        title: '第1条（目的）',
        body: "本規約は、주식회사 코코트립（COCOTRIP、以下「当社」）が提供する旅行関連の全サービスの利用条件および手続きを規定することを目的とします。",
      },
      {
        title: '第2条（予約方法）',
        body: "1. お客様は当社のウェブサイト、電話、またはメールを通じて旅行サービスをご予約いただけます。\n\n2. ご予約の際は、正確な旅行者情報（氏名、連絡先、メールアドレスなど）をご提供ください。\n\n3. ご予約リクエスト後、当社担当者が空き状況を確認しご案内いたします。お支払い完了後にご予約が確定されます。",
      },
      {
        title: '第3条（料金およびお支払い）',
        body: '1. すべての旅行商品の料金はウェブサイトに掲載された価格に従い、指定のお支払い方法（PayPal、銀行振込など）で決済いただきます。\n\n2. 各商品ごとに含まれるもの（車両、ガイド、入場料など）と含まれないものが明記されておりますので、ご予約時にご確認ください。\n\n3. お支払い画面に表示された金額は、予約確定前にお支払いいただく必要があります。完了しない場合、ご予約は自動的にキャンセルされる場合があります。お支払い画面に予約金が表示された商品は、予約金のみを先にお支払いいただき、あわせて表示された残金は利用当日にお支払いいただきます。',
      },
      {
        title: '第4条（キャンセルおよび返金ポリシー）',
        body: '旅行サービスのキャンセルおよび返金は、以下の規定に従って処理されます：',
        list: [
          'ツアー開始24時間以上前のキャンセル：全額返金',
          'ツアー開始24時間以内のキャンセルまたはノーショー：返金不可',
          '天災などの不可抗力によるキャンセルの場合は、双方の協議により対応いたします。',
        ],
      },
      {
        title: '第5条（ソウル グルメマップ利用権）',
        body: '1. ソウル グルメマップの公開中は、AI旅行プランナーを1回お支払いいただくと、全店のマップを60日間ご覧いただけます。60日間は、ご購入がお客様のアカウントに登録された時点から数えます。一回払いで、自動更新はありません。\n\n2. 全店のマップは、お支払いいただいたアカウントでのみ開きます。無料クーポンで受け取ったプランには含まれません。\n\n3. 返金はお支払い画面の案内に従います。プランナーのお支払いが返金された場合、マップの利用権も終了します。\n\n4. 当社は、マップを正確に保つため、店舗を追加、修正、削除することがあります。価格、営業時間、定休日は各店舗が決めるもので、マップに記載の確認日以降に変わることがあります。',
      },
      {
        title: '第6条（AIプランの利用期間）',
        body: '1. AIプランは、旅行の最終日まで編集・再生成ができ、旅行終了後1か月まで閲覧できます。旅行日を過ぎてから購入したプランは、購入日から数えます。日付は韓国時間に従います。\n\n2. この期間は、購入前にお支払い画面で期間をご案内したプランにのみ適用されます。それ以前に購入したプランには、本条による閲覧期限はありません。\n\n3. 再生成の際に旅行日が変わった場合、期間も新しい日付に従います。\n\n4. 閲覧期間中に保存したPDFは、その後もお客様がお持ちいただけます。期間が終わると、プランのページと共有リンクは開かなくなります。',
      },
    ],
  },
  zh: {
    pageTitle: '服务条款',
    articles: [
      {
        title: '第一条（目的）',
        body: '本条款旨在规定使用주식회사 코코트립（COCOTRIP，以下简称"公司"）提供的所有旅行相关服务的条件和程序。',
      },
      {
        title: '第二条（预订方式）',
        body: '1. 客户可通过本公司网站、电话或电子邮件预订旅行服务。\n\n2. 预订时，客户须提供准确的旅行者信息（姓名、联系方式、电子邮箱等）。\n\n3. 预订请求提交后，公司工作人员将确认可用性并提供指导。仅在付款完成后预订才会确认。',
      },
      {
        title: '第三条（费用及支付）',
        body: '1. 所有旅行产品的费用按网站上标明的价格执行，须通过指定支付方式（PayPal、银行转账等）支付。\n\n2. 各产品的费用明确标注了包含项目（车辆、导游、门票等）和不包含项目，请在预订时确认。\n\n3. 付款页面显示的金额须在预订确认前支付，否则预订可能被自动取消。付款页面显示订金的产品，仅需先支付订金，同时显示的余款在使用当天支付。',
      },
      {
        title: '第四条（取消与退款政策）',
        body: '旅行服务的取消和退款按以下规定处理：',
        list: [
          '旅游开始24小时以上前取消：全额退款',
          '旅游开始24小时内取消或未出席：不予退款',
          '因自然灾害等不可抗力取消时，双方协商处理。',
        ],
      },
      {
        title: '第五条（首尔美食地图使用权）',
        body: '1. 在首尔美食地图开放期间，支付一次AI行程规划即可查看完整地图60天。60天从购买记录登记到客户账号时开始计算。一次付清，不会自动续费。\n\n2. 完整地图仅在付款账号中打开。使用免费优惠券获得的行程不包含地图。\n\n3. 退款按付款页面的说明处理。行程规划的付款退款后，地图使用权同时结束。\n\n4. 为保持地图准确，公司可能增加、修改或删除店铺。价格、营业时间和休息日由各店铺决定，在地图标注的确认日期之后可能发生变化。',
      },
      {
        title: '第六条（AI行程的使用期限）',
        body: '1. AI行程可在旅行最后一天之前（含当天）修改或重新生成，并可在旅行结束后一个月内查看。若在旅行日期之后购买，则从购买日起计算。日期以韩国时间为准。\n\n2. 上述期限仅适用于购买前已在付款页面显示期限的行程。此前购买的行程不受本条查看期限限制。\n\n3. 重新生成时如果更改了旅行日期，期限也随新日期变更。\n\n4. 在查看期限内保存的PDF可由客户继续保留。期限结束后，行程页面和分享链接将无法打开。',
      },
    ],
  },
};

type ArticleData = (typeof CONTENT)['en']['articles'][number];

/** Wrapper labels only (2026-10-11, home vocabulary). The legal text above is untouched. */
const LABELS = {
  ko: { kicker: '법적 고지', article: '조항' },
  en: { kicker: 'Legal', article: 'Article' },
  ja: { kicker: '法的情報', article: '条項' },
  zh: { kicker: '法律信息', article: '条款' },
};

const num = (i: number) => String(i + 1).padStart(2, '0');

const PageSection = ({ index, title, chip, children }: { index: number; title: string; chip: string; children: ReactNode }) => (
  <section id={`article-${index + 1}`} className="scroll-mt-24 border-t border-ec-line p-5 first:border-t-0 md:p-8">
    <div className="flex items-start justify-between gap-4">
      <h2 className="ec-h3"><span className="ec-figure mr-2">{num(index)}</span>{title}</h2>
      <span className="ec-chip shrink-0">{chip}</span>
    </div>
    <div className="ec-body mt-4 max-w-[62ch] space-y-4 text-ec-ink-2">{children}</div>
  </section>
);

/** Table of contents in Home's service-row vocabulary; each row anchors to its article. */
const LegalToc = ({ label, titles, cream }: { label: string; titles: string[]; cream: boolean }) => (
  <nav aria-label={label} className={cream ? 'info-toc' : 'home-dope-services home-dope-rows mt-10'}>
    <ul className={cream ? 'info-toc__list' : 'home-dope-rows__list'}>
      {titles.map((title, i) => (
        <li key={i}>
          <a href={`#article-${i + 1}`} className={cream ? 'info-toc__row' : 'home-dope-row'}>
            <span className={cream ? 'info-toc__num' : 'home-dope-row__title'}>{num(i)}</span>
            <span className={cream ? 'info-toc__title' : 'home-dope-row__desc font-semibold'}>{title}</span>
            <ArrowRight className={cream ? 'info-toc__arrow' : 'home-dope-row__arrow'} aria-hidden />
          </a>
        </li>
      ))}
    </ul>
  </nav>
);

export default function Terms() {
  const { language, t, changeLanguage } = useLanguage();
  const isMobile = useIsMobile();
  const content = CONTENT[language as keyof typeof CONTENT] ||CONTENT.en;
  const labels = LABELS[language as keyof typeof LABELS] || LABELS.en;

  usePageMeta({
    title: content.pageTitle,
    description: t.pageMeta?.terms?.description ||'CocoTrip terms of service — booking, payment, cancellation and refund policies.',
  });

  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';

  return (
    <div className={cream ? 'info-legal min-h-screen' : isMobile ? 'm-page' : 'min-h-screen bg-[#0a0b14]'}>
      <Header language={language} t={t} onLanguageChange={changeLanguage} />
      <main className={cream ? 'ec-root info-legal__main' : 'ec-root home-dope home-dope--static'} lang={language}>
        {cream && (
          <PageHead language={language}>
            <p className="ph-eyebrow">{labels.kicker} · {content.pageTitle}</p>
            <h1 className="ph-title">{content.pageTitle}</h1>
          </PageHead>
        )}
        <section className={cream ? 'info-legal__top' : 'border-b border-ec-line bg-ec-sunken'}>
          <div className={cream ? 'ec-container-wide' : 'ec-container-wide py-12 md:py-16'}>
            {!cream && <p className="ec-eyebrow home-dope-eyebrow">{labels.kicker} · {content.pageTitle}</p>}
            {!cream && <h1 className="ec-h2 mt-4">{content.pageTitle}</h1>}
            <LegalToc label={content.pageTitle} titles={content.articles.map((a) => a.title)} cream={cream} />
          </div>
        </section>
        <div className="ec-container-wide py-12 md:py-16">
          <article className="ec-card max-w-4xl p-0">
            {content.articles.map((article: ArticleData, idx: number) => (
              <PageSection key={idx} index={idx} title={article.title} chip={labels.article}>
                {article.body.split('\n\n').map((paragraph, pIdx) => (
                  <p key={pIdx}>{paragraph}</p>
                ))}
                {'list' in article && (article as ArticleData & { list?: string[] }).list && (
                  <ul className={`list-disc list-inside space-y-2 ${isMobile && !cream ? 'text-white/75' : ''}`}>
                    {((article as ArticleData & { list?: string[] }).list!).map((item: string, i: number) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                )}
              </PageSection>
            ))}
          </article>
        </div>
      </main>
      {!isMobile && <Footer t={t} />}
    </div>
  );
}
