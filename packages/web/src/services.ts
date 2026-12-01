/**
 * 本体が claude.ai で使っていたコネクタ（window.claude.use("mcp")）とファイル置き場（use("assets")）を、公開版の仕組みで置き換える。
 *   Gmail（採点結果・依頼への返信・読み物の紹介）→ Cloud Functions の mail（運営のアドレスから送る）
 *   Google Sheets（依頼の一覧の保存）→ CSV ファイルのダウンロード
 *   アプリ内ブラウザ（再検索）→ 公開版では使えない（呼ばれたら「つながっていない」と返す）
 *   ファイルの添付 → Firebase Storage（attachments/<uid>/…）
 */
import { httpsCallable } from 'firebase/functions';
import { deleteObject, getDownloadURL, ref as sref, uploadBytes } from 'firebase/storage';
import { auth, fns, storage, track } from './firebase';

type ToolErr = { code: string; message?: string; retryable?: boolean };
const fail = (code: string, message = ''): never => {
  throw { code, message, retryable: false } as ToolErr;
};

function downloadCsv(values: unknown[][]): void {
  const cell = (v: unknown) => {
    const t = String(v ?? '');
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const csv = '\ufeff' + values.map((row) => row.map(cell).join(',')).join('\r\n');
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${stamp}_futuristext_requests.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

export const mcpShim = {
  async callTool(server: string, tool: string, input: Record<string, unknown> = {}): Promise<{ payload: Record<string, unknown> }> {
    if (server === 'Gmail' && (tool === 'send_message' || tool === 'create_draft')) {
      try {
        const r = await httpsCallable(fns, 'mail')({
          mode: tool === 'create_draft' ? 'draft' : 'send',
          to: input.to,
          subject: input.subject,
          body: input.body,
        });
        track('mail_send', { mode: tool === 'create_draft' ? 'draft' : 'send' });
        return { payload: r.data as Record<string, unknown> };
      } catch (e) {
        const m = (e as { message?: string })?.message ?? '';
        return fail('tool_error', m === 'only_to_self' ? 'only_to_self' : m);
      }
    }
    if (server === 'Google Sheets' && tool === 'update_values') {
      const values = (input.values as unknown[][] | undefined) ?? [];
      downloadCsv(values);
      track('requests_csv', { rows: Math.max(values.length - 1, 0) });
      return { payload: { updatedRows: values.length } };
    }
    return fail('server_not_connected', `${server} is not available in the public version`);
  },
};

const EXT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
};

export const assetsShim = {
  async upload(blob: Blob): Promise<{ id: string; url: string; sizeBytes: number; contentType: string }> {
    const uid = auth.currentUser?.uid;
    if (!uid) return fail('not_granted', 'sign in');
    if (blob.size > 10 * 1024 * 1024) return fail('too_large', 'max 10MB');
    const type = blob.type || 'application/octet-stream';
    const ext = Object.entries(EXT_TYPES).find(([, t]) => t === type)?.[0] ?? (type.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '');
    const path = `attachments/${uid}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const r = sref(storage, path);
    await uploadBytes(r, blob, { contentType: type });
    return { id: path, url: await getDownloadURL(r), sizeBytes: blob.size, contentType: type };
  },
  async list(): Promise<{ assets: unknown[]; usage: Record<string, number> }> {
    return { assets: [], usage: {} };
  },
  async delete(id: string): Promise<void> {
    await deleteObject(sref(storage, id));
  },
};
