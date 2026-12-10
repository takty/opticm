/**
 * Verify structure-view caches and zero-size draw behavior.
 *
 * @author Takuto Yanagida
 * @version 2026-12-11
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	createAppearanceReader,
	createTransparentColorReader,
} from '../src/extensions/structure-view/appearance.js';
import { commonDecorations } from '../src/extensions/structure-view/decorations.js';
import { createCoordinateMapper } from '../src/extensions/structure-view/measurement.js';
import { drawStructure } from '../src/extensions/structure-view/drawing.js';

test('appearance readers cache CSS values and preserve fallback and number contracts', () => {
	const calls = [];
	const styles = {
		getPropertyValue(name) {
			calls.push(name);
			return {
				'--opticm-test': ' red ',
				'--opticm-empty': '',
				'--opticm-zero': '0',
				'--opticm-bad': 'Infinity',
				'--opticm-default-empty': '12',
				'--opticm-default-zero': '4',
			}[name] ?? '';
		},
	};
	const reader = createAppearanceReader(styles);
	assert.equal(reader.color('--opticm-test'), 'red');
	assert.equal(reader.color('--opticm-test'), 'red');
	assert.equal(reader.resolveColor('var(--opticm-test, blue)'), 'red');
	assert.equal(reader.resolveColor('var(--opticm-test, blue)'), 'red');
	assert.equal(reader.color('--opticm-empty'), '12');
	assert.equal(reader.number('--opticm-zero'), 0);
	assert.throws(() => reader.number('--opticm-bad'), /finite number/);
	assert.throws(() => reader.number('--opticm-missing'), /finite number/);

	const firstCount = calls.filter(name => name === '--opticm-test').length;
	assert.equal(firstCount, 1);
	assert.ok(calls.filter(name => name === '--opticm-empty').length <= 1);
	assert.ok(calls.filter(name => name === '--opticm-default-empty').length <= 1);

	const changed = {
		getPropertyValue(name) {
			return name === '--opticm-test' ? ' blue ' : '';
		},
	};
	const next = createAppearanceReader(changed);
	assert.equal(next.color('--opticm-test'), 'blue');
	assert.notEqual(next.color('--opticm-test'), reader.color('--opticm-test'));
});

test('commonDecorations caches colors and honors disabled features', () => {
	const doc = {
		lineAt(offset) {
			const line = offset < 3 ? 1 : 2;
			return { number: line, from: line === 1 ? 0 : 4, length: line === 1 ? 3 : 3 };
		},
	};
	const calls = [];
	const appearance = {
		color(name) {
			calls.push(name);
			return `color:${name}`;
		},
	};
	const analysis = {
		structures: [{ kind: 'branch', from: { line: 0, ch: 0 }, to: { line: 0, ch: 3 }, branches: [] }],
		declarations: [
			{ scope: 'function', mutability: 'immutable', from: { line: 0, ch: 0 }, to: { line: 0, ch: 3 } },
			{ scope: 'function', mutability: 'mutable', from: { line: 1, ch: 0 }, to: { line: 1, ch: 3 } },
		],
		references: [{ role: 'reference', from: { line: 0, ch: 0 }, to: { line: 0, ch: 3 } }],
	};
	const enabled = commonDecorations(analysis, doc, { structures: true, declarations: true, references: true }, appearance);
	assert.deepEqual(enabled.map(item => item.kind), ['range', 'token', 'token', 'token']);
	assert.equal(calls.filter(name => name === '--opticm-structure-declaration-var-fill').length, 1);
	assert.equal(calls.filter(name => name === '--opticm-structure-declaration-var-stroke').length, 1);
	assert.equal(calls.filter(name => name === '--opticm-structure-reference-fill').length, 1);
	assert.equal(calls.filter(name => name === '--opticm-structure-reference-stroke').length, 1);

	calls.length = 0;
	const disabled = commonDecorations(analysis, doc, { structures: false, declarations: false, references: false }, appearance);
	assert.deepEqual(disabled, []);
	assert.deepEqual(calls, []);
});

test('transparent colors cache per reader, isolate readers, and lazily create a canvas', () => {
	let getContextCalls = 0;
	const pixels = new Map([
		['rgb(1, 2, 3)', [1, 2, 3, 255]],
		['rgb(4, 5, 6)', [4, 5, 6, 255]],
	]);
	const context = {
		clearRect() {},
		fillRect() {},
		get fillStyle() { return this._fillStyle; },
		set fillStyle(value) { this._fillStyle = value; },
		getImageData() {
			getContextCalls++;
			return { data: pixels.get(this._fillStyle) };
		},
	};
	let canvasCreates = 0;
	const canvas = {
		ownerDocument: {
			createElement() {
				canvasCreates++;
				return {
					width: 0,
					height: 0,
					getContext: () => context,
				};
			},
		},
	};
	const reader = createTransparentColorReader(canvas);
	assert.equal(canvasCreates, 0);
	assert.equal(reader('rgb(1, 2, 3)'), 'rgba(1, 2, 3, 0)');
	assert.equal(reader('rgb(1, 2, 3)'), 'rgba(1, 2, 3, 0)');
	assert.equal(reader('rgb(4, 5, 6)'), 'rgba(4, 5, 6, 0)');
	assert.equal(getContextCalls, 2);
	assert.equal(canvasCreates, 1);
	const next = createTransparentColorReader(canvas);
	assert.equal(next('rgb(1, 2, 3)'), 'rgba(1, 2, 3, 0)');
	assert.equal(canvasCreates, 2);
});

test('coordinate mapper caches offset and side, and preserves alternate coordinates', () => {
	const doc = {
		lines: 1,
		line(n) { return { from: 0, length: 7 }; },
		sliceString(from, to) { return 'tab\tend'.slice(from, to); },
	};
	let coordsCalls = 0;
	let blockCalls = 0;
	const view = {
		state: { doc, tabSize: 4 },
		documentTop: 20,
		defaultLineHeight: 20,
		defaultCharacterWidth: 8,
		coordsAtPos() {
			coordsCalls++;
			return null;
		},
		lineBlockAt() {
			blockCalls++;
			return { top: 10, from: 0 };
		},
	};
	const mapper = createCoordinateMapper(view, { frame: { top: 5 }, left: 30, lineStart: 40 });
	const pos = { line: 0, ch: 4 };
	const first = mapper(pos, 1);
	const repeated = mapper(pos, 1);
	assert.deepEqual(repeated, first);
	assert.equal(coordsCalls, 1);
	assert.equal(blockCalls, 1);

	const next = mapper(pos, -1);
	assert.deepEqual(next, first);
	assert.equal(coordsCalls, 2);
	assert.equal(blockCalls, 2);

	const measuredView = {
		...view,
		coordsAtPos(offset, side) {
			coordsCalls++;
			return { left: 100 + side, top: 30, bottom: 50 };
		},
	};
	const measured = createCoordinateMapper(measuredView, { frame: { top: 5 }, left: 30, lineStart: 40 });
	assert.deepEqual(measured(pos, 1), { x: 71, y: 25 });
	assert.deepEqual(measured(pos, 1), { x: 71, y: 25 });
	assert.deepEqual(measured(pos, -1), { x: 69, y: 25 });
});

test('drawStructure skips zero dimensions and repeated sizes while preserving normal drawing', () => {
	const operations = [];
	const context = {
		setTransform() {},
		clearRect(...args) { operations.push(['clearRect', ...args]); },
		get fillStyle() { return this._fillStyle; },
		set fillStyle(value) { this._fillStyle = value; },
		save() {},
		restore() {},
		beginPath() {},
		roundRect(...args) { operations.push(['roundRect', ...args]); },
		fill() { operations.push(['fill']); },
		stroke() {},
		createLinearGradient() {
			return { addColorStop() {} };
		},
	};
	let getContextCalls = 0;
	const canvas = {
		width: 99,
		height: 99,
		ownerDocument: {
			createElement() {
				return { width: 0, height: 0, getContext: () => context };
			},
		},
		getContext() {
			getContextCalls++;
			return context;
		},
	};
	const data = {
		width: 0.1,
		height: 10,
		charWidth: 8,
		lineHeight: 20,
		drawStyle: { rangePadding: 2, spineInset: 1, fadeLength: 2, referenceShadowBlur: 1, referenceShadowOffsetY: 1, tokenHeightScale: 0.6, tokenRadiusScale: 0.2, declarationInset: 2, declarationWidthPadding: 2, declarationBorderWidth: 1, declarationSideWidthScale: 0.2 },
		decorations: [],
	};
	drawStructure(canvas, data, 1);
	assert.equal(getContextCalls, 0);
	assert.equal(canvas.width, 0);
	assert.equal(canvas.height, 10);

	data.width = 100;
	data.height = 50;
	drawStructure(canvas, data, 2);
	assert.equal(canvas.width, 200);
	assert.equal(canvas.height, 100);
	assert.equal(getContextCalls, 1);
	drawStructure(canvas, data, 2);
	assert.equal(canvas.width, 200);
	assert.equal(canvas.height, 100);
	assert.equal(getContextCalls, 2);

	data.decorations = [{
		kind: 'token',
		appearance: 'reference',
		fill: 'rgb(1, 2, 3)',
		stroke: 'rgb(4, 5, 6)',
		start: { x: 10, y: 10 },
		end: { x: 30, y: 10 },
	}];
	operations.length = 0;
	drawStructure(canvas, data, 2);
	assert.ok(operations.some(([name]) => name === 'roundRect'));
});
