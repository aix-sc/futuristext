/**
 * 教科書の本体（app/mirai.html）が claude.ai で使っていた共有データベース（window.claude.use("db")）を、
 * Firestore で置き換える。本体の collection 名に app_ を付けた場所に読み書きする（例：added → app_added）。
 *
 * 本体が使う形だけを用意する：
 *   db.collection(name).add / .orderBy(f, dir) / .where(f, '==', v) / .onSnapshot(cb, err)
 *   db.doc(path).get / .set / .update / .delete / .onSnapshot(cb, err)
 *   取り出したもの：d.id, d.exists, d.data()
 * 書くときは _uid（書いた人）を付ける。読み書きできる範囲は firestore.rules で決める。
 */
import {
  type DocumentData,
  type DocumentSnapshot,
  type Query,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  type WhereFilterOp,
} from 'firebase/firestore';
import { auth, db } from './firebase';

const PREFIX = 'app_';
const mapPath = (path: string): string => {
  const parts = path.split('/').filter(Boolean);
  parts[0] = PREFIX + parts[0];
  return parts.join('/');
};

type Snap = { id: string; exists: boolean; data: () => DocumentData | undefined };
const wrapDoc = (d: DocumentSnapshot): Snap => ({ id: d.id, exists: d.exists(), data: () => d.data() });

function needUser(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw Object.assign(new Error('サインインが必要です'), { code: 'unauthenticated' });
  return uid;
}
/** Firestore は undefined を保存できないので落とす（本体のデータは JSON で表せるものだけ） */
const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? {}));
const stamp = (data: unknown): DocumentData => ({ ...clean(data as DocumentData), _uid: needUser() });

function makeQuery(name: string, q: Query) {
  return {
    orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') => makeQuery(name, query(q, orderBy(field, dir))),
    where: (field: string, op: string, value: unknown) => makeQuery(name, query(q, where(field, op as WhereFilterOp, value))),
    onSnapshot: (cb: (s: { docs: Snap[]; size: number; empty: boolean }) => void, err?: (e: unknown) => void) =>
      onSnapshot(
        q,
        (s) => {
          const docs = s.docs.map((d) => wrapDoc(d));
          cb({ docs, size: docs.length, empty: !docs.length });
        },
        (e) => err?.(e),
      ),
  };
}

function makeCollection(name: string) {
  const ref = collection(db, mapPath(name));
  return {
    ...makeQuery(name, ref),
    add: async (data: unknown) => {
      const r = await addDoc(ref, stamp(data));
      return { id: r.id };
    },
    doc: (id: string) => makeDoc(`${name}/${id}`),
  };
}

function makeDoc(path: string) {
  const ref = doc(db, mapPath(path));
  return {
    id: ref.id,
    get: async () => wrapDoc(await getDoc(ref)),
    set: (data: unknown, opts?: { merge?: boolean }) => setDoc(ref, stamp(data), opts?.merge ? { merge: true } : {}),
    update: (data: unknown) => updateDoc(ref, stamp(data)),
    delete: () => deleteDoc(ref),
    onSnapshot: (cb: (d: Snap) => void, err?: (e: unknown) => void) =>
      onSnapshot(
        ref,
        (d) => cb(wrapDoc(d)),
        (e) => err?.(e),
      ),
  };
}

export const appDb = {
  collection: makeCollection,
  doc: makeDoc,
};
