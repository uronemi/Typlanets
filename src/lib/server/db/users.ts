import { env } from 'cloudflare:workers';
import { parseDefaultFonts, validateDefaultFonts, type DefaultFonts } from '#lib/fontCatalog.ts';

export interface UserSettingsInfo {
	defaultAutoPush: boolean;
	defaultFonts: DefaultFonts;
}

export async function upsertGitHubUser(params: {
	githubUserId: string;
	githubUsername: string;
	avatarUrl: string | null;
}): Promise<string> {
	const existing = await env.DB.prepare(
		`SELECT id FROM users WHERE github_user_id = ?`
	)
		.bind(params.githubUserId)
		.first<{ id: string }>();

	const now = new Date().toISOString();

	if (existing) {
		await env.DB.prepare(
			`UPDATE users SET username = ?, avatar_url = ? WHERE id = ?`
		)
			.bind(params.githubUsername, params.avatarUrl, existing.id)
			.run();
		return existing.id;
	}

	const userId = crypto.randomUUID();
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO users (id, github_user_id, username, avatar_url, created_at)
       VALUES (?, ?, ?, ?, ?)`
		).bind(userId, params.githubUserId, params.githubUsername, params.avatarUrl, now),
		env.DB.prepare(
			`INSERT OR IGNORE INTO user_settings (user_id, github_default_auto_push, default_fonts, updated_at)
       VALUES (?, 0, NULL, ?)`
		).bind(userId, now)
	]);

	return userId;
}

export async function getUserSettings(userId: string): Promise<UserSettingsInfo> {
	const row = await env.DB.prepare(
		`SELECT github_default_auto_push, default_fonts FROM user_settings WHERE user_id = ?`
	)
		.bind(userId)
		.first<{ github_default_auto_push: number; default_fonts: string | null }>();

	return {
		defaultAutoPush: Boolean(row?.github_default_auto_push),
		// 未設定（NULL）なら初期値
		defaultFonts: parseDefaultFonts(row?.default_fonts ?? null)
	};
}

export async function updateUserSettings(
	userId: string,
	params: {
		defaultAutoPush?: boolean;
		/** 検証前の値（不正なら例外） */
		defaultFonts?: unknown;
	}
): Promise<UserSettingsInfo> {
	const current = await getUserSettings(userId);
	const nextAutoPush =
		params.defaultAutoPush !== undefined ? Boolean(params.defaultAutoPush) : current.defaultAutoPush;
	const nextFonts =
		params.defaultFonts !== undefined ? validateDefaultFonts(params.defaultFonts) : current.defaultFonts;

	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO user_settings (user_id, github_default_auto_push, default_fonts, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       github_default_auto_push = excluded.github_default_auto_push,
       default_fonts = excluded.default_fonts,
       updated_at = excluded.updated_at`
	)
		.bind(userId, nextAutoPush ? 1 : 0, JSON.stringify(nextFonts), now)
		.run();

	return {
		defaultAutoPush: nextAutoPush,
		defaultFonts: nextFonts
	};
}

export async function updateDefaultAutoPush(userId: string, enabled: boolean): Promise<void> {
	await updateUserSettings(userId, { defaultAutoPush: enabled });
}
