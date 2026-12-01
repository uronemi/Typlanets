import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';
import type { PublishedArtifactDetail } from '../../../lib/types/artifacts';

export const load: PageLoad = async ({ params, fetch }) => {
	const res = await fetch(`/api/artifacts/${encodeURIComponent(params.slug)}`);

	if (res.status === 404) {
		throw error(404, '指定された共有リンクは存在しないか、公開が停止されています。');
	}
	if (res.status === 410) {
		throw error(410, 'この共有リンクは有効期限が切れています。');
	}
	if (!res.ok) {
		throw error(res.status, '公開データの読み込みに失敗しました。');
	}

	const data = (await res.json()) as { artifact: PublishedArtifactDetail };
	return {
		artifact: data.artifact
	};
};