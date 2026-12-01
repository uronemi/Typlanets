// 配布物（ブラウザに届くコード・WASM・フォント）に含まれる第三者ソフトウェアの権利表記を
// static/third-party-notices.txt にまとめる。依存関係を更新したら `npm run notices` で作り直す。
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// 実行時に配布されるパッケージ（dependencies と、ビルドに取り込まれる Svelte / SvelteKit）から依存をたどる
const seeds = [...Object.keys(rootPkg.dependencies ?? {}), 'svelte', '@sveltejs/kit'];
const seen = new Map();

function visit(name) {
	if (seen.has(name)) return;
	const dir = join(root, 'node_modules', name);
	const pkgPath = join(dir, 'package.json');
	if (!existsSync(pkgPath)) return;
	const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
	const licenseFile = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
	seen.set(name, {
		name,
		version: pkg.version,
		license: typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'UNKNOWN'),
		text: licenseFile ? readFileSync(join(dir, licenseFile), 'utf8').trim() : null
	});
	for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep);
}
seeds.forEach(visit);

const rule = '='.repeat(72);
const header = `Typlanets で配布しているソフトウェア・フォントの権利表記
Third-party notices for software and fonts distributed with Typlanets

Typlanets 本体のソースコードは MIT No Attribution (MIT-0) で提供しています。
以下の第三者の著作物は、それぞれのライセンスに従います。

${rule}
Typst / typst.ts（static/wasm/ のコンパイラ・レンダラ）
${rule}
- typst.ts (@myriaddreamin/typst-ts-web-compiler, @myriaddreamin/typst-ts-renderer)
  https://github.com/Myriad-Dreamin/typst.ts — Apache License 2.0
- Typst  https://github.com/typst/typst — Apache License 2.0
  WASM にはこのほか Typst の依存クレート（主に MIT / Apache-2.0）が含まれます。

コンパイラの WASM には次のフォントが組み込まれています。
- Libertinus Serif — SIL Open Font License 1.1
  https://github.com/alerque/libertinus
- New Computer Modern — GUST Font License
  https://ctan.org/pkg/newcomputermodern
- DejaVu Sans Mono — Bitstream Vera Fonts License（DejaVu の変更部分はパブリックドメイン）
  https://dejavu-fonts.github.io/License.html

${rule}
フォント
${rule}
- IPAex明朝 / IPAexゴシック（static/fonts/）— IPA Font License Agreement v1.0
  Copyright (c) Information-technology Promotion Agency, Japan (IPA), 2003-2014.
  ライセンス全文: static/fonts/IPA_Font_License_Agreement_v1.0.txt
- 使用時に取得するフォント（BIZ UDPゴシック / BIZ UDP明朝 / STIX Two Math / IBM Plex Mono）は
  SIL Open Font License 1.1 です。権利表記はアプリの設定画面「フォント」に記載しています。
`;

const packages = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
const body = packages
	.map((p) => `${rule}\n${p.name}@${p.version} — ${p.license}\n${rule}\n${p.text ?? (p.license === 'Apache-2.0' ? '（本文は末尾の Apache License 2.0 全文を参照）' : '（ライセンス本文はパッケージに含まれていません）')}\n`)
	.join('\n');

const apache = readFileSync(join(root, 'node_modules/@myriaddreamin/typst.ts/LICENSE'), 'utf8').trim();

writeFileSync(
	join(root, 'static/third-party-notices.txt'),
	`${header}\n${rule}\nJavaScript パッケージ\n${rule}\n\n${body}\n${rule}\nApache License 2.0 全文（Typst / typst.ts）\n${rule}\n${apache}\n`
);
console.log(`static/third-party-notices.txt を書き出しました（${packages.length} パッケージ）`);
