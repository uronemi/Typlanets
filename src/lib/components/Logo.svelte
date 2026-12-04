<script lang="ts">
	let { size = 22, wordmark = true }: { size?: number; wordmark?: boolean } = $props();
	const maskId = $props.id();
</script>

<span class="logo">
	<svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
		<!-- 輪の奥側は惑星の後ろに隠し、手前側は惑星に隙間を空けて重ねる（単色なので隙間で前後を見せる） -->
		<mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
			<rect width="32" height="32" fill="#fff" />
			<path d="M3 16A13 4.6 0 0 0 29 16" fill="none" stroke="#000" stroke-width="3.8" transform="rotate(-22 16 16)" />
		</mask>
		<path d="M3 16A13 4.6 0 0 1 29 16" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.8" transform="rotate(-22 16 16)" />
		<circle cx="16" cy="16" r="7" fill="currentColor" mask="url(#{maskId})" />
		<path d="M3 16A13 4.6 0 0 0 29 16" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.8" transform="rotate(-22 16 16)" />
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
