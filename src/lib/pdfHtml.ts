import DOMPurify from 'dompurify';

// PDF 본문이 실제로 쓰는 태그와 속성만 남긴다. 배치용 class 와 inline style 은 그대로 지나간다.
const TAGS = [
  'a', 'b', 'br', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'hr', 'i', 'img', 'li', 'ol', 'p', 'span',
  'strong', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul',
];
const ATTRS = ['alt', 'class', 'colspan', 'href', 'rowspan', 'src', 'style'];
const IMAGE_DATA_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i;

// 템플릿 style 에는 없는 것들: 바깥 파일, 주석과 escape, 화면에 고정하는 배치.
const STYLE_SKIP_RE = /url|image|src\s*\(|element\s*\(|cross-fade|(?:var|attr|env)\s*\(|\/\*|\\|@|fixed|sticky/i;

type Purifier = {
  isSupported: boolean;
  sanitize: (html: string, config: Record<string, unknown>) => unknown;
  addHook: (name: string, hook: (node: Element, data: { attrName: string; attrValue: string; keepAttr: boolean }) => void) => void;
};

let purifier: Purifier | null = null;

// 가이드 글이 쓰는 기본 인스턴스에는 class/style 을 지우는 hook 이 걸려 있어, PDF 는 자기 인스턴스를 따로 만든다.
function pdfPurifier(): Purifier {
  if (!purifier) {
    const created = (DOMPurify as unknown as (w: Window) => Purifier)(window);
    created.addHook('uponSanitizeAttribute', (_node, data) => {
      const value = String(data.attrValue || '').trim();
      if (data.attrName === 'src' && !IMAGE_DATA_RE.test(value)) data.keepAttr = false;
      if (data.attrName === 'href' && !/^https?:\/\//i.test(value)) data.keepAttr = false;
      if (data.attrName === 'style' && STYLE_SKIP_RE.test(value)) data.keepAttr = false;
    });
    purifier = created;
  }
  if (!purifier.isSupported) throw new Error('PDF HTML cleaner unavailable');
  return purifier;
}

/** 여행 일정 글자로 만든 PDF HTML 을 화면에 붙이기 전에 정리한다. */
export function cleanPdfHtml(html: string): string {
  return String(pdfPurifier().sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRS,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    KEEP_CONTENT: true,
    RETURN_TRUSTED_TYPE: false,
  }));
}

// 꺾쇠는 전각 글자로, 큰따옴표는 여는 것과 닫는 것으로.
const plainText = (text: string) => text
  .replace(/</g, '\uff1c').replace(/>/g, '\uff1e')
  .replace(/(^|[\s([])"/g, '$1\u201c').replace(/"/g, '\u201d');

/**
 * 일정 자료 안의 글자를 PDF 템플릿에 넣기 좋은 글자로 바꾼 사본을 만든다.
 * 꺾쇠와 큰따옴표만 비슷한 글자로 바꾼다. 원본과 숫자, 날짜 객체는 그대로다. 이름표(키)도 화면에 찍히는 곳이 있어 같이 바꾼다.
 */
export function plainTextForPdf<T>(value: T): T {
  if (typeof value === 'string') return plainText(value) as T;
  if (Array.isArray(value)) return value.map((v) => plainTextForPdf(v)) as T;
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [plainText(k), plainTextForPdf(v)])) as T;
    }
  }
  return value;
}
