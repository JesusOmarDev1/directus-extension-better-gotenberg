import { invalidConfiguration } from '../shared/errors.ts';
import { t } from '../shared/i18n/index.ts';
import { MAX_LOGO_BYTES } from '../shared/limits.ts';
import type { DataPort } from './types.ts';

/**
 * The optional template logo (S2).
 *
 * A template points at one Directus Files image through `pdf_templates.logo`. The
 * file is read once per request through the requester-accountable `DataPort`, then
 * validated here before any document is composed: only small PNG or JPEG bytes whose
 * signature matches the declared MIME type become a data URI. Nothing about the file
 * name, title or storage URL enters the markup; the renderer only writes the fixed
 * decorative `<img class="pdf-logo" … alt="">` element.
 */

export type LogoContentType = 'image/png' | 'image/jpeg';

export type LoadedLogo = {
	contentType: LogoContentType;
	/** The validated bytes as a data URI the document sanitizer accepts. */
	dataUri: string;
	byteLength: number;
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;

const MAX_LOGO_KIB = MAX_LOGO_BYTES / 1024;

export async function loadLogo(
	data: Pick<DataPort, 'readLogoById'>,
	logoId: string | number | null | undefined,
	locale?: string | null,
): Promise<LoadedLogo | null> {
	const id = logoId === null || logoId === undefined ? '' : String(logoId).trim();

	if (id === '') return null;

	const asset = await data.readLogoById(id);

	if (asset.state === 'unreadable') {
		throw invalidConfiguration(t(locale, 'logo.unreadable'));
	}

	if (asset.state === 'too-large') {
		throw invalidConfiguration(t(locale, 'logo.too_large', { maxKiB: MAX_LOGO_KIB }));
	}

	if (asset.bytes.byteLength > MAX_LOGO_BYTES) {
		throw invalidConfiguration(t(locale, 'logo.too_large', { maxKiB: MAX_LOGO_KIB }));
	}

	if (asset.bytes.byteLength === 0) {
		throw invalidConfiguration(t(locale, 'logo.invalid'));
	}

	const contentType = normalizeContentType(asset.type);

	if (contentType === null) {
		throw invalidConfiguration(t(locale, 'logo.unsupported_type'));
	}

	if (!matchesSignature(contentType, asset.bytes)) {
		throw invalidConfiguration(t(locale, 'logo.invalid'));
	}

	return {
		contentType,
		dataUri: `data:${contentType};base64,${toBase64(asset.bytes)}`,
		byteLength: asset.bytes.byteLength,
	};
}

function normalizeContentType(value: string | null | undefined): LogoContentType | null {
	if (typeof value !== 'string') return null;

	const mediaType = value.split(';')[0]?.trim().toLowerCase() ?? '';

	if (mediaType === 'image/png' || mediaType === 'image/jpeg') return mediaType;

	return null;
}

function matchesSignature(contentType: LogoContentType, bytes: Uint8Array): boolean {
	const signature = contentType === 'image/png' ? PNG_SIGNATURE : JPEG_SIGNATURE;

	if (bytes.length < signature.length) return false;

	for (let index = 0; index < signature.length; index += 1) {
		if (bytes[index] !== signature[index]) return false;
	}

	return true;
}

function toBase64(bytes: Uint8Array): string {
	let binary = '';

	// A bounded logo is at most 512 KiB; chunks keep the argument list small while
	// still avoiding a Node-only Buffer import in the pipeline.
	const chunkSize = 0x8000;

	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));

		binary += String.fromCharCode(...chunk);
	}

	return btoa(binary);
}
