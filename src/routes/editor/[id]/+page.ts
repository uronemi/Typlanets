// 編集画面の中身はブラウザの IndexedDB から読むので、サーバで描画しない。
// どのプロジェクトでも同じ画面になり、オフライン時は service worker が保存済みの画面を返せる。
export const ssr = false;

export const load = ({ params }: { params: { id: string } }) => {
  return { id: params.id };
};