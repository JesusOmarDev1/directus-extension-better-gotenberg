import test from 'node:test';
import assert from 'node:assert/strict';
import { render, TemplateSyntaxError } from '../src/syntax/render.js';

const base = { record: { number: 'OS-104', ok: true, v: 'x', lines: [{ quantity: 1 }] } };
const noData = new Proxy({}, { get(_t, k) { throw new Error(`data access: ${String(k)}`); } });

// S1: attribute placement rejects before any data access.
for (const [label, source] of [
  ['single-quoted value with >', "<div title='x > y {{ $v }}'>t</div>"],
  ['double-quoted value with apostrophe', `<div title="it's > {{ $v }}">t</div>`],
  ['self-closing tag', '<img src="a.png" alt="{{ $v }}" />'],
  ['unquoted attribute value', '<p class={{ $v }}>t</p>'],
  ['second tag after a quoted >', '<p title="a > b">t</p><p title="{{ $v }}">u</p>'],
]) test(`S1 placement: ${label}`, () => {
  assert.throws(() => render(source, { record: noData }), (e) => e instanceof TemplateSyntaxError && /atributos/.test(e.message));
});

test('S1 placement: content after a quoted > renders', () => {
  assert.equal(render('<p title="a > b">text {{ $v }}</p>', base), '<p title="a > b">text x</p>');
  assert.equal(render("<p title='a > b'>text {{ $v }}</p>", base), "<p title='a > b'>text x</p>");
});

// S5: containing block number, 1-based, counts every source block.
for (const [nth, source] of [
  ['1', '{{#if $missing}}x{{/if}}'],
  ['1', '{{#if $ok}}{{ $missing }}{{/if}}'],
  ['1', '{{#each $lines}}{{ @item.missing }}{{/each}}'],
  ['2', '{{#if $ok}}a{{/if}}{{#if $missing}}b{{/if}}'],
  ['2', '{{#if $ok}}{{#if $missing}}b{{/if}}{{/if}}'],
  ['2', '{{#if $ok}}a{{/if}}{{#if $ok}}b{{else}}{{ $missing }}{{/if}}'],
  ['3', '{{#if $ok}}{{#if $ok}}{{#if $missing}}b{{/if}}{{/if}}{{/if}}'],
  ['4', '{{#if $ok}}1{{/if}}{{#if $ok}}2{{/if}}{{#if $ok}}3{{/if}}{{#if $missing}}4{{/if}}'],
]) test(`S5 numbering: ${nth}-esimo containing block`, () => {
  assert.throws(() => render(source, base), (e) => e instanceof TemplateSyntaxError && e.message.includes(`${nth}-ésimo bloque`) && !/missing/.test(e.message));
});

test('S5 numbering: root-level miss names no block', () => {
  assert.throws(() => render('{{ $missing }}', base), (e) => e instanceof TemplateSyntaxError && e.message === 'El campo solicitado no está disponible.');
});

// S5: diagnostics never echo author template text or stored HTML.
const secret = 'pr1vate_template_text';
for (const source of [
  `{{${secret}}}`, `{{/${secret}}}`, `<p>PRIVATE_HTML</p>{{${secret}}}`,
  `<p>PRIVATE_HTML</p>{{/${secret}}}`, `{{ date: ${secret} }}`, `{{ @item.${secret} }}`,
  `line1\nline2 {{${secret}}}`,
]) test(`S5 no echo: ${JSON.stringify(source)}`, () => {
  assert.throws(() => render(source, base), (e) => {
    assert.ok(e instanceof TemplateSyntaxError);
    const blob = e.message + JSON.stringify(e.position);
    assert.ok(!blob.includes(secret) && !blob.includes('PRIVATE_HTML'), blob);
    return true;
  });
});

test('S5 no echo: mismatch and unclosed block keep only syntax tokens', () => {
  assert.throws(() => render('{{#if $ok}}PRIVATE_HTML{{/each}}', base), (e) => !(e.message + JSON.stringify(e.position)).includes('PRIVATE_HTML'));
  assert.throws(() => render('PRIVATE_HTML{{#if $ok}}', base), (e) => !(e.message + JSON.stringify(e.position)).includes('PRIVATE_HTML'));
});
