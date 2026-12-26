import { randomBytes } from 'node:crypto';

import { templateAssignmentId, templateAssignmentValue } from '../src/shared/template-assignment.ts';

/**
 * E2E harness helpers for the disposable Directus host (S25).
 *
 * The suite is self-contained: it signs in with the configured administrator,
 * creates a small set of temporary `pdf_templates` rows (so the sidebar
 * exercises a real non-system collection without creating schema), and removes
 * them in teardown. It never writes to `directus_files` or `directus_folders`.
 */

export const E2E_URL = (process.env.PDF_STUDIO_E2E_URL ?? 'http://127.0.0.1:8066').replace(/\/$/, '');
export const E2E_EMAIL = process.env.PDF_STUDIO_E2E_EMAIL ?? '';
export const E2E_PASSWORD = process.env.PDF_STUDIO_E2E_PASSWORD ?? '';

export function assertE2EConfig() {
	// S29: the suite changes settings, collections and users, so the host must be declared disposable.
	if (process.env.PDF_STUDIO_E2E_DISPOSABLE !== '1') {
		throw new Error(
			'Refusing to run: the E2E suite changes the host it targets. Set PDF_STUDIO_E2E_DISPOSABLE=1 only for a disposable Directus host.',
		);
	}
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

export async function loginApiWith(email, password) {
	const response = await fetch(`${E2E_URL}/auth/login`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ email, password }),
	});
	const body = await readJson(response);

	if (!response.ok || typeof body?.data?.access_token !== 'string') {
		throw new Error(`E2E login failed (${response.status}): ${JSON.stringify(body)}`);
	}

	return body.data.access_token;
}

