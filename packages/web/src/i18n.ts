/** 教科書の本体の言語（LANG）に合わせる。本体の外（お問い合わせ・規約のページ）では URL とブラウザの言語で決める */
export function lang(): 'ja' | 'en' {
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
