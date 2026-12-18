/**
 * スライドを、他に何も要らない 1 つの HTML ファイルにする（メールや USB で渡して、ブラウザで開くだけで発表できる）。
 * 各ページは SVG を data URL の <img> として埋め込む。<img> の中の SVG はスクリプトやリンクが動かず、
 * Typst の出力 SVG に含まれるグローバル CSS が他へ影響することもない。
 *
 * 操作: → ↓ Space Enter PageDown で次へ、← ↑ PageUp Backspace で前へ、Home / End、F で全画面。
 * 画面の左 1/3 をクリックで前へ、それ以外で次へ。左右のスワイプにも対応。URL の #3 で 3 枚目から開く。
 */

const escapeHtml = (s: string) =>
	s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** UTF-8 の文字列を base64 にする（btoa は Latin-1 しか受け付けないため） */
function toBase64(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

/** SVG の viewBox から縦横比（幅 / 高さ）を求める。読めなければ 16:9 */
export function svgRatio(svg: string): number {
	const m = svg.match(/<svg[^>]*\sviewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/);
	const r = m ? Number(m[1]) / Number(m[2]) : NaN;
	return Number.isFinite(r) && r > 0 ? r : 16 / 9;
}

const SCRIPT = `
(function () {
  var slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
  var counter = document.getElementById('counter');
  var i = 0;
  function show(n) {
    i = Math.max(0, Math.min(slides.length - 1, n));
    slides.forEach(function (s, k) { s.hidden = k !== i; });
    counter.textContent = (i + 1) + ' / ' + slides.length;
    if (location.hash !== '#' + (i + 1)) history.replaceState(null, '', '#' + (i + 1));
    // 次のページの画像を先に読み込んでおく
    var next = slides[i + 1];
    if (next) next.querySelector('img').decode && next.querySelector('img').decode().catch(function () {});
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  }
  document.addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key;
    if (['ArrowRight', 'ArrowDown', ' ', 'Enter', 'PageDown'].indexOf(k) >= 0) show(i + 1);
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].indexOf(k) >= 0) show(i - 1);
    else if (k === 'Home') show(0);
    else if (k === 'End') show(slides.length - 1);
    else if (k === 'f' || k === 'F') fullscreen();
    else return;
    e.preventDefault();
  });
  document.addEventListener('click', function (e) { show(e.clientX < window.innerWidth / 3 ? i - 1 : i + 1); });
  var x0 = 0;
  document.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
  document.addEventListener('touchend', function (e) {
    var dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 40) show(dx < 0 ? i + 1 : i - 1);
  }, { passive: true });
  window.addEventListener('hashchange', function () { show((parseInt(location.hash.slice(1), 10) || 1) - 1); });
  show((parseInt(location.hash.slice(1), 10) || 1) - 1);
})();
`;

/** ページ（SVG 文字列）の配列から、単独で開ける HTML 文字列を作る */
export function buildSlideHtml(title: string, pages: string[]): string {
	if (pages.length === 0) throw new Error('ページがありません');
	const slides = pages
		.map(
			(svg, n) =>
				`<div class="slide"${n === 0 ? '' : ' hidden'}><img alt="${n + 1}" style="aspect-ratio:${svgRatio(svg)}" src="data:image/svg+xml;base64,${toBase64(svg)}"></div>`
		)
		.join('\n');
	return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
html, body { height: 100%; margin: 0; background: #000; overflow: hidden; }
.slide { position: fixed; inset: 0; display: grid; place-items: center; }
.slide[hidden] { display: none; }
.slide img { display: block; background: #fff; max-width: 100vw; max-height: 100vh; width: auto; height: auto; }
#counter { position: fixed; right: 12px; bottom: 8px; color: #fff; opacity: 0.45; font: 12px/1 system-ui, sans-serif; pointer-events: none; }
</style>
</head>
<body>
${slides}
<div id="counter" aria-live="polite"></div>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
