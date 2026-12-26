import { invalidConfiguration } from '../shared/errors.ts';
import { wording } from '../shared/i18n/index.ts';
import { MAX_LOGO_BYTES } from '../shared/limits.ts';
import type { DataPort, ImageAsset } from './types.ts';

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

const LOGO_TYPES: readonly string[] = ['image/png', 'image/jpeg'];

const MAX_LOGO_KIB = MAX_LOGO_BYTES / 1024;

export async function loadLogo(
	data: Pick<DataPort, 'readLogoById'>,
	logoId: string | number | null | undefined,
): Promise<LoadedLogo | null> {
	const id = logoId === null || logoId === undefined ? '' : String(logoId).trim();

	if (id === '') return null;

	const image = inspectImage(await data.readLogoById(id), MAX_LOGO_BYTES, LOGO_TYPES);

	if (image === 'unreadable') {
		throw invalidConfiguration(wording('logo.unreadable'));
	}

	if (image === 'too-large') {
		throw invalidConfiguration(wording('logo.too_large', { maxKiB: MAX_LOGO_KIB }));
	}

	if (image === 'invalid') throw invalidConfiguration(wording('logo.invalid'));
	if (image === 'unsupported') throw invalidConfiguration(wording('logo.unsupported_type'));

	return image as LoadedLogo;
}

export type InspectedImage = { contentType: string; dataUri: string; byteLength: number };

/**
 * The checks every file that enters a document passes: the size bound, a declared type
 * among `types`, and bytes whose signature matches it. Answers why it does not pass.
 */
export function inspectImage(
	asset: ImageAsset,
	maxBytes: number,
	types: readonly string[],
): InspectedImage | 'unreadable' | 'unprocessable' | 'too-large' | 'invalid' | 'unsupported' {
	if (asset.state !== 'ok') return asset.state;
	if (asset.bytes.byteLength > maxBytes) return 'too-large';
	if (asset.bytes.byteLength === 0) return 'invalid';

	const contentType = typeof asset.type === 'string' ? (asset.type.split(';')[0]?.trim().toLowerCase() ?? '') : '';

	if (!types.includes(contentType)) return 'unsupported';
	if (!SIGNATURES[contentType]?.(asset.bytes)) return 'invalid';

	return {
		contentType,
		dataUri: `data:${contentType};base64,${toBase64(asset.bytes)}`,
		byteLength: asset.bytes.byteLength,
	};
}

/** `text` as bytes at `at`. */
const holds = (bytes: Uint8Array, text: string, at = 0): boolean =>
	[...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

const SIGNATURES: Record<string, (bytes: Uint8Array) => boolean> = {
	'image/png': (bytes) => holds(bytes, '\x89PNG\r\n\x1a\n'),
	'image/jpeg': (bytes) => holds(bytes, '\xff\xd8\xff'),
	'image/gif': (bytes) => holds(bytes, 'GIF87a') || holds(bytes, 'GIF89a'),
	'image/webp': (bytes) => holds(bytes, 'RIFF') && holds(bytes, 'WEBP', 8),
	// An ISO media file whose `ftyp` box lists an AVIF brand, as major or compatible.
	'image/avif': (bytes) => {
		if (!holds(bytes, 'ftyp', 4)) return false;

		const end = Math.min(bytes.length, ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0));

		for (let at = 8; at < end; at += 4) if (holds(bytes, 'avif', at) || holds(bytes, 'avis', at)) return true;

		return false;
	},
};

function toBase64(bytes: Uint8Array): string {
	let binary = '';

	// The input is bounded; chunks keep the argument list small while
	// still avoiding a Node-only Buffer import in the pipeline.
	const chunkSize = 0x8000;

	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));

		binary += String.fromCharCode(...chunk);
	}

	return btoa(binary);
}
