<script lang="ts">
	let { size = 22, wordmark = true }: { size?: number; wordmark?: boolean } = $props();
</script>

<span class="logo">
	<svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
		<circle cx="16" cy="16" r="7" fill="currentColor" />
		<ellipse
			cx="16"
			cy="16"
			rx="13"
			ry="4.6"
			fill="none"
			stroke="currentColor"
			stroke-opacity="0.55"
			stroke-width="1.8"
			transform="rotate(-22 16 16)"
		/>
		<circle cx="26.5" cy="7" r="1.3" fill="currentColor" />
	</svg>
	{#if wordmark}<span class="word">Typlanets</span>{/if}
</span>

<style>
	.logo {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: inherit;
	}

	.word {
		font-weight: 600;
		font-size: 15px;
		letter-spacing: -0.01em;
	}
</style>
