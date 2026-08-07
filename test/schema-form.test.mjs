#!/usr/bin/env node
/**
 * Tests for the pure logic in schema-form.js. `node test/schema-form.test.mjs`
 *
 * These cover the SPECIFICATION of the form engine, not its DOM. Two reasons that
 * split is deliberate:
 *
 *   - the pure functions (widgetFor, labelFor, resolveSchema, driverKeys) are where the
 *     decisions live, and they are testable without a DOM at all;
 *   - the DOM half needs a browser to be worth anything. A shim would pass while the
 *     real thing was broken -- which happened here: a re-render listener was absent
 *     from the file for an hour and every pure test still passed. Run the gallery and
 *     LOOK at it; that is not optional, and no assertion below replaces it.
 */
import assert from 'node:assert/strict';

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => null, define: () => {} };
const { widgetFor, labelFor, resolveSchema, driverKeys } = await import('../src/schema-form.js');

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

// --- widget selection -------------------------------------------------------- //
test('scalars map to their obvious control', () => {
  assert.equal(widgetFor({ type: 'string' }), 'input');
  assert.equal(widgetFor({ type: 'boolean' }), 'checkbox');
  assert.equal(widgetFor({ type: 'integer' }), 'number');
  assert.equal(widgetFor({ type: 'number' }), 'number');
  assert.equal(widgetFor({ type: 'array', items: {} }), 'list');
  assert.equal(widgetFor({ type: 'object' }), 'fieldset');
});

test('enum beats type — a constrained string is a select, not a text box', () => {
  assert.equal(widgetFor({ type: 'string', enum: ['a', 'b'] }), 'select');
});

test('format earns a better native control', () => {
  assert.equal(widgetFor({ type: 'string', format: 'email' }), 'email');
  assert.equal(widgetFor({ type: 'string', format: 'uri' }), 'uri');
  assert.equal(widgetFor({ type: 'string', format: 'date' }), 'date');
  assert.equal(widgetFor({ type: 'string', format: 'color' }), 'color');
});

test('a long string is a textarea, by maxLength or by media type', () => {
  assert.equal(widgetFor({ type: 'string', maxLength: 5000 }), 'textarea');
  assert.equal(widgetFor({ type: 'string', contentMediaType: 'text/markdown' }), 'textarea');
  assert.equal(widgetFor({ type: 'string', maxLength: 50 }), 'input');
});

test('a nullable type renders as its non-null type — null is a value, not a widget', () => {
  assert.equal(widgetFor({ type: ['string', 'null'] }), 'input');
  assert.equal(widgetFor({ type: ['null', 'integer'] }), 'number');
});

test('unknown shapes degrade to an input rather than throwing', () => {
  assert.equal(widgetFor({}), 'input');
  assert.equal(widgetFor(null), 'input');
  assert.equal(widgetFor({ oneOf: [{ type: 'string' }] }), 'input');
});

// --- labels ------------------------------------------------------------------ //
test('title wins; otherwise the key is made readable', () => {
  assert.equal(labelFor('x', { title: 'Custom' }), 'Custom');
  assert.equal(labelFor('run_id', {}), 'Run id');
  assert.equal(labelFor('maxTokenCount', {}), 'Max Token Count');
});

// --- conditionals ------------------------------------------------------------ //
const disc = {
  type: 'object',
  properties: { kind: { type: 'string', enum: ['s3', 'gcs'] } },
  discriminator: { propertyName: 'kind' },
  oneOf: [
    { properties: { kind: { const: 's3' }, bucket: { type: 'string' } }, required: ['bucket'] },
    { properties: { kind: { const: 'gcs' }, project: { type: 'string' } }, required: ['project'] },
  ],
};

test('a discriminator selects the variant, and only that variant', () => {
  assert.deepEqual(Object.keys(resolveSchema(disc, {}).properties), ['kind']);
  assert.deepEqual(Object.keys(resolveSchema(disc, { kind: 's3' }).properties), ['kind', 'bucket']);
  assert.deepEqual(Object.keys(resolveSchema(disc, { kind: 'gcs' }).properties), ['kind', 'project']);
});

test('the selected variant contributes its required fields', () => {
  assert.deepEqual(resolveSchema(disc, { kind: 's3' }).required, ['bucket']);
});

test('a bare oneOf (no discriminator) does NOT branch — declared, not inferred', () => {
  const bare = { ...disc };
  delete bare.discriminator;
  assert.deepEqual(Object.keys(resolveSchema(bare, { kind: 's3' }).properties), ['kind']);
});

const ite = {
  type: 'object',
  properties: { notify: { type: 'boolean' } },
  if: { properties: { notify: { const: true } } },
  then: { properties: { email: { type: 'string' } }, required: ['email'] },
};

test('if/then reveals fields and makes them required', () => {
  assert.deepEqual(Object.keys(resolveSchema(ite, { notify: false }).properties), ['notify']);
  const on = resolveSchema(ite, { notify: true });
  assert.deepEqual(Object.keys(on.properties), ['notify', 'email']);
  assert.deepEqual(on.required, ['email']);
});

test('dependentSchemas apply when the driving property has a value', () => {
  const dep = {
    type: 'object',
    properties: { schedule: { type: 'string' } },
    dependentSchemas: { schedule: { properties: { timezone: { type: 'string' } } } },
  };
  assert.deepEqual(Object.keys(resolveSchema(dep, {}).properties), ['schedule']);
  assert.deepEqual(Object.keys(resolveSchema(dep, { schedule: '' }).properties), ['schedule']);
  assert.deepEqual(Object.keys(resolveSchema(dep, { schedule: '0 * * * *' }).properties), ['schedule', 'timezone']);
});

test('driverKeys names exactly the fields that change the form SHAPE', () => {
  // This is what decides which controls re-render on change. Too few and the form
  // silently stops responding; too many and typing rebuilds the DOM and steals focus.
  assert.deepEqual([...driverKeys(disc)], ['kind']);
  assert.deepEqual([...driverKeys(ite)], ['notify']);
  assert.deepEqual([...driverKeys({ type: 'object', properties: { a: {} } })], []);
});

test('resolveSchema never mutates its input', () => {
  const before = JSON.stringify(disc);
  resolveSchema(disc, { kind: 's3' });
  assert.equal(JSON.stringify(disc), before);
});

console.log(`\n${n} tests passed.`);
