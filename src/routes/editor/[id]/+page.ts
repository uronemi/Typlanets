// 編集画面の中身はローカルのフォルダから読むので、サーバで描画しない。
export const ssr = false;

export const load = ({ params }: { params: { id: string } }) => {
  return { id: params.id };
};
