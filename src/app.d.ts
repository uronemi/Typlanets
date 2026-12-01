/// <reference path="../worker-configuration.d.ts" />

declare global {
	namespace App {
		interface Locals {
			user: {
				id: string;
				githubUserId: string | null;
				username: string;
				avatarUrl: string | null;
			} | null;
		}
		interface Platform {
			env: {
				DB: D1Database;
				BUCKET: R2Bucket;
			};
		}
	}
}

export {};