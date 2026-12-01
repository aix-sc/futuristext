/**
 * 設定の画面（本体の「設定」＝#setBody）に、層の設定を足す。
 * - 読み上げ中にページを切り替えたとき：ページに応じて変える／続ける（既定）／止める（mirai.ttsPage）
 *   本体の読み上げは、この値を見て動く（scripts/assemble.mjs の ttsPageMode）。
 */
import { L } from './i18n';

const KEY = 'mirai.ttsPage';
type Mode = 'follow' | 'continue' | 'stop';

function getMode(): Mode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'follow' || v === 'stop') return v;
  } catch {
    /* 保存できない環境 */
  }
  return 'continue';
}

function build(): HTMLElement {
  const sec = document.createElement('section');
  sec.className = 'set-row';
  sec.id = 'ftTtsPage';
  const paint = () => {
    const cur = getMode();
    const opts: [Mode, string][] = [
      ['follow', L('ページに応じて変える', 'Follow the page')],
      ['continue', L('ページが変わっても再生を続ける', 'Keep playing')],
      ['stop', L('ページが変わったら再生を止める', 'Stop playing')],
    ];
    sec.innerHTML = '';
    const h = document.createElement('h2');
    h.textContent = L('読み上げ中にページを切り替えたとき', 'When you change pages while reading aloud');
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = L(
      '「読む」のタブや読み物を切り替えたときに、読み上げをどうするかを選びます。この設定はこのブラウザに保存されます。',
      'Choose what reading aloud does when you switch tabs in Read or change stories. Saved in this browser.',
    );
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.setAttribute('role', 'group');
    for (const [v, label] of opts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.setAttribute('aria-pressed', String(v === cur));
      b.onclick = () => {
        try {
          localStorage.setItem(KEY, v);
        } catch {
          /* 保存できない環境 */
        }
        paint();
      };
      seg.append(b);
    }
    sec.append(h, note, seg);
  };
  paint();
  window.addEventListener('langchange', paint);
  return sec;
}

let host: HTMLElement | null = null;
/** 設定の画面が描き直されたら、いちばん下に差し直す */
export function ensureLayerSettings(): void {
  const body = document.getElementById('setBody');
  if (!body || body.hidden) return;
  host ??= build();
  if (body.lastElementChild !== host) body.append(host);
}
