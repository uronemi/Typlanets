import { json } from '@sveltejs/kit';
import { listUserResidentFonts } from '../../../../lib/server/db';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user) {
		return json({ authenticated: false, fonts: [] });
	}
	const fonts = await listUserResidentFonts(locals.user.id);
	return json({ authenticated: true, fonts });
};