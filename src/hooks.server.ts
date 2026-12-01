import { isHttpError } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { getSessionUser } from './lib/server/auth';

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = await getSessionUser(event.cookies);
	try {
		return await resolve(event);
	} catch (err) {
		// 401 や 404 などの SvelteKit HttpError を 500 に握りつぶさない
		if (isHttpError(err)) {
			throw err;
		}
		console.error(err);
		throw err;
	}
};