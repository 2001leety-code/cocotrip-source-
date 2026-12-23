/** 폰에서는 표의 한 줄을 카드 하나로 보여 준다(칸 이름은 data-label). 768px 부터는 보통 표 그대로. */
export const PHONE_TABLE = 'max-md:block';
export const PHONE_HEAD = 'max-md:hidden';
export const PHONE_ROW = 'max-md:block max-md:space-y-1.5 max-md:px-4 max-md:py-4';
export const PHONE_CELL = 'max-md:flex max-md:max-w-none max-md:items-center max-md:justify-between max-md:gap-4 max-md:whitespace-normal max-md:p-0 max-md:text-right max-md:text-[13px] max-md:[overflow-wrap:anywhere] max-md:before:shrink-0 max-md:before:font-normal max-md:before:text-slate-400 max-md:before:content-[attr(data-label)]';
