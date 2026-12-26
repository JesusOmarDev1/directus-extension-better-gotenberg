// S33: the real selector is compiled and mounted, so a render error surfaces as it does in Studio.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { compileScript, parse } from 'vue/compiler-sfc';
import { createRenderer, defineComponent, h, nextTick } from 'vue';
import { t } from '../../src/shared/i18n/index.ts';

const source = new URL('../../src/collection-template/index.vue', import.meta.url);

async function compileComponent(directory, component) {
	const { descriptor } = parse(await readFile(component, 'utf8'));
	const { content } = compileScript(descriptor, { id: 'picker', inlineTemplate: true });
	const vue = import.meta.resolve('vue');
	const sdk = 'data:text/javascript,export const useApi = () => globalThis.pickerApi;';
	let linked = content;

	for (const [, path] of content.matchAll(/from '(\.\.?\/[^']+\.vue)'/g)) {
		const child = await compileComponent(directory, new URL(path, component));

		linked = linked.replace(`'${path}'`, `'${child}'`);
	}

	const code = linked
		.replace(/from ['"]vue['"]/g, `from '${vue}'`)
		.replace(/from ['"]@directus\/extensions-sdk['"]/g, `from '${sdk}'`)
		.replace(/from '(\.\.?\/[^']+)'/g, (match, path) => `from '${new URL(path, component).href}'`);
	const file = join(directory, `${component.pathname.split('/').pop()}.ts`);

	await writeFile(file, code);

	return pathToFileURL(file).href;
}

// The native radio `v-model` only needs the listener methods to exist.
const node = (tag) => ({ tag, children: [], props: {}, parent: null, text: '', addEventListener() {}, removeEventListener() {} });
const { createApp } = createRenderer({
	createElement: node,
	createText: (text) => Object.assign(node('#text'), { text }),
	createComment: () => node('#comment'),
	setText: (target, text) => { target.text = text; },
	setElementText: (target, text) => { target.children = []; target.text = text; },
	patchProp: (target, key, previous, next) => { target.props[key] = next; },
	insert(child, parent, anchor) {
		child.parent = parent;
		const at = parent.children.indexOf(anchor);
		parent.children.splice(at < 0 ? parent.children.length : at, 0, child);
	},
	remove(child) { child.parent?.children.splice(child.parent.children.indexOf(child), 1); },
	parentNode: (child) => child.parent,
	nextSibling: (child) => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null,
});

/** The value contract of Directus 12.2.0 `v-input`: `nullable` is on by default and empty text is `null`. */
const VInput = defineComponent({
	props: { modelValue: null, nullable: { type: Boolean, default: true } },
	emits: ['update:modelValue'],
	setup: (props, { emit }) => () => h('input', {
		onType: (text) => emit('update:modelValue', props.nullable === true && text === '' ? null : text),
	}),
});

const slots = defineComponent({ setup: (_, { slots: all }) => () => h('div', Object.values(all).map((slot) => slot())) });
const all = (root, match) => [root, ...root.children.flatMap((child) => all(child, () => true))].filter(match);
const settle = async () => { await new Promise((resolve) => setImmediate(resolve)); await nextTick(); };

/** Mounts the selector over two readable templates, recording every request. */
async function mountSelector(context, props = {}) {
	const directory = await mkdtemp(join(tmpdir(), 'pdf-studio-picker-'));
	context.after(() => rm(directory, { recursive: true, force: true }));
	const requests = [];
	globalThis.pickerApi = {
		get: async (url) => {
			requests.push(url);

			return { data: { data: [{ id: 1, name: 'Ejemplo' }, { id: 2, name: 'Recibo' }], meta: { filter_count: 2 } } };
		},
	};

	const errors = [];
	const app = createApp((await import(await compileComponent(directory, source))).default, { primaryKey: 'articles', value: null, ...props });
	app.component('v-input', VInput);
	for (const name of ['v-drawer', 'v-button', 'v-icon', 'v-info']) app.component(name, slots);
	app.config.errorHandler = (error) => errors.push(error);
	app.config.warnHandler = () => {};
	const root = node('root');
	app.mount(root);
	context.after(() => app.unmount());
	await settle();

	return { root, errors, requests };
}

test('S33: typing and then emptying the template search keeps the selector working', async (context) => {
	const { root, errors } = await mountSelector(context);

	const [input] = all(root, (entry) => entry.tag === 'input' && typeof entry.props.onType === 'function');
	const cards = () => all(root, (entry) => entry.tag === 'input' && entry.props.name === 'pdf-studio-template').length;

	for (const [text, expected] of [['e', 2], ['ej', 1], ['zzz', 0], ['', 2]]) {
		input.props.onType(text);
		await settle();
		assert.deepEqual(errors.map((error) => error.message), [], `no error after "${text}"`);
		assert.equal(cards(), expected, `cards after "${text}"`);
	}
});

test('the picker shows each template as a PDF file with its name and requests no thumbnail', async (context) => {
	const { root, errors, requests } = await mountSelector(context, { value: 2 });
	const textOf = (entry) => all(entry, () => true).map((child) => child.text).join(' ').trim();
	const icons = (entry) => all(entry, (child) => child.tag === 'svg');

	const cards = all(root, (entry) => entry.tag === 'label');
	assert.deepEqual(cards.map((card) => textOf(all(card, (entry) => entry.tag === 'strong')[0])), ['Ejemplo', 'Recibo']);
	const [chosen] = all(root, (entry) => entry.props.class === 'chosen');
	for (const row of [chosen, ...cards]) {
		assert.equal(icons(row).length, 1, 'one file icon');
		assert.equal(icons(row)[0].props['aria-hidden'], 'true', 'the adjacent name labels the row');
		assert.match(textOf(icons(row)[0]), /pdf/i);
	}
	assert.equal(all(root, (entry) => entry.tag === 'img').length, 0);
	assert.deepEqual([...new Set(requests)], ['/items/pdf_templates']);
	assert.deepEqual(errors, []);
});

test('S32: the search field is spaced from the drawer header with the Directus content padding', async () => {
	const component = await readFile(source, 'utf8');

	assert.match(component, /\.picker \{[^}]*padding: var\(--content-padding, 1rem\);/);
});

test('a choice the search hides cannot be saved, and is usable again once it shows', async (context) => {
	const emitted = [];
	const { root } = await mountSelector(context, { value: 2, onInput: (value) => emitted.push(value) });
	const button = (key) => all(root, (entry) => typeof entry.props.onClick === 'function' && all(entry, (child) => child.text.trim() === t(navigator.language, key)).length > 0).at(-1);
	const [input] = all(root, (entry) => entry.tag === 'input' && typeof entry.props.onType === 'function');

	button('interface.template_change').props.onClick();
	await settle();
	input.props.onType('ej');
	await settle();
	assert.equal(button('interface.picker_use').props.disabled, true);
	button('interface.picker_use').props.onClick();
	assert.deepEqual(emitted, []);

	input.props.onType('');
	await settle();
	assert.equal(button('interface.picker_use').props.disabled, false);
	button('interface.picker_use').props.onClick();
	assert.deepEqual(emitted, [2]);
});
