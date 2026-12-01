import { env } from 'cloudflare:workers';
import type { Cookies } from '@sveltejs/kit';
import { ensureCurrentUser } from './db';

export const SESSION_COOKIE_NAME = 'typlanets_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30日

export interface SessionUser {
	id: string;
	githubUserId: string | null;
	username: string;
	avatarUrl: string | null;
}

function bytesToHex(bytes: Uint8Array): string {
	return Array.from(bytes)
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

async function sha256Hex(raw: string): Promise<string> {
	const encoded = new TextEncoder().encode(raw);
	const digest = await crypto.subtle.digest('SHA-256', encoded);
	return bytesToHex(new Uint8Array(digest));
}

function generateRawToken(): string {
	const buf = new Uint8Array(32);
	crypto.getRandomValues(buf);
	return bytesToHex(buf);
}

export async function createUserSession(
	cookies: Cookies,
	userId: string,
	isSecure: boolean
): Promise<void> {
	const rawToken = generateRawToken();
	const tokenHash = await sha256Hex(rawToken);
	const now = new Date();
	const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

	await env.DB.prepare(
		`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
	)
		.bind(tokenHash, userId, expiresAt.toISOString(), now.toISOString())
		.run();

	cookies.set(SESSION_COOKIE_NAME, rawToken, {
		path: '/',
		httpOnly: true,
		secure: isSecure,
		sameSite: 'lax',
		expires: expiresAt
	});
}

export async function getSessionUser(cookies: Cookies): Promise<SessionUser | null> {
	const rawToken = cookies.get(SESSION_COOKIE_NAME);
	if (!rawToken) return null;

	const tokenHash = await sha256Hex(rawToken);
	const row = await env.DB.prepare(
		`SELECT
       s.id AS session_id,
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
			session_id: string;
			expires_at: string;
			user_id: string;
			github_user_id: string | null;
			username: string;
			avatar_url: string | null;
		}>();

	if (!row) {
		cookies.delete(SESSION_COOKIE_NAME, { path: '/' });
		return null;
	}

	if (Date.parse(row.expires_at) <= Date.now()) {
		await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(tokenHash).run();
		cookies.delete(SESSION_COOKIE_NAME, { path: '/' });
		return null;
	}

	return {
		id: row.user_id,
		githubUserId: row.github_user_id,
		username: row.username,
		avatarUrl: row.avatar_url
	};
}

export async function destroyUserSession(cookies: Cookies): Promise<void> {
	const rawToken = cookies.get(SESSION_COOKIE_NAME);
	if (rawToken) {
		const tokenHash = await sha256Hex(rawToken);
		await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(tokenHash).run();
	}
	cookies.delete(SESSION_COOKIE_NAME, { path: '/' });
}

/**
 * ログイン済みであればそのユーザー ID を返し、
 * 未ログインの場合は既存のローカルユーザー ID にフォールバックする。
 */
export async function resolveActorUserId(locals: App.Locals): Promise<string> {
	if (locals.user) return locals.user.id;
	return ensureCurrentUser();
}