import { t } from '#lib/ui/i18n.svelte.ts';
import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';
import type { PublishedArtifactDetail } from '#lib/types/artifacts.ts';

export const load: PageLoad = async ({ params, fetch }) => {
	const res = await fetch(`/api/artifacts/${encodeURIComponent(params.slug)}`);

	if (res.status === 404) {
		throw error(404, t('指定された共有リンクは存在しないか、公開が停止されています。'));
	}
	if (res.status === 410) {
		throw error(410, t('この共有リンクは有効期限が切れています。'));
	}
	if (!res.ok) {
		throw error(res.status, t('公開データの読み込みに失敗しました。'));
	}

	const data = (await res.json()) as { artifact: PublishedArtifactDetail };
	return {
		artifact: data.artifact
	};
};