export function loginApi() {
	return loginApiWith(E2E_EMAIL, E2E_PASSWORD);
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

/** Creates the `pdf_audit_records` record collection (two rows and the item actions) on a fresh host. */
export async function ensureAuditCollection(api) {
	const existing = await api.get('/collections');
	if (existing.data.some((row) => row.collection === 'pdf_audit_records')) return;

	await api.post('/collections', {
		collection: 'pdf_audit_records',
		meta: {},
		schema: {},
		fields: [
			{ field: 'id', type: 'integer', schema: { is_primary_key: true, has_auto_increment: true }, meta: { hidden: true } },
			{ field: 'title', type: 'string', meta: { interface: 'input' }, schema: {} },
			{ field: 'pdf_actions', type: 'alias', meta: { interface: 'pdf-studio-actions', special: ['alias', 'no-data'] } },
		],
	});
	await api.post('/items/pdf_audit_records', [{ title: 'Audit record one' }, { title: 'Audit record two' }]);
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

/** Reads the collection's saved Plantilla PDF assignment (S1); null when unset. */
export async function getCollectionTemplate(api, collection) {
	const response = await api.get(`/collections/${encodeURIComponent(collection)}`);
	return templateAssignmentId(response?.data?.meta?.pdf_studio_template_ref);
}

/** Writes the collection's saved Plantilla PDF assignment (S1); null clears it. */
export async function setCollectionTemplate(api, collection, templateId) {
	await api.patch(`/collections/${encodeURIComponent(collection)}`, {
		meta: {
			pdf_studio_template_ref: templateId === undefined || templateId === null ? null : templateAssignmentValue(templateId),
		},
	});
}

/** Reads the collection's saved PDF Studio enabled toggle (S2); null when unset. */
export async function getCollectionEnabled(api, collection) {
	const response = await api.get(`/collections/${encodeURIComponent(collection)}`);
	const value = response?.data?.meta?.pdf_studio_enabled;

	return value === undefined ? null : value;
}

/** Writes the collection's PDF Studio enabled toggle (S2) through collection metadata. */
export async function setCollectionEnabled(api, collection, enabled) {
	await api.patch(`/collections/${encodeURIComponent(collection)}`, {
		meta: { pdf_studio_enabled: enabled === true },
	});
}

/**
 * Creates a disposable API-only reader (S2/S3): a policy with no app/admin access,
 * read-only permissions on the assigned collections, and a temporary user linked to it.
 *
 * The email and password are ephemeral and never logged. `cleanup()` removes only the
 * fixtures created here, in dependency order, and is safe to call from a test's `finally`.
 */
export async function createReadOnlyApiUser(api, { collections, tag }) {
	const created = { accessId: null, permissionIds: [], policyId: null, userId: null };
	const email = `pdf-studio-e2e-api-${tag}@example.com`;
	const password = `Ep-${randomBytes(12).toString('hex')}!9a`;
	let policy = null;

	const cleanup = async () => {
		const remove = async (path) => {
			try {
				await api.delete(path);
			} catch {
				// Best effort: remove every created fixture before reporting the failure.
			}
		};

		if (created.accessId !== null) await remove(`/access/${encodeURIComponent(created.accessId)}`);
		for (const id of created.permissionIds) await remove(`/permissions/${encodeURIComponent(String(id))}`);
		if (created.userId !== null) await remove(`/users/${encodeURIComponent(created.userId)}`);
		if (created.policyId !== null) await remove(`/policies/${encodeURIComponent(created.policyId)}`);
	};

	try {
		const policyResponse = await api.post('/policies', {
			name: `pdf-studio-e2e-reader-${tag}`,
			app_access: false,
			admin_access: false,
			enforce_tfa: false,
		});
		policy = policyResponse?.data ?? null;
		created.policyId = policy?.id ?? null;
		if (created.policyId === null) throw new Error('The temporary read-only policy was not created.');

		for (const collection of collections) {
			const permission = await api.post('/permissions', {
				collection,
				action: 'read',
				policy: created.policyId,
				fields: ['*'],
				permissions: {},
				validation: null,
				presets: null,
			});
			const id = permission?.data?.id;
			if (id === undefined || id === null) throw new Error(`The temporary ${collection} read permission was not created.`);
			created.permissionIds.push(id);
		}

		let user;
		try {
			user = await api.post('/users', {
				email,
				password,
				status: 'active',
				role: null,
				language: 'es-MX',
			});
		} catch {
			throw new Error('The temporary API-only user was not created.');
		}
		created.userId = user?.data?.id ?? null;
		if (created.userId === null) throw new Error('The temporary API-only user was not created.');

		const access = await api.post('/access', { user: created.userId, policy: created.policyId });
		created.accessId = access?.data?.id ?? null;
		if (created.accessId === null) throw new Error('The temporary API user policy assignment was not created.');

		return { email, password, policy, ...created, cleanup };
	} catch (error) {
		await cleanup();
		throw error;
	}
}

/**
 * Closes the Studio drawers that auto-open on navigation at phone widths (S3).
 *
 * The drawers are real Directus overlays: the header `left_panel_close` toggle collapses the
 * module navigation and a click on the drawer backdrop closes the panel it belongs to. The
 * helper uses whichever of the two controls is reachable at the top of the overlay stack, so
 * the page underneath is the real Studio surface, never a hidden overlay.
 */
export async function closeStudioDrawers(page) {
	for (let attempt = 0; attempt < 8; attempt += 1) {
		const step = await page.evaluate(() => {
			const visible = [...document.querySelectorAll('.v-overlay.active')].filter(
				(element) => element.getBoundingClientRect().width > 0,
			);

			if (visible.length === 0) return null;

			const toggle = document.querySelector('button:has([data-icon="left_panel_close"])');
			const toggleBox = toggle?.getBoundingClientRect();

			if (toggle && toggleBox) {
				const hit = document.elementFromPoint(toggleBox.x + toggleBox.width / 2, toggleBox.y + toggleBox.height / 2);

				if (hit && toggle.contains(hit)) return { kind: 'toggle' };
			}

			const top = visible[visible.length - 1];
			const panel = [...(top.parentElement?.children ?? [])].find(
				(child) => child !== top && child.classList.contains('panel'),
			);
			const box = top.getBoundingClientRect();
			const y = Math.round(box.y + 40);

			if (panel) {
				const rect = panel.getBoundingClientRect();

				if (rect.left >= box.left + 20) return { kind: 'backdrop', x: Math.round(box.left + 10), y };
				if (rect.right <= box.right - 20) return { kind: 'backdrop', x: Math.round(box.right - 10), y };
			}

			return { kind: 'backdrop', x: Math.round(box.left + 10), y };
		});

		if (step === null) return;

		if (step.kind === 'toggle') {
			await page.locator('button:has([data-icon="left_panel_close"])').first().click({ timeout: 5000 });
		} else {
			await page.mouse.click(step.x, step.y);
		}

		await page.waitForTimeout(350);
	}
}

export function uniqueTag() {
	return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
