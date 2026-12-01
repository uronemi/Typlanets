<script lang="ts">
	let { size = 14, label }: { size?: number; label?: string } = $props();
</script>

<span
	class="spinner"
	style="width:{size}px;height:{size}px"
	role={label ? 'status' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : true}
></span>

<style>
	.spinner {
		display: inline-block;
		flex: none;
		border: 2px solid currentColor;
		border-right-color: transparent;
		border-radius: 50%;
		opacity: 0.75;
		animation: spin 0.7s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
