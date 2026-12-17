/**
 * E2E harness helpers for the disposable Directus host (S25).
 *
 * The suite is self-contained: it signs in with the configured administrator,
 * creates a small set of temporary `pdf_templates` rows whose collection is
 * `pdf_templates` itself (so the sidebar exercises a real non-system collection
 * without creating schema), and removes them in teardown. It never writes to
 * `directus_files` or `directus_folders`.
 */

export const E2E_URL = (process.env.PDF_STUDIO_E2E_URL ?? 'http://127.0.0.1:8066').replace(/\/$/, '');
export const E2E_EMAIL = process.env.PDF_STUDIO_E2E_EMAIL ?? '';
export const E2E_PASSWORD = process.env.PDF_STUDIO_E2E_PASSWORD ?? '';

export function assertE2EConfig() {
	if (E2E_EMAIL === '' || E2E_PASSWORD === '') {
		throw new Error(
			'Set PDF_STUDIO_E2E_URL, PDF_STUDIO_E2E_EMAIL and PDF_STUDIO_E2E_PASSWORD to run the E2E suite against a disposable Directus 12 host.',
		);
	}
}

async function readJson(response) {
	const text = await response.text();
	if (text === '') return null;

	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

export async function loginApi() {
	const response = await fetch(`${E2E_URL}/auth/login`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ email: E2E_EMAIL, password: E2E_PASSWORD }),
	});
	const body = await readJson(response);

	if (!response.ok || typeof body?.data?.access_token !== 'string') {
		throw new Error(`E2E login failed (${response.status}): ${JSON.stringify(body)}`);
	}

	return body.data.access_token;
}

export function createApi(token) {
	const request = async (path, { method = 'GET', body, raw = false } = {}) => {
		const response = await fetch(`${E2E_URL}${path}`, {
			method,
			headers: {
				Authorization: `Bearer ${token}`,
				...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		const payload = await readJson(response);

		if (!response.ok) {
			throw new Error(`${method} ${path} failed (${response.status}): ${JSON.stringify(payload)}`);
		}

		return raw ? response : payload;
	};

	return {
		get: (path) => request(path),
		post: (path, body) => request(path, { method: 'POST', body }),
		patch: (path, body) => request(path, { method: 'PATCH', body }),
		delete: (path) => request(path, { method: 'DELETE' }),
	};
}

export async function getMe(api) {
	const response = await api.get('/users/me?fields=id,email,language');
	return response.data;
}

export async function setLanguage(api, language) {
	await api.patch('/users/me', { language });
}

export async function firstThemeId(api) {
	const response = await api.get('/items/pdf_themes?limit=1&fields=id&sort=id');
	const id = response?.data?.[0]?.id;
	if (id === undefined || id === null) throw new Error('The E2E host has no pdf_themes row.');
	return id;
}

export async function createTemplate(api, template) {
	const response = await api.post('/items/pdf_templates', template);
	const id = response?.data?.id;
	if (id === undefined || id === null) throw new Error(`Creating template ${template.name ?? '(unnamed)'} returned no id.`);
	return id;
}

/** Makes a fresh host usable: creates the settings row only when the singleton has no Gotenberg URL. */
export async function ensureSettings(api) {
	const response = await api.get('/items/pdf_settings');
	const row = Array.isArray(response?.data) ? response.data[0] : response?.data;
	const configured = typeof row?.gotenberg_url === 'string' && row.gotenberg_url.trim() !== '';

	if (!configured) {
		await api.patch('/items/pdf_settings', {
			gotenberg_url: process.env.PDF_STUDIO_E2E_GOTENBERG_URL ?? 'http://gotenberg:3000',
		});
	}
}

export async function deleteTemplate(api, id) {
	try {
		await api.delete(`/items/pdf_templates/${encodeURIComponent(String(id))}`);
	} catch {
		// Best-effort cleanup; the test failure already describes the real problem.
	}
}

export async function countCollection(api, collection) {
	const path = collection === 'directus_files' || collection === 'directus_folders'
		? `/${collection === 'directus_files' ? 'files' : 'folders'}?aggregate[count]=*`
		: `/items/${collection}?aggregate[count]=*`;
	const response = await api.get(path);
	const count = response?.data?.[0]?.count;
	return Number(count ?? 0);
}

export async function countFilesAndFolders(api) {
	return {
		files: await countCollection(api, 'directus_files'),
		folders: await countCollection(api, 'directus_folders'),
	};
}

export function uniqueTag() {
	return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
