import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * S14: every preview text role clears 4.5:1 against its surface in both Directus 12
 * default themes. Directus writes the palette tokens onto :root through ThemeProvider and
 * does not expose a dark class to extensions, so a theme-independent mix of semantic
 * tokens is measured against the light and dark default palettes.
 */

const THEMES = {
	light: {
		'--theme--foreground': '#4f5464',
		'--theme--foreground-subdued': '#a2b5cd',
		'--theme--background': '#ffffff',
		'--theme--background-subdued': '#f7fafc',
		'--theme--primary': '#6644ff',
	},
	dark: {
		'--theme--foreground': '#c9d1d9',
		'--theme--foreground-subdued': '#666672',
		'--theme--background': '#0d1117',
		'--theme--background-subdued': '#161b22',
		'--theme--primary': '#6644ff',
	},
};

async function componentSource() {
	return readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
}

function ruleBody(css, selector) {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const match = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`));

	assert.ok(match, `${selector} rule exists`);
	return match[1];
}

function hexToRgb(hex) {
	const value = hex.replace('#', '');
	const full = value.length === 3 ? value.split('').map((digit) => digit + digit).join('') : value;

	return [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16));
}

function linear(channel) {
	const value = channel / 255;

	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(rgb) {
	return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

function contrast(first, second) {
	const a = luminance(first);
	const b = luminance(second);

	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function splitTopLevel(text) {
	const parts = [];
	let depth = 0;
	let start = 0;

	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		if (char === '(') depth += 1;
		else if (char === ')') depth -= 1;
		else if (char === ',' && depth === 0) {
			parts.push(text.slice(start, index).trim());
			start = index + 1;
		}
	}
	parts.push(text.slice(start).trim());

	return parts;
}

function resolvePart(part, tokens) {
	const percentMatch = part.match(/\s+([0-9.]+)%\s*$/);
	const percent = percentMatch ? Number(percentMatch[1]) : null;
	const base = percentMatch ? part.slice(0, percentMatch.index).trim() : part.trim();
	const varMatch = base.match(/^var\((--[a-z0-9-]+)(?:,\s*(.+))?\)$/i);

	let color = null;

	if (varMatch) {
		const value = tokens[varMatch[1]] ?? varMatch[2]?.trim();
		assert.ok(value, `${base} resolves against the theme tokens`);
		color = hexToRgb(value);
	} else if (/^#[0-9a-f]{3,6}$/i.test(base)) {
		color = hexToRgb(base);
	}

	assert.ok(color, `${base} is a resolvable color`);

	return { color, percent };
}

function resolveColor(expression, tokens) {
	const value = expression.trim();

	if (value.startsWith('color-mix(')) {
		const inner = value.slice(value.indexOf('(') + 1, value.lastIndexOf(')'));
		const [space, first, second] = splitTopLevel(inner);

		assert.equal(space.replace(/\s+/g, ' '), 'in srgb', 'the mix is measured in sRGB');
		const a = resolvePart(first, tokens);
		const b = resolvePart(second, tokens);
		const weightB = b.percent === null ? (a.percent === null ? 0.5 : 1 - a.percent / 100) : b.percent / 100;
		const weightA = 1 - weightB;

		return a.color.map((channel, index) => channel * weightA + b.color[index] * weightB);
	}

	return resolvePart(value, tokens).color;
}

test('S14: preview secondary text and the new-tab link clear 4.5:1 in both Directus themes', async () => {
	const component = await componentSource();
	const roles = [
		{ selector: '.hint', background: '--theme--background' },
		{ selector: '.rail-thumb-number', background: '--theme--background' },
		{ selector: '.preview-message p', background: '--theme--background-subdued' },
		{ selector: '.dialog-bar :deep(.open-tab a.button)', background: '--theme--background' },
	];

	for (const { selector, background } of roles) {
		const body = ruleBody(component, selector);
		const declaration = body.match(/(?:^|;)\s*color:\s*([^;]+);/);

		assert.ok(declaration, `${selector} declares its text color`);

		for (const [name, tokens] of Object.entries(THEMES)) {
			const foreground = resolveColor(declaration[1], tokens);
			const surface = hexToRgb(tokens[background]);
			const ratio = contrast(foreground, surface);

			assert.ok(ratio >= 4.5, `${selector} reaches 4.5:1 in the ${name} theme (measured ${ratio.toFixed(2)}:1)`);
		}
	}
});
