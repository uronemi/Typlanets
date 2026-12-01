// src/lib/types/artifacts.ts

export type ArtifactMode = 'slide' | 'pdf';

export interface PublishedArtifactRow {
	id: string;
	slug: string;
	user_id: string;
	title: string;
	mode: ArtifactMode;
	page_count: number;
	allow_pdf_download: 0 | 1;
	r2_prefix: string;
	expires_at: string | null;
	byte_size?: number;
	created_at: string;
	updated_at: string;
}

export interface ArtifactPageDimension {
	page: number;
	width: number;
	height: number;
}

/** R2 の published/{id}/meta.json に格納するメタデータ */
export interface PublishedArtifactR2Meta {
	id: string;
	slug: string;
	title: string;
	mode: ArtifactMode;
	pageCount: number;
	pages: ArtifactPageDimension[];
	updatedAt: string;
}

/** クライアント（ビューア / 設定画面）向けの整形済み DTO */
export interface PublishedArtifactSummary {
	id: string;
	slug: string;
	title: string;
	mode: ArtifactMode;
	pageCount: number;
	allowPdfDownload: boolean;
	expiresAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface PublishedArtifactDetail extends PublishedArtifactSummary {
	pages: ArtifactPageDimension[];
}