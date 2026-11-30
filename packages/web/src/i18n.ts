/** 教科書の本体の言語（LANG）に合わせる。本体の外（お問い合わせ・規約のページ）では URL とブラウザの言語で決める */
/** サインアップの案内などの層だけで選んだ言語。本体（後ろの教科書）は、案内を閉じるまで切り替えない */
let overlayLang: 'ja' | 'en' | null = null;
export function setOverlayLang(l: 'ja' | 'en' | null): void {
  overlayLang = l;
}
export const appLang = (): 'ja' | 'en' | null => {
  const v = (window as unknown as { __ftApp?: { lang: () => string } }).__ftApp?.lang();
  return v === 'ja' || v === 'en' ? v : null;
};

export function lang(): 'ja' | 'en' {
  if (overlayLang) return overlayLang;
  try {
    const v = (window as unknown as { __ftApp?: { lang: () => string } }).__ftApp?.lang() ?? null;
    if (v === 'en' || v === 'ja') return v;
  } catch {
    /* 本体の外 */
  }
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'en' || q === 'ja') return q;
  return (navigator.language || 'ja').toLowerCase().startsWith('ja') ? 'ja' : 'en';
}
export const L = (ja: string, en: string): string => (lang() === 'en' ? en : ja);
