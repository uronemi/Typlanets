import { env } from 'cloudflare:workers';
import { error, type Cookies } from '@sveltejs/kit';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30日

// https では __Host- プレフィックス付き（Secure / Path=/ / Domain なしを強制）の Cookie を使う。
// ローカル開発（http）では __Host- が使えないため通常名にフォールバックする。
const SECURE_SESSION_COOKIE = '__Host-typlanets_session';
const INSECURE_SESSION_COOKIE = 'typlanets_session';

export interface SessionUser {
	id: string;
	githubUserId: string | null;
	username: string;
	avatarUrl: string | null;
}

function sessionCookieName(url: URL): string {
	return url.protocol === 'https:' ? SECURE_SESSION_COOKIE : INSECURE_SESSION_COOKIE;
}

function bytesToHex(bytes: Uint8Array): string {
	return Array.from(bytes)
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

export async function sha256Hex(raw: string): Promise<string> {
	const encoded = new TextEncoder().encode(raw);
	const digest = await crypto.subtle.digest('SHA-256', encoded);
	return bytesToHex(new Uint8Array(digest));
}

export function generateRandomToken(byteLength = 32): string {
	const buf = new Uint8Array(byteLength);
	crypto.getRandomValues(buf);
	return bytesToHex(buf);
}

function deleteSessionCookie(cookies: Cookies, url: URL): void {
	cookies.delete(sessionCookieName(url), {
		path: '/',
		secure: url.protocol === 'https:'
	});
}

export async function createUserSession(cookies: Cookies, url: URL, userId: string): Promise<void> {
	const rawToken = generateRandomToken();
	const tokenHash = await sha256Hex(rawToken);
	const now = new Date();
	const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

	await env.DB.prepare(
		`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
	)
		.bind(tokenHash, userId, expiresAt.toISOString(), now.toISOString())
		.run();

	cookies.set(sessionCookieName(url), rawToken, {
		path: '/',
		httpOnly: true,
		secure: url.protocol === 'https:',
		sameSite: 'lax',
		expires: expiresAt
	});
}

export async function getSessionUser(cookies: Cookies, url: URL): Promise<SessionUser | null> {
	const rawToken = cookies.get(sessionCookieName(url));
	if (!rawToken) return null;

	const tokenHash = await sha256Hex(rawToken);
	const row = await env.DB.prepare(
		`SELECT
       s.expires_at AS expires_at,
       u.id AS user_id,
       u.github_user_id AS github_user_id,
       u.username AS username,
       u.avatar_url AS avatar_url
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.id = ?`
	)
		.bind(tokenHash)
		.first<{
			expires_at: string;
			user_id: string;
			github_user_id: string | null;
			username: string;
			avatar_url: string | null;
		}>();

	if (!row) {
		deleteSessionCookie(cookies, url);
		return null;
	}

	if (Date.parse(row.expires_at) <= Date.now()) {
		await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(tokenHash).run();
		deleteSessionCookie(cookies, url);
		return null;
	}

	return {
		id: row.user_id,
		githubUserId: row.github_user_id,
		username: row.username,
		avatarUrl: row.avatar_url
	};
}

/** 現在のブラウザのセッションだけを破棄する（ログアウト） */
export async function destroyUserSession(cookies: Cookies, url: URL): Promise<void> {
	const rawToken = cookies.get(sessionCookieName(url));
	if (rawToken) {
		const tokenHash = await sha256Hex(rawToken);
		await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(tokenHash).run();
	}
	deleteSessionCookie(cookies, url);
}

/** 指定ユーザーの全セッションを破棄する（連携解除時など） */
export async function destroyAllUserSessions(userId: string): Promise<void> {
	await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId).run();
}

/** 期限切れセッションの一括削除（Cron から呼ぶ） */
export async function purgeExpiredSessions(): Promise<void> {
	await env.DB.prepare(`DELETE FROM sessions WHERE expires_at < ?`)
		.bind(new Date().toISOString())
		.run();
}

/**
 * ログイン必須の API で使う。未ログインなら 401 を投げる。
 * （以前の「未ログイン時は共有 local-user として扱う」フォールバックは、
 *   訪問者同士でデータが共有されてしまうため廃止した）
 */
export function requireUser(locals: App.Locals): SessionUser {
	if (!locals.user) {
		throw error(401, 'ログインが必要です。');
	}
	return locals.user;
}

/** ログイン後の戻り先として安全な相対パスだけを許可する */
export function sanitizeReturnTo(raw: string | null | undefined): string | null {
	if (!raw) return null;
	if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null;
	if (/[\r\n]/.test(raw)) return null;
	if (raw.startsWith('/api/')) return null;
	return raw;
}
