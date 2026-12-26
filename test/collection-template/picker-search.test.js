// S33: the real selector is compiled and mounted, so a render error surfaces as it does in Studio.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { compileScript, parse } from 'vue/compiler-sfc';
import { createRenderer, defineComponent, h, nextTick } from 'vue';

const source = new URL('../../src/collection-template/index.vue', import.meta.url);

async function compileSelector(directory) {
	const { descriptor } = parse(await readFile(source, 'utf8'));
	const { content } = compileScript(descriptor, { id: 'picker', inlineTemplate: true });
	const vue = import.meta.resolve('vue');
	const sdk = 'data:text/javascript,export const useApi = () => globalThis.pickerApi;';
	const code = content
		.replace(/from ['"]vue['"]/g, `from '${vue}'`)
		.replace(/from ['"]@directus\/extensions-sdk['"]/g, `from '${sdk}'`)
		.replace(/from '(\.\.?\/[^']+)'/g, (match, path) => `from '${new URL(path, source).href}'`);
	const file = join(directory, 'selector.ts');

	await writeFile(file, code);

	return (await import(pathToFileURL(file).href)).default;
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

test('S33: typing and then emptying the template search keeps the selector working', async (context) => {
	const directory = await mkdtemp(join(tmpdir(), 'pdf-studio-picker-'));
	context.after(() => rm(directory, { recursive: true, force: true }));
	globalThis.pickerApi = {
		get: async (url) => (url === '/items/pdf_templates'
			? { data: { data: [{ id: 1, name: 'Ejemplo' }, { id: 2, name: 'Recibo' }], meta: { filter_count: 2 } } }
			: { data: new Blob() }),
	};

	const errors = [];
	const app = createApp(await compileSelector(directory), { primaryKey: 'articles', value: null });
	app.component('v-input', VInput);
	for (const name of ['v-drawer', 'v-button', 'v-icon', 'v-notice', 'v-info', 'v-skeleton-loader']) app.component(name, slots);
	app.config.errorHandler = (error) => errors.push(error);
	app.config.warnHandler = () => {};
	const root = node('root');
	app.mount(root);
	context.after(() => app.unmount());
	await settle();

	const [input] = all(root, (entry) => entry.tag === 'input' && typeof entry.props.onType === 'function');
	const cards = () => all(root, (entry) => entry.tag === 'input' && entry.props.name === 'pdf-studio-template').length;

	for (const [text, expected] of [['e', 2], ['ej', 1], ['zzz', 0], ['', 2]]) {
		input.props.onType(text);
		await settle();
		assert.deepEqual(errors.map((error) => error.message), [], `no error after "${text}"`);
		assert.equal(cards(), expected, `cards after "${text}"`);
	}
});

test('S32: the search field is spaced from the drawer header with the Directus content padding', async () => {
	const component = await readFile(source, 'utf8');

	assert.match(component, /\.picker \{[^}]*padding: var\(--content-padding, 1rem\);/);
});
