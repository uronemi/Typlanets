export type Probe = { id: string; x: number; y: number }; // 単位は pt

// "28.35pt" のような文字列を数値にする
const toPt = (s: unknown) => parseFloat(String(s));

// query の結果（metadata の配列）から、プローブだけを取り出す
export function toProbes(items: any[]): Probe[] {
  return items
    .filter((it) => it?.value?.pos)
    .map((it) => ({
      id: String(it.value.id),
      x: toPt(it.value.pos.x),
      y: toPt(it.value.pos.y)
    }));
}