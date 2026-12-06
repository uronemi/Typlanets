<script lang="ts">
	// トップページの紹介。検索エンジンに読ませるため SSR で出力する。
	// プロジェクトを持つ人には <html data-has-projects>（app.html で設定）で隠す。
</script>

<section class="about" aria-labelledby="about-title">
	<h1 id="about-title">ブラウザだけで書ける Typst エディタ</h1>
	<p class="lead">
		Typlanets は、Typst のドキュメントとスライドをブラウザ上で書けるエディタです。インストールもアカウント登録も要りません。コンパイルはブラウザの中で行い、プロジェクトはこの端末に保存されます。
	</p>
	<ul class="features">
		<li><strong>すぐ書ける</strong>プレビューを見ながら編集し、PDF として書き出せます</li>
		<li><strong>スライド</strong>カードで編集して、全画面でそのまま発表できます</li>
		<li><strong>日本語に対応</strong>和文・英文・数式のフォントを選べます</li>
		<li><strong>オフラインでも</strong>一度開けば、通信がなくても編集できます</li>
		<li><strong>サインインすると</strong>端末間の同期、GitHub への Push、共有リンクが使えます</li>
	</ul>
</section>

<style>
	.about {
		padding: 8px 0 4px;
	}

	:global(html[data-has-projects]) .about {
		display: none;
	}

	h1 {
		font-size: var(--fs-xl);
	}

	.lead {
		margin-top: 8px;
		max-width: 46em;
		color: var(--text-muted);
		line-height: 1.7;
	}

	.features {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 8px;
		margin: 16px 0 0;
		padding: 0;
		list-style: none;
	}

	.features li {
		padding: 10px 12px;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface);
		color: var(--text-muted);
		font-size: var(--fs-md);
		line-height: 1.6;
	}

	.features strong {
		display: block;
		color: var(--text);
		font-size: var(--fs-lg);
	}
</style>
