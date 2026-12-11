/**
 * Exercise editor and viewer behavior, appearance, and resource cleanup in a browser.
 *
 * @author Takuto Yanagida
 * @version 2026-11-28
 */

import { createEditor, createViewer } from '../dist/opticm.min.js';
import { configureAnalysis as configureMainAnalysis, resetAnalysisConfiguration as resetMainAnalysis } from '../dist/opticm.min.js';
import { createViewer as createStandaloneViewer } from '../dist/viewer.min.js';
import { configureAnalysis as configureViewerAnalysis, resetAnalysisConfiguration as resetViewerAnalysis } from '../dist/viewer.min.js';
import {
	configureAnalysis as configureAnalyzerAnalysis,
	createAnalyzer as createStandaloneAnalyzer,
	resetAnalysisConfiguration as resetAnalyzerAnalysis,
} from './analyzer-entry.js';
const results = [];
const workerSharingMetrics = [];
let originalWorkerConstructor;
const assert = (condition, message, details = '') => {
	if (!condition) {
		throw new Error(message + details);
	}
	results.push(message);
};
const localReferenceColor = 'oklch(0.6 0.25 130)';
const colorReference = document.createElement('span');
colorReference.style.color = 'oklch(from #111 l c h / 0.75)';
document.body.append(colorReference);
const definitionColor = getComputedStyle(colorReference).color;
colorReference.remove();
const inactiveTabColor = 'oklch(0.75 0.25 12 / 0.15)';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (predicate, message) => {
	for (let i = 0; i < 100; i++) {
		if (predicate()) return;
		await wait(20);
	}
	throw new Error(message);
};

function textPosition(element, offset) {
	const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	let node;
	while ((node = walker.nextNode())) {
		if (offset < node.length) {
			const range = element.ownerDocument.createRange();
			range.setStart(node, offset);
			range.setEnd(node, offset + 1);
			return range.getBoundingClientRect().left;
		}
		offset -= node.length;
	}
	throw new Error('Text offset is outside the element');
}

async function checkDetachedStructureViewer(host) {
	const root = host.querySelector('.cm-editor');
	const canvas = root.querySelector('.code-structure-view');
	const view = root.querySelector('.cm-content').cmTile.root.view;
	const property = '--opticm-structure-range-padding';
	const errors = [];
	const originalError = console.error;
	console.error = (...args) => errors.push(args);
	try {
		await waitFor(() => canvas.width && canvas.height && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
			.data.some((value, index) => index % 4 === 3 && value > 0), 'Java Viewer guides were not painted');
		const original = canvas.toDataURL();
		const originalWidth = canvas.width;
		const measure = () => {
			view.scrollDOM.dispatchEvent(new Event('scroll'));
			view.measure();
		};

		host.remove();
		measure();
		assert(errors.length === 0 && canvas.toDataURL() === original, 'Detached Java Viewer skips structure measurement');

		// Reattach in the same task so size and intersection observers can miss the removal.
		root.style.setProperty(property, '-2');
		document.body.append(host);
		await waitFor(() => canvas.toDataURL() !== original, 'Java Viewer guides did not repaint after reattachment');
		assert(canvas.width === originalWidth, 'Reattached Java Viewer applies a valid CSS override at the same width');
		// Compare a stable viewport with a scroll change that would trigger a second read.
		for (const moved of [false, true]) {
			const before = canvas.toDataURL();
			root.style.setProperty(property, moved ? '-4' : '-3');
			measure();
			if (moved) {
				const scrollTop = view.scrollDOM.scrollTop;
				Object.defineProperty(view.scrollDOM, 'scrollTop', {
					configurable: true,
					get() {
						host.remove();
						return scrollTop + 1;
					},
				});
			} else {
				host.remove();
			}
			await Promise.resolve();
			if (moved) delete view.scrollDOM.scrollTop;
			assert(errors.length === 0 && canvas.toDataURL() === before,
				'Java Viewer skips a queued draw after detachment' + (moved ? ' with a changed scroll position' : ''));
			document.body.append(host);
			await waitFor(() => canvas.toDataURL() !== before, 'Skipped Java Viewer draw did not recover after reattachment');
		}

		host.style.width = '360px';
		await waitFor(() => canvas.width !== originalWidth, 'Reattached Java Viewer guides did not follow the new width');
		const contentInset = Math.max(0, view.contentDOM.getBoundingClientRect().left - view.scrollDOM.getBoundingClientRect().left);
		assert(canvas.width === Math.round((view.scrollDOM.clientWidth - contentInset) * devicePixelRatio),
			'Java Viewer guides match the resized viewport');

		root.style.setProperty(property, 'invalid');
		measure();
		assert(errors.length === 1 && errors[0].some(error => error instanceof TypeError && error.message.includes(property)),
			'Connected Java Viewer reports invalid structure CSS');
	} finally {
		delete view.scrollDOM.scrollTop;
		console.error = originalError;
		root.style.removeProperty(property);
		host.style.removeProperty('width');
		if (!host.isConnected) document.body.append(host);
	}
}

async function checkWheelAdjustments() {
	const host = document.createElement('div');
	host.className = 'host';
	document.body.append(host);
	let editor;
	try {
		editor = await createEditor(host, { codeLanguage: null, value: 'sample' });
		const line = host.querySelector('.cm-line');
		const wheel = options => {
			const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...options });
			return !line.dispatchEvent(event);
		};
		const lineHeight = () => line.getBoundingClientRect().height;
		const originalHeight = lineHeight();
		const up = { ctrlKey: true, shiftKey: true, deltaY: -100 };
		const down = { ...up, deltaY: 100 };
		assert(!wheel(up) && editor.getSettings().lineHeight === 165, 'line-height shortcut requires editor focus');
		editor.focus();
		assert(wheel(up) && editor.getSettings().lineHeight === 170 && editor.getSettings().fontSize === 16,
			'Ctrl+Shift+wheel up increases only the line height');
		assert(lineHeight() > originalHeight, 'line-height shortcut increases the rendered line height');
		assert(wheel(down) && editor.getSettings().lineHeight === 165 && lineHeight() === originalHeight,
			'Ctrl+Shift+wheel down decreases the line height');
		assert(wheel({ ctrlKey: true, deltaY: -100 }) && editor.getSettings().fontSize === 18 && editor.getSettings().lineHeight === 165,
			'Ctrl+wheel still increases only the font size');
		assert(!wheel({ deltaY: 100 }), 'unmodified wheel input is left to normal scrolling');
		editor.setSettings({ lineHeight: 192 });
		assert(wheel(up) && editor.getSettings().lineHeight === 195, 'line-height shortcut stops at 195%');
		editor.setSettings({ lineHeight: 138 });
		assert(wheel(down) && editor.getSettings().lineHeight === 135, 'line-height shortcut stops at 135%');
	} finally {
		editor?.destroy();
		host.remove();
	}
}

async function checkDeclarationScrollAlignment() {
	const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
	for (const lineWrapping of [false, true]) {
		const host = document.createElement('div');
		host.className = 'host';
		host.style.cssText = `position: fixed; top: 10px; left: 10px; width: ${lineWrapping ? 250 : 550}px`;
		document.body.append(host);
		let editor;
		try {
			const value = Array.from({ length: 150 }, (_, i) => {
				const comment = lineWrapping && i % 4 === 0 ? ` // ${'wrapped content '.repeat(4)}` : '';
				return `const declaration${String(i).padStart(3, '0')} = ${i};${comment}`;
			}).join('\n');
			editor = await createEditor(host, {
				value, fontSize: 18, lineWrapping, structureHighlight: false, referenceHighlight: false, diagnostics: false,
			});
			const content = host.querySelector('.cm-content');
			const scroller = host.querySelector('.cm-scroller');
			const canvas = host.querySelector('.code-structure-view');
			const context = canvas.getContext('2d');
			const clearRect = context.clearRect.bind(context);
			const roundRect = context.roundRect.bind(context);
			const centers = [];
			context.clearRect = (...args) => {
				centers.length = 0;
				return clearRect(...args);
			};
			context.roundRect = (x, y, width, height, radii) => {
				centers.push(y + height / 2);
				return roundRect(x, y, width, height, radii);
			};

			editor.focus();
			const scrollDistance = scroller.scrollHeight - scroller.clientHeight;
			scroller.scrollTop = lineWrapping ? scrollDistance / 2 : scrollDistance;
			for (let i = 0; i < 4; i++) await nextFrame();
			for (const deltaY of [-100, -100, 100, 100]) {
				content.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, deltaY }));
				await nextFrame();
				const frameTop = canvas.getBoundingClientRect().top;
				const halfLineHeight = parseFloat(getComputedStyle(content).lineHeight) / 2;
				const visibleCenters = Array.from(content.querySelectorAll('.cm-syntax-definition'), identifier => {
					const { top, bottom } = identifier.getBoundingClientRect();
					return (top + bottom) / 2 - frameTop;
				}).filter(y => y > halfLineHeight && y < scroller.clientHeight - halfLineHeight);
				const maxOffset = Math.max(...visibleCenters.map(y => Math.min(...centers.map(center => Math.abs(center - y)))));
				assert(visibleCenters.length > 0 && maxOffset < 1,
					`declarations align on the first frame after changing line height (${lineWrapping ? 'wrapped middle' : 'document end'})`,
					` (offset ${maxOffset}px, wheel delta ${deltaY})`);
			}
		} finally {
			editor?.destroy();
			host.remove();
		}
	}
}

async function checkColorSchemes() {
	const nativeMatchMedia = window.matchMedia;
	const preference = new EventTarget();
	preference.matches = true;
	window.matchMedia = query => query === '(prefers-color-scheme: dark)' ? preference : nativeMatchMedia.call(window, query);
	const editorHost = document.createElement('div');
	const viewerHost = document.createElement('div');
	editorHost.className = viewerHost.className = 'host';
	document.body.append(editorHost, viewerHost);
	const appearance = host => getComputedStyle(host.querySelector('.cm-editor')).colorScheme;
	const pixels = () => editorHost.querySelector('.code-structure-view')?.toDataURL();
	let editor, viewer;
	try {
		const value = 'function run() { return 1; }';
		editor = await createEditor(editorHost, { value, colorScheme: 'auto' });
		viewer = await createStandaloneViewer(viewerHost, { value });
		assert(appearance(editorHost) === 'dark' && appearance(viewerHost) === 'light',
			'auto follows the initial browser preference while the default viewer stays light');
		await waitFor(() => editorHost.querySelector('.code-structure-view')?.getContext('2d')
			.getImageData(0, 0, 120, 40).data.some(value => value !== 0), 'dark structure canvas was not painted');
		const darkPixels = pixels();
		preference.matches = false;
		preference.dispatchEvent(new Event('change'));
		assert(appearance(editorHost) === 'light' && editor.getSettings().colorScheme === 'auto',
			'live browser changes update the appearance and keep the auto setting');
		await waitFor(() => pixels() !== darkPixels, 'structure canvas did not repaint after a preference change');

		editor.setSettings({ colorScheme: 'dark' });
		viewer.setSettings({ colorScheme: 'auto' });
		assert(appearance(editorHost) === 'dark' && appearance(viewerHost) === 'light',
			'editor and viewer can change modes independently');
		preference.matches = true;
		preference.dispatchEvent(new Event('change'));
		editor.setSettings({ colorScheme: 'light' });
		assert(appearance(editorHost) === 'light' && appearance(viewerHost) === 'dark' && viewer.getValue() === value,
			'standalone viewer follows browser changes and retains its document');
		const viewerRoot = viewerHost.firstElementChild;
		viewer.destroy();
		viewer = null;
		preference.matches = false;
		preference.dispatchEvent(new Event('change'));
		assert(viewerRoot.dataset.opticmColorScheme === 'dark', 'destroy stops listening for browser preference changes');
	} finally {
		editor?.destroy();
		viewer?.destroy();
		editorHost.remove();
		viewerHost.remove();
		window.matchMedia = nativeMatchMedia;
	}
}

async function checkResourceCleanup() {
	const nativeWorker = globalThis.Worker;
	originalWorkerConstructor = nativeWorker;
	const add = EventTarget.prototype.addEventListener;
	const remove = EventTarget.prototype.removeEventListener;
	const workers = new Map();
	const listeners = [];
	const host = document.createElement('div');
	host.className = 'host';
	document.body.append(host);

	globalThis.Worker = class extends nativeWorker {
		constructor(...args) {
			super(...args);
			workers.set(this, 0);
		}
		terminate() {
			workers.set(this, workers.get(this) + 1);
			super.terminate();
		}
	};
	const capture = options => typeof options === 'boolean' ? options : !!options?.capture;
	const matches = (entry, target, type, callback, options) =>
		entry.target === target && entry.type === type && entry.callback === callback && entry.capture === capture(options);
	EventTarget.prototype.addEventListener = function (type, callback, options) {
		add.call(this, type, callback, options);
		const signal = options?.signal;
		const trackedTarget = this === globalThis || this === document ||
			(this instanceof Element && host.contains(this) && (signal || this.classList.contains('cm-scroller')));
		if (trackedTarget && callback && !signal?.aborted && !options?.once &&
			!listeners.some(entry => matches(entry, this, type, callback, options))) {
			listeners.push({ target: this, type, callback, capture: capture(options), signal });
		}
	};
	EventTarget.prototype.removeEventListener = function (type, callback, options) {
		remove.call(this, type, callback, options);
		const index = listeners.findIndex(entry => matches(entry, this, type, callback, options));
		if (index !== -1) listeners.splice(index, 1);
	};
	const activeListeners = () => listeners.filter(entry => !entry.signal?.aborted);
	let instance;
	try {
		for (const [name, create, settings] of [
			['Editor', createEditor, { functionLineNumbers: true, functionScrollMarkers: true, easyLineSelection: true }],
			['Viewer', createViewer, {}],
			['standalone Viewer', createStandaloneViewer, {}],
		]) {
			for (const [codeLanguage, value] of [
				['javascript', 'function run() { return 1; }'],
				['java', 'class Example { void run() {} }'],
			]) {
				const previousWorkers = workers.size;
				instance = await create(host, { codeLanguage, value, ...settings });
				assert(workers.size === previousWorkers + 1 && activeListeners().length > 0,
					`${name} (${codeLanguage}) starts a Worker and registers tracked listeners`);
				const pending = name === 'Editor'
					? instance.analyzeNow().then(() => false, error => /destroyed/i.test(error.message))
					: instance.setValue(value + '\n').then(() => true);
				instance.destroy();
				instance.destroy();
				assert(await pending, `${name} (${codeLanguage}) settles analysis interrupted by destroy`);
				const remaining = activeListeners();
				assert(
					!host.childNodes.length && [...workers].every(([worker, terminations]) =>
						terminations === 1 && worker.onmessage === null && worker.onerror === null && worker.onmessageerror === null),
					`${name} (${codeLanguage}) removes its DOM and terminates its Worker exactly once with handlers detached`,
				);
				assert(!remaining.length, `${name} (${codeLanguage}) releases its tracked event listeners`,
					remaining.length ? `: ${remaining.map(entry => entry.type).join(', ')}` : '');
				instance = null;
				listeners.length = 0;
			}
		}
	} finally {
		instance?.destroy();
		globalThis.Worker = nativeWorker;
		EventTarget.prototype.addEventListener = add;
		EventTarget.prototype.removeEventListener = remove;
		host.remove();
	}
}

// Inspect rendered UI, without retrieving the underlying editor instance.
const searchLabel = (editor, host) => {
	editor.execute('find');
	const dialog = host.querySelector('.cm-search');
	const label = dialog.querySelector('input[name="search"]').getAttribute('aria-label');
	dialog.querySelector('button[name="close"]').click();
	return label;
};
const escape = host => host.querySelector('.cm-content').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
const mac = /Mac/.test(navigator.platform);
const mod = mac ? { metaKey: true } : { ctrlKey: true };
const press = (host, key, modifiers = {}) => host.querySelector('.cm-content').dispatchEvent(
	new KeyboardEvent('keydown', {
		key,
		keyCode   : key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
		bubbles   : true,
		cancelable: true,
		...modifiers,
	}),
);
let a, b;
try {
	await checkWheelAdjustments();
	await checkDeclarationScrollAlignment();
	await checkColorSchemes();
	a = await createEditor(document.querySelector('#a'), { value: 'function one() { return 1; }', language: 'ja', autoFormat: false });
	b = await createEditor(document.querySelector('#b'), { value: 'function two() { return 2; }', language: 'en', autoFormat: false });
	assert(!window.CodeMirror && !window.acorn && !window.JSHINT && !window.tern, 'no library globals');
	const firstAnalysis = a.getAnalysis();
	const secondAnalysis = b.getAnalysis();
	const analysisKeys = [
		'complete', 'declarations', 'references', 'sections', 'sourceLength', 'stale',
		'structures', 'syntax', 'syntaxComplete', 'text', 'version',
	].join(',');
	assert(
		firstAnalysis.text === 'function one() { return 1; }' && secondAnalysis.text === 'function two() { return 2; }' &&
			[firstAnalysis, secondAnalysis].every(snapshot => snapshot.structures.some(range => range.kind === 'function')),
		'independent analysis',
	);
	assert(Object.keys(firstAnalysis).sort().join(',') === analysisKeys, 'public JavaScript analysis uses the shared format');
	assert(getComputedStyle(document.querySelector('#host-page')).color === 'rgb(1, 2, 3)', 'host CSS unaffected');
	assert(!('getCodeMirror' in a), 'public API does not expose editor instance');
	for (const [codeLanguage, opening] of [['javascript', 'function f() {'], ['java', 'class Example {']]) {
		const host = document.createElement('div');
		document.body.append(host);
		const editor = await createEditor(host, { codeLanguage, autoFormat: false });
		try {
			for (const enabled of [true, false, true]) {
				assert(editor.getSettings().autoIndent === enabled, `${codeLanguage}: autoIndent is ${enabled}`);
				editor.loadDocument(`${opening}\n\t`);
				editor.moveTo({ line: 1, ch: 1 });
				assert(document.execCommand('insertText', false, '}'), `${codeLanguage}: accepts closing brace input`);
				await waitFor(() => editor.getValue().endsWith('}'), `${codeLanguage}: closing brace input reaches editor state`);
				const expected = `${opening}\n${enabled ? '' : '\t'}}`;
				const actual = editor.getValue();
				assert(
					actual === expected,
					`${codeLanguage}: closing brace indentation with autoIndent=${enabled}`,
					`. Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
				);
				editor.setSettings({ autoIndent: !enabled });
			}
		} finally {
			editor.destroy();
			host.remove();
		}
	}
	const editorA = document.querySelector('#a .cm-editor');
	const editorB = document.querySelector('#b .cm-editor');
	const whitespaceLines = () => [...editorA.querySelectorAll('.cm-content .cm-line')];
	a.loadDocument('a  \u3000\u3000  b\n"\u3000\u3000" //\u3000');
	const spaceMarks = line => [...line.querySelectorAll('.cm-opticm-space')];
	const fullWidthMarks = line => spaceMarks(line).filter(mark => mark.textContent === '\u3000');
	const fullWidth = fullWidthMarks(whitespaceLines()[0]);
	const ordinary = spaceMarks(whitespaceLines()[0]).find(mark => mark.textContent === ' ');
	assert(
		fullWidth.map(mark => mark.textContent).join('') === '\u3000\u3000' &&
			getComputedStyle(fullWidth[0]).backgroundSize === 'calc(100% - 2px) 4px' &&
			getComputedStyle(ordinary).backgroundSize === 'calc(100% - 2px) 2px' &&
			fullWidth[0].getBoundingClientRect().width > ordinary.getBoundingClientRect().width,
		'ideographic spaces have a wider, 4px-thick underline while ordinary spaces remain 2px',
	);
	const gradientColor = mark => {
		const gradient = getComputedStyle(mark).backgroundImage;
		const color = gradient.match(/^linear-gradient\((.+), \1\)$/)?.[1];
		if (!color) throw new Error('Expected a solid-color underline: ' + gradient);
		return color;
	};
	assert(
		gradientColor(ordinary) === 'oklch(0.75 0.25 12 / 0.35)' &&
			gradientColor(fullWidth[0]) === 'oklch(0.75 0.25 12 / 0.25)',
		'ideographic-space underlines use the same red with lower opacity',
	);
	editorA.style.setProperty('--opticm-whitespace-active-color', '#804020');
	editorA.style.setProperty('--opticm-whitespace-full-width-active-color', '#123456');
	assert(
		gradientColor(ordinary) === 'rgb(128, 64, 32)' && gradientColor(fullWidth[0]) === 'rgb(18, 52, 86)',
		'ordinary and ideographic space underline colors can be customized independently',
	);
	editorA.style.removeProperty('--opticm-whitespace-active-color');
	editorA.style.removeProperty('--opticm-whitespace-full-width-active-color');
	const activeMarks = spaceMarks(whitespaceLines()[0]);
	assert(
		activeMarks.map(mark => mark.textContent).join('') === '  \u3000\u3000  ' &&
			activeMarks.length === 6 && activeMarks.every(mark => {
				const style = getComputedStyle(mark);
				const size = mark.textContent === '\u3000' ? 'calc(100% - 2px) 4px' : 'calc(100% - 2px) 2px';
				return style.backgroundSize === size && style.backgroundPosition === '50% 100%';
			}) && activeMarks.every((mark, i) => !i ||
				Math.abs(activeMarks[i - 1].getBoundingClientRect().right - mark.getBoundingClientRect().left) < 1),
		'adjacent ordinary and ideographic spaces have separate underlines with gaps',
	);
	a.replaceRange('\u3000', { line: 0, ch: 2 });
	assert(
		spaceMarks(whitespaceLines()[0]).map(mark => mark.textContent).join('|') === ' |\u3000| |\u3000|\u3000| | ',
		'editing inside a mixed run preserves one mark per space',
	);
	a.replaceRange('', { line: 0, ch: 2 }, { line: 0, ch: 3 });
	assert(
		spaceMarks(whitespaceLines()[0]).map(mark => mark.textContent).join('|') === ' | |\u3000|\u3000| | ',
		'deleting inside a mixed run preserves separate marks',
	);
	assert(
		fullWidthMarks(whitespaceLines()[1]).map(mark => mark.textContent).join('') === '\u3000\u3000\u3000' &&
			fullWidthMarks(whitespaceLines()[1]).every(mark => getComputedStyle(mark).backgroundImage === 'none'),
		'ideographic spaces in strings and comments are marked but hidden on inactive lines',
	);
	a.moveTo({ line: 1, ch: 0 }, { focus: false });
	assert(
		fullWidthMarks(whitespaceLines()[1]).every(mark =>
			getComputedStyle(mark).backgroundImage.includes('linear-gradient') &&
			getComputedStyle(mark).backgroundSize === 'calc(100% - 2px) 4px'),
		'ideographic spaces in strings and comments become visible on the active line',
	);
	a.replaceSelection('\u3000');
	assert(
		fullWidthMarks(whitespaceLines()[1]).map(mark => mark.textContent).join('').length === 4,
		'ideographic space decorations update after editing',
	);
	a.replaceRange('', { line: 1, ch: 0 }, { line: 1, ch: 1 });
	assert(
		fullWidthMarks(whitespaceLines()[1]).map(mark => mark.textContent).join('').length === 3,
		'ideographic space decorations update after deletion',
	);
	a.loadDocument('a \tb\nc \td');
	assert(
		getComputedStyle(whitespaceLines()[0].querySelector('.cm-opticm-space')).backgroundImage.includes('linear-gradient') &&
			getComputedStyle(whitespaceLines()[1].querySelector('.cm-opticm-space')).backgroundImage === 'none' &&
			getComputedStyle(whitespaceLines()[1].querySelector('.cm-highlightTab'), '::before').color === inactiveTabColor,
		'component preserves active-space and inactive-tab display',
	);
	a.loadDocument('    let sample = 1;');
	await waitFor(() => a.getAnalysis() !== null, 'declaration analysis is ready');
	const declarationAboveRuler = () => {
		const rulerOverlay = editorA.querySelector('.cm-ruler-overlay');
		const structureOverlay = editorA.querySelector('.cm-structure-overlay');
		const rule = rulerOverlay?.querySelector('.cm-opticm-rulers > span:nth-child(2)');
		const canvas = structureOverlay?.querySelector('canvas');
		if (!rule || !canvas?.width || !canvas.height ||
			getComputedStyle(rulerOverlay).zIndex !== getComputedStyle(structureOverlay).zIndex ||
			!(rulerOverlay.compareDocumentPosition(structureOverlay) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
		const ruleBox = rule.getBoundingClientRect(), canvasBox = canvas.getBoundingClientRect();
		const lineBox = whitespaceLines()[0].getBoundingClientRect();
		const x = Math.floor((ruleBox.left + 1 - canvasBox.left) * canvas.width / canvasBox.width);
		const y = Math.floor(((lineBox.top + lineBox.bottom) / 2 - canvasBox.top) * canvas.height / canvasBox.height);
		return x >= 0 && x < canvas.width && y >= 0 && y < canvas.height &&
			canvas.getContext('2d').getImageData(x, y, 1, 1).data[3] > 0;
	};
	await waitFor(declarationAboveRuler, 'declaration is painted above the overlapping ruler');
	assert(declarationAboveRuler(), 'declaration canvas is above an overlapping ruler');
	a.setSettings({ structureHighlight: false, declarationHighlight: false, referenceHighlight: false });
	assert(!editorA.querySelector('.cm-structure-overlay'), 'all structure features can be disabled');
	a.setSettings({ declarationHighlight: true });
	await waitFor(declarationAboveRuler, 'declaration remains above the ruler after structure is re-enabled');
	a.setSettings({ rulers: false });
	a.setSettings({ rulers: true });
	await waitFor(declarationAboveRuler, 'declaration remains above the ruler after rulers are re-enabled');
	assert(declarationAboveRuler(), 'overlay order survives re-enabling either extension');
	a.setSettings({ structureHighlight: true, declarationHighlight: true, referenceHighlight: true });
	a.loadDocument('function one() { return 1; }');
	await waitFor(() => a.getAnalysis() !== null, 'restored document analysis is ready');
	let displayAnalysisEvents = 0;
	const offDisplayAnalysis = a.on('analysis', () => displayAnalysisEvents++);
	a.setSettings({ structureHighlight: false, declarationHighlight: false, referenceHighlight: false });
	assert(!editorA.querySelector('.cm-structure-overlay'), 'disabling all three canvas features removes the structure view');
	a.setSettings({ referenceHighlight: true });
	assert(editorA.querySelector('.cm-structure-overlay'), 'reference highlighting can be enabled on its own');
	a.setSettings({ referenceHighlight: false });
	a.setSettings({ structureHighlight: true, declarationHighlight: false });
	assert(editorA.querySelector('.cm-structure-overlay'), 'structure highlighting can be enabled without declaration highlighting');
	a.setSettings({ structureHighlight: false, declarationHighlight: true });
	assert(editorA.querySelector('.cm-structure-overlay'), 'declaration highlighting can be enabled without structure highlighting');
	a.setSettings({ structureHighlight: true, declarationHighlight: true, referenceHighlight: true });
	a.setSettings({ syntaxHighlight: false, semanticHighlight: true });
	assert(editorA.classList.contains('cm-syntax-highlighting'), 'semantic highlighting can remain enabled without syntax coloring');
	a.setSettings({ syntaxHighlight: false, semanticHighlight: false });
	assert(!editorA.classList.contains('cm-syntax-highlighting'), 'disabling both syntax features removes their extension');
	a.setSettings({ syntaxHighlight: true, semanticHighlight: true, bracketMatching: false });
	assert(!editorA.classList.contains('cm-bracket-matching'), 'bracket matching can be disabled independently');
	a.setSettings({ bracketMatching: true });
	assert(editorA.classList.contains('cm-bracket-matching'), 'bracket matching can be re-enabled');
	await wait(650);
	assert(displayAnalysisEvents === 0, 'display setting changes do not schedule another parse');
	offDisplayAnalysis();
	for (const [text, count] of [['', 1], ['first\nsecond\n', 3]]) {
		a.loadDocument(text);
		assert(a.getLineCount() === count, 'line count includes empty and trailing lines: ' + count);
	}
	a.loadDocument('function one() { return 1; }');
	const clipboardEvents = [];
	const offCopy = a.on('copy', event => clipboardEvents.push(['copy', event.text]));
	const offCut = a.on('cut', event => clipboardEvents.push(['cut', event.text]));
	a.focus();
	press(editorA, 'a', mod);
	assert(a.getSelection() === a.getValue(), 'select-all shortcut selects the entire document');
	const selectedLineStyle = getComputedStyle(editorA.querySelector('.cm-line'));
	assert(
		editorA.classList.contains('cm-has-selection') && editorA.querySelector('.cm-activeLine') &&
			editorA.querySelector('.cm-activeLineGutter') && selectedLineStyle.boxShadow === 'none',
		'JavaScript selection hides the active-line frame while retaining standard active-line classes',
	);
	const activeLiteral = editorA.querySelector('.cm-activeLine .cm-syntax-literal');
	assert(
		activeLiteral && getComputedStyle(activeLiteral).textShadow === 'none',
		'JavaScript literals on the active line remain without a text shadow during selection',
	);
	const selectionBackgrounds = () => [...editorA.querySelectorAll('.cm-full-line-selectionLayer .cm-selectionBackground')];
	await waitFor(() => selectionBackgrounds().length, 'selection is rendered');
	const selectedLineBox = editorA.querySelector('.cm-line').getBoundingClientRect();
	const singleLineBox = selectionBackgrounds()[0].getBoundingClientRect();
	assert(
		Math.abs(singleLineBox.top - selectedLineBox.top) < 1 && Math.abs(singleLineBox.height - selectedLineBox.height) < 1,
		'single-line selection fills the entire visual line height',
	);
	const selectionColor = () => getComputedStyle(selectionBackgrounds()[0]).backgroundColor;
	try {
		await waitFor(() => editorA.classList.contains('cm-focused'), 'editor focus is reflected in the selection style');
	} catch (error) {
		const focus = {
			documentFocused: document.hasFocus(),
			contentFocused : document.activeElement === editorA.querySelector('.cm-content'),
			activeElement  : document.activeElement?.tagName,
			editorFocused  : a.hasFocus(),
		};
		throw new Error(`${error.message} (${JSON.stringify(focus)})`, { cause: error });
	}
	const focusedSelectionColor = selectionColor();
	a.blur();
	await waitFor(() => !editorA.classList.contains('cm-focused'), 'editor blur is reflected in the selection style');
	assert(selectionColor() === focusedSelectionColor, 'selection background color is the same with and without focus');
	a.focus();
	const selectionLayer = editorA.querySelector('.cm-full-line-selectionLayer');
	assert(
		Number(getComputedStyle(selectionLayer).zIndex) > Number(getComputedStyle(editorA.querySelector('.cm-structure-overlay')).zIndex),
		'selection highlight is painted above the structure canvas and editor background',
	);
	for (const type of ['copy', 'cut']) {
		editorA.querySelector('.cm-content').dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }));
	}
	assert(clipboardEvents.length === 2 && clipboardEvents.every(([, text]) => text === 'function one() { return 1; }'), 'clipboard events expose selection before cutting');
	offCopy();
	offCut();
	a.loadDocument('one\ntwo\nthree');
	a.focus();
	press(editorA, 'a', mod);
	await waitFor(() => selectionBackgrounds().length >= 3, 'multiline selection is rendered');
	const lineHeight = editorA.querySelector('.cm-line').getBoundingClientRect().height;
	assert(
		selectionBackgrounds().every(background => Math.abs(background.getBoundingClientRect().height - lineHeight) < 1),
		'multiline selection uses the same full visual-line height for every band',
	);
	a.loadDocument('one\ntwo');
	const restoredLine = editorA.querySelector('.cm-activeLine');
	assert(
		!editorA.classList.contains('cm-has-selection') && restoredLine && editorA.querySelector('.cm-activeLineGutter') &&
			getComputedStyle(restoredLine).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
			getComputedStyle(restoredLine).boxShadow !== 'none',
		'collapsing the selection restores active-line and gutter highlighting',
	);
	editorA.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('cut', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }));
	assert(a.getValue() === 'one\ntwo', 'cut without a selection leaves the current line intact');
	a.moveTo({ line: 0, ch: 1 });
	press(editorA, 'Tab');
	assert(a.getValue() === 'o\tne\ntwo', 'Tab inserts a tab at the caret');
	press(editorA, 'd', mod);
	assert(a.getValue() === 'two', 'legacy delete-line shortcut');
	press(editorA, 'z', mod);
	assert(a.getValue().endsWith('\ntwo'), 'keyboard undo restores the deleted line');
	press(editorA, mac ? 'y' : 'Z', { ...mod, shiftKey: !mac });
	assert(a.getValue() === 'two', 'legacy keyboard redo removes the line again');
	press(editorA, mac ? 'f' : 'F', { ...mod, altKey: mac, shiftKey: !mac });
	const replaceField = editorA.querySelector('.cm-search input[name="replace"]');
	assert(replaceField && document.activeElement === replaceField, 'legacy replace shortcut focuses the replacement field');
	editorA.querySelector('.cm-search button[name="close"]').click();
	a.setSettings({ autoFormat: true });
	a.loadDocument('class Hoge {}');
	a.moveTo({ line: 0, ch: 'class Hoge {'.length });
	press(editorA, 'Enter');
	assert(a.getValue() === 'class Hoge {\n\t\n}', 'Enter between class braces keeps indentation with auto-format enabled');
	a.setSettings({ autoFormat: false });
	a.loadDocument('function one() { return 1; }');
	b.focus();
	const focusEvents = [];
	const offFocus = a.on('focus', () => focusEvents.push('focus'));
	const offBlur = a.on('blur', () => focusEvents.push('blur'));
	a.focus();
	assert(a.hasFocus() && !b.hasFocus(), 'focus API targets one editor');
	a.blur();
	assert(!a.hasFocus() && focusEvents.join(',') === 'focus,blur', 'blur API and focus events');
	offFocus();
	offBlur();
	a.setSettings({ readOnly: true });
	a.focus();
	assert(a.hasFocus(), 'read-only editor can receive focus');
	a.setSettings({ disabled: true });
	assert(!a.hasFocus(), 'disabling editor removes input focus');
	b.focus();
	a.focus();
	a.blur();
	assert(!a.hasFocus() && b.hasFocus(), 'disabled focus and unrelated blur do not steal focus');
	a.setSettings({ readOnly: false, disabled: false });
	const clipboardCalls = [];
	const originalExecCommand = document.execCommand;
	try {
		document.execCommand = command => {
			clipboardCalls.push(command);
			assert(editorA.contains(document.activeElement), 'clipboard command focuses target editor: ' + command);
			return true;
		};
		for (const command of ['cut', 'copy', 'paste']) {
			b.focus();
			a.execute(command);
		}
		assert(clipboardCalls.join(',') === 'cut,copy,paste', 'clipboard commands delegate to document');
		clipboardCalls.length = 0;
		a.setSettings({ readOnly: true });
		for (const command of ['cut', 'copy', 'paste']) {
			a.execute(command);
		}
		assert(clipboardCalls.join(',') === 'copy', 'read-only allows copy only');
		clipboardCalls.length = 0;
		a.setSettings({ disabled: true });
		for (const command of ['cut', 'copy', 'paste']) {
			a.execute(command);
		}
		assert(clipboardCalls.length === 0, 'disabled blocks clipboard commands');
	} finally {
		document.execCommand = originalExecCommand;
		a.setSettings({ readOnly: false, disabled: false });
	}
	const cursorUrls = [];
	assert(a.getSettings().easyLineSelection === false, 'easy selection defaults to off');
	a.setSettings({ gutterLineSelection: true });
	assert(a.getSettings().easyLineSelection, 'legacy option enables easy selection');
	for (const lineSelection of [false, true]) {
		a.setEasyLineSelectionMode(lineSelection);
		const cursor = getComputedStyle(editorA.querySelector('.cm-lineNumbers .cm-gutterElement:not([style*="visibility: hidden"])')).cursor;
		const edgeCursor = getComputedStyle(editorA.querySelector('.cm-gutters'), '::after').cursor;
		const url = cursor.match(/url\("(data:image\/svg\+xml[^"\n]+)"\)/)?.[1];
		assert(url && cursor.endsWith('22 8, pointer'), 'embedded cursor and hotspot: ' + lineSelection);
		assert(edgeCursor === cursor, 'gutter edge matches line-number cursor: ' + lineSelection);
		const image = new Image();
		image.src = url;
		await image.decode();
		assert(image.naturalWidth === 32 && image.naturalHeight === 32, 'embedded cursor decodes: ' + lineSelection);
		cursorUrls.push(url);
	}
	assert(cursorUrls[0] !== cursorUrls[1], 'line selection changes embedded cursor');
	a.setLineSelectionMode(false);
	a.setSettings({ gutterLineSelection: false });
	assert(
		editorA.classList.contains('cm-gutter-line-selection') && !editorA.classList.contains('cm-easy-line-selection'),
		'legacy option turns off only easy selection',
	);
	const themeRoot = editorA.closest('.opticm');
	const colorProbe = document.createElement('div');
	colorProbe.className = 'cm-editor cm-syntax-highlighting cm-focused ime';
	colorProbe.innerHTML = '<div class="cm-selectionBackground"></div><div class="cm-activeLine"></div>' +
		'<div class="cm-line error-line"></div><div class="cm-cursor"></div><div class="cm-gutters"></div>' +
		'<div class="cm-selectionMatch"></div><div class="cm-tooltip"></div><div class="cm-panels"></div>' +
		'<span class="cm-syntax-keyword"></span>';
	themeRoot.append(colorProbe);
	try {
		const probeStyle = (selector, pseudo) => getComputedStyle(colorProbe.querySelector(selector), pseudo);
		const shadowReference = document.createElement('div');
		colorProbe.append(shadowReference);
		shadowReference.style.boxShadow = '0 0 4px oklch(from #111 l c h / 15%), 0 2px 4px oklch(from #111 l c h / 10%)';
		const defaultLineShadow = getComputedStyle(shadowReference).boxShadow;
		shadowReference.style.boxShadow = '0 0 2px oklch(from #111 l c h / 15%), 0 2px 4px oklch(from #111 l c h / 25%)';
		assert(
			probeStyle('.cm-activeLine').boxShadow === defaultLineShadow &&
				probeStyle('.cm-tooltip').boxShadow === getComputedStyle(shadowReference).boxShadow &&
				probeStyle('.cm-panels').boxShadow === getComputedStyle(shadowReference).boxShadow,
			'component shadow defaults use the light theme text color',
		);
		const customShadow = 'inset 1px 2px 3px 4px rgb(10 20 30), 5px 6px 7px rgb(40 50 60)';
		shadowReference.style.boxShadow = customShadow;
		colorProbe.style.setProperty('--opticm-focused-line-shadow', customShadow);
		colorProbe.style.setProperty('--opticm-popup-shadow', 'none');
		assert(
			probeStyle('.cm-activeLine').boxShadow === getComputedStyle(shadowReference).boxShadow &&
				probeStyle('.cm-tooltip').boxShadow === 'none' && probeStyle('.cm-panels').boxShadow === 'none',
			'component shadow properties accept complete box-shadow values',
		);
		colorProbe.classList.add('cm-has-selection');
		assert(probeStyle('.cm-activeLine').boxShadow === 'none', 'selection still suppresses the focused line shadow');
		colorProbe.classList.remove('cm-has-selection');
		colorProbe.style.setProperty('--opticm-default-syntax-keyword-color', '#123456');
		assert(probeStyle('.cm-syntax-keyword').color === 'rgb(18, 52, 86)',
			'component syntax colors use their centralized defaults');
		for (const name of [
			'selection-background', 'focused-line-background', 'error-line-background', 'cursor-color',
			'ime-cursor-background', 'function-background', 'gutter-color', 'selection-match-border-color',
		]) colorProbe.style.setProperty('--opticm-' + name, '#234567');
		assert(
			probeStyle('.cm-selectionBackground').backgroundColor === 'rgb(35, 69, 103)' &&
				probeStyle('.cm-activeLine').backgroundColor === 'rgb(35, 69, 103)' &&
				probeStyle('.error-line').backgroundColor === 'rgb(35, 69, 103)' &&
				probeStyle('.cm-cursor', '::before').borderLeftColor === 'rgb(35, 69, 103)' &&
				probeStyle('.cm-cursor').backgroundColor === 'rgb(35, 69, 103)' &&
				probeStyle('.cm-gutters').backgroundColor === 'rgb(35, 69, 103)' &&
				probeStyle('.cm-gutters').color === 'rgb(35, 69, 103)' &&
				probeStyle('.cm-selectionMatch').borderBottomColor === 'rgb(35, 69, 103)',
			'component colors can be overridden independently through theme properties',
		);
		colorProbe.style.removeProperty('--opticm-cursor-color');
		const cursorColor = probeStyle('.cm-cursor', '::before').borderLeftColor;
		colorProbe.style.setProperty('--opticm-l-brown', '#2468ac');
		assert(probeStyle('.cm-cursor', '::before').borderLeftColor !== cursorColor,
			'centralized component color defaults follow the editor palette');
	} finally {
		colorProbe.remove();
	}
	const defaultEditorBackground = 'rgb(255, 255, 255)';
	assert(getComputedStyle(editorA).backgroundColor === defaultEditorBackground && getComputedStyle(editorA).color === 'rgb(17, 17, 17)', 'default editor background is white');
	themeRoot.style.setProperty('--opticm-color-editor', '#123456');
	assert(getComputedStyle(editorA).backgroundColor === 'rgb(18, 52, 86)', 'theme custom properties update at runtime');
	assert(getComputedStyle(editorB).backgroundColor === defaultEditorBackground, 'theme custom properties isolated per editor');
	themeRoot.style.removeProperty('--opticm-color-editor');
	a.loadDocument('function first() {\n\tvar firstValue = 1; console.log(firstValue);\n}\nfunction second() {\n\tvar secondValue = 2;\n}');
	await a.analyzeNow();
	const local = editorA.querySelector('.cm-syntax-local-reference');
	assert(
		local?.textContent === 'firstValue' && getComputedStyle(local).color === localReferenceColor,
		'local variable references use the local variable color',
	);
	assert(
		[...editorA.querySelectorAll('.cm-syntax-variable')].some(node =>
			node.textContent === 'console' && getComputedStyle(node).color === getComputedStyle(editorA).color),
		'global variable references use the editor text color',
	);
	const jsReference = () => [...editorA.querySelectorAll('.cm-syntax-variable-reference')]
		.find(node => node.textContent === 'firstValue');
	const jsReferenceStyle = getComputedStyle(jsReference());
	const jsReferenceAppearance = {
		background: jsReferenceStyle.backgroundColor,
		shadow: jsReferenceStyle.boxShadow,
		radius: jsReferenceStyle.borderRadius,
	};
	assert(jsReferenceAppearance.shadow === 'none', 'JavaScript reference background is drawn on canvas');
	a.moveTo({ line: 1, ch: 0 }, { focus: false });
	assert(
		getComputedStyle(jsReference()).boxShadow === 'none',
		'JavaScript reference shadow is hidden on the active line',
	);
	a.moveTo({ line: 0, ch: 0 }, { focus: false });
	a.setSettings({ analysis: false });
	a.loadDocument('function f() { let item = 1; return item; }');
	assert(
		editorA.querySelector('.cm-syntax-local-reference')?.textContent === 'item',
		'JavaScript syntax highlighting remains immediate when background analysis is disabled',
	);
	a.replaceDocument('function f() { let other = 1; return item; }');
	assert(
		!editorA.querySelector('.cm-syntax-local-reference') &&
			[...editorA.querySelectorAll('.cm-syntax-variable')].some(node => node.textContent === 'item'),
		'JavaScript edits immediately update local reference classification',
	);
	a.setSettings({ analysis: true });
	a.loadDocument('function first() {\n\tvar firstValue = 1; console.log(firstValue);\n}\nfunction second() {\n\tvar secondValue = 2;\n}');
	await a.analyzeNow();
	const ruler = editorA.querySelector('.cm-opticm-rulers');
	assert(
		[...ruler.children].map(rule => rule.style.getPropertyValue('--ruler-column')).join(',') === '4,8,12' &&
			[...ruler.children].every(rule => getComputedStyle(rule).borderLeftStyle === 'dashed'),
		'three dashed rulers mark the original indentation columns',
	);
	themeRoot.style.setProperty('--opticm-indent-ruler-color', '#123456');
	assert(
		getComputedStyle(ruler.firstElementChild).borderLeftColor === 'rgb(18, 52, 86)' &&
			getComputedStyle(editorB.querySelector('.cm-opticm-rulers > span')).borderLeftColor !== 'rgb(18, 52, 86)',
		'component ruler styling can be customized independently',
	);
	themeRoot.style.removeProperty('--opticm-indent-ruler-color');
	a.setSettings({ rulers: false });
	assert(
		!editorA.querySelector('.cm-ruler-overlay') && editorB.querySelector('.cm-ruler-overlay'),
		'ruler setting disables guides only in the selected editor',
	);
	a.setSettings({ rulers: true });
	assert(
		editorA.querySelectorAll('.cm-opticm-rulers > span').length === 3,
		'ruler setting restores guides',
	);
	await new Promise(resolve => setTimeout(resolve, 120));
	const restoredRuler = editorA.querySelector('.cm-opticm-rulers');
	const firstLine = editorA.querySelector('.cm-content .cm-line');
	assert(
		Math.abs(restoredRuler.firstElementChild.getBoundingClientRect().left -
			(firstLine.getBoundingClientRect().left + parseFloat(getComputedStyle(firstLine).paddingLeft) +
			4 * parseFloat(restoredRuler.style.getPropertyValue('--ruler-character-width')))) < 1,
		'component ruler aligns with its padded text after re-enabling',
	);
	const oldRulerWidth = parseFloat(restoredRuler.style.getPropertyValue('--ruler-character-width'));
	const oldLineHeight = firstLine.getBoundingClientRect().height;
	a.setSettings({ fontSize: 24 });
	await waitFor(() => parseFloat(restoredRuler.style.getPropertyValue('--ruler-character-width')) > oldRulerWidth &&
		firstLine.getBoundingClientRect().height > oldLineHeight, 'font change updates ruler metrics without editing');
	const changedRulerWidth = parseFloat(restoredRuler.style.getPropertyValue('--ruler-character-width'));
	const textWidth = document.createRange();
	const textNode = [...firstLine.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.length >= 4);
	if (textNode) {
		textWidth.setStart(textNode, 0);
		textWidth.setEnd(textNode, 4);
		assert(
			Math.abs(textWidth.getBoundingClientRect().width / 4 - changedRulerWidth) < 1,
			'ruler uses the new character width after font size changes',
		);
	}
	a.setSettings({ fontSize: 16 });
	await waitFor(
		() => Math.abs(parseFloat(restoredRuler.style.getPropertyValue('--ruler-character-width')) - oldRulerWidth) < 0.1,
		'font size restoration updates ruler metrics without editing',
	);
	const gutterWidth = () => editorA.querySelector('.cm-gutters').getBoundingClientRect().width;
	const normalWidth = gutterWidth();
	const structureLayer = getComputedStyle(editorA.querySelector('.cm-structure-overlay'));
	const textLayer = getComputedStyle(editorA.querySelector('.cm-content'));
	assert(getComputedStyle(editorA.querySelector('.cm-scroller')).zIndex === 'auto' &&
		Number(textLayer.zIndex) > Number(structureLayer.zIndex), 'source text is painted above the structure canvas');
	themeRoot.style.setProperty('--opticm-function-number-color', '#123456');
	themeRoot.style.setProperty('--opticm-function-lint-gutter-width', '30px');
	assert(
		getComputedStyle(editorA.querySelector('.cm-gutter-lint')).width === '30px',
		'function lint gutter width is customizable from the component container',
	);
	themeRoot.style.removeProperty('--opticm-function-lint-gutter-width');
	const gutterEdgeIsHalfCharacter = () => {
		const strip = getComputedStyle(editorA.querySelector('.cm-gutters'), '::after');
		const context = document.createElement('canvas').getContext('2d');
		context.font = `${strip.fontStyle} ${strip.fontWeight} ${strip.fontSize} ${strip.fontFamily}`;
		return Math.abs(parseFloat(strip.width) - context.measureText('0').width / 2) < 0.1;
	};
	const linePaddingMatchesGutterEdge = () =>
		Math.abs(parseFloat(getComputedStyle(editorA.querySelector('.cm-line')).paddingLeft) -
			parseFloat(getComputedStyle(editorA.querySelector('.cm-gutters'), '::after').width)) < 0.1;
	for (const functionLineNumbers of [true, false]) {
		a.setSettings({ functionLineNumbers });
		assert(gutterWidth() === normalWidth, 'gutter width is stable when switching line-number modes: ' + functionLineNumbers);
		assert(gutterEdgeIsHalfCharacter(), 'gutter edge is half a character wide: ' + functionLineNumbers);
		assert(linePaddingMatchesGutterEdge(), 'line padding matches gutter edge: ' + functionLineNumbers);
		const strip = getComputedStyle(editorA.querySelector('.cm-gutters'), '::after');
		assert(
			strip.backgroundImage.includes('repeating-linear-gradient') === functionLineNumbers,
			'only per-function mode displays the striped gutter edge: ' + functionLineNumbers,
		);
		if (functionLineNumbers) {
			assert(
				getComputedStyle(editorA.querySelectorAll('.cm-function-number')[1]).color === 'rgb(18, 52, 86)',
				'function number color is customizable in the component',
			);
		}
		await waitFor(() => editorA.querySelectorAll('.cm-lint-marker-warning').length === 2, 'function diagnostics did not render');
		for (const [index, marker] of [...editorA.querySelectorAll('.cm-lint-marker-warning')].entries()) {
			const line = [1, 4][index];
			const box = marker.getBoundingClientRect();
			assert(marker.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)), 'lint marker receives pointer over function region: ' + functionLineNumbers + ', line ' + line);
		}
		const originalFontSize = a.getSettings().fontSize;
		a.setSettings({ fontSize: 48 });
		assert(gutterEdgeIsHalfCharacter(), 'gutter edge follows the enlarged character width: ' + functionLineNumbers);
		assert(linePaddingMatchesGutterEdge(), 'line padding follows enlarged gutter edge: ' + functionLineNumbers);
		const lintGutter = editorA.querySelector('.cm-gutter-lint');
		const marker = lintGutter.querySelector('.cm-lint-marker-warning');
		const gutterBox = lintGutter.getBoundingClientRect();
		const markerBox = marker.getBoundingClientRect();
		assert(
			markerBox.width >= 48 && markerBox.left >= gutterBox.left && markerBox.right <= gutterBox.right,
			'zoomed lint marker fits inside its gutter: ' + functionLineNumbers,
		);
		a.setSettings({ fontSize: originalFontSize });
		themeRoot.style.setProperty('--opticm-function-gutter-edge-width', '21px');
		assert(parseFloat(getComputedStyle(editorA.querySelector('.cm-line')).paddingLeft) === 21 &&
			linePaddingMatchesGutterEdge(), 'line padding follows customized gutter edge: ' + functionLineNumbers);
		themeRoot.style.removeProperty('--opticm-function-gutter-edge-width');
		themeRoot.style.removeProperty('--opticm-function-number-color');
	}
	a.loadDocument('function longFunction() {\n' + '\n'.repeat(999) + '}');
	await a.analyzeNow();
	a.setSettings({ functionLineNumbers: true, functionScrollMarkers: false });
	const longWidth = gutterWidth();
	const scrollbarStyle = document.createElement('style');
	scrollbarStyle.textContent = '.cm-scroller::-webkit-scrollbar { width: 24px; }';
	document.head.append(scrollbarStyle);
	a.setSettings({ functionLineNumbers: false, functionScrollMarkers: true });
	await waitFor(
		() => editorA.querySelectorAll('.cm-function-scroll-markers > span').length > 0,
		'function scroll markers did not render independently',
	);
	const scroller = editorA.querySelector('.cm-scroller');
	const markerBounds = editorA.querySelector('.cm-function-scroll-markers > span').getBoundingClientRect();
	const scrollerBounds = scroller.getBoundingClientRect();
	const borderRight = parseFloat(getComputedStyle(scroller).borderRightWidth);
	const scrollbarRight = scrollerBounds.right - borderRight;
	const scrollbarLeft = scrollerBounds.left + scroller.clientLeft + scroller.clientWidth;
	assert(scrollbarRight - scrollbarLeft >= 20, 'test scrollbar must be wider than the marker track');
	assert(
		Math.abs((markerBounds.left + markerBounds.right - scrollbarLeft - scrollbarRight) / 2) < 1,
		'function markers are horizontally centered in the scrollbar',
	);
	scrollbarStyle.remove();
	a.setSettings({ functionLineNumbers: true });
	assert(
		editorA.querySelectorAll('.cm-function-scroll-markers > span').length > 0,
		'enabling function line numbers does not control function scroll markers',
	);
	assert(longWidth > normalWidth && gutterWidth() === longWidth, 'both gutters reserve the same width for four-digit numbers');
	a.setSettings({ functionLineNumbers: false, functionScrollMarkers: false });
	assert(!editorA.querySelector('.cm-function-scroll-markers'), 'disabling function scroll markers removes their DOM');
	a.loadDocument('const broken = ;');
	await waitFor(() => editorA.querySelector('.cm-lint-marker-error'), 'syntax diagnostics did not render');
	const lintMarker = editorA.querySelector('.cm-lint-marker-error');
	lintMarker.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
	await waitFor(() => editorA.querySelector('.cm-tooltip-lint li'), 'gutter hover opens the diagnostic tooltip');
	const lintTooltip = editorA.querySelector('.cm-tooltip-lint');
	assert(lintTooltip.querySelectorAll('li').length > 1, 'tooltip includes every diagnostic on the line');
	window.dispatchEvent(new MouseEvent('mousemove', { clientX: 0, clientY: 0 }));
	await waitFor(() => !lintTooltip.isConnected, 'lint tooltip removed when pointer leaves');
	a.loadDocument('function one() { return 1; }');
	assert(searchLabel(a, editorA).includes('検索'), 'Japanese search uses language resources');
	assert(searchLabel(b, editorB).includes('Find'), 'English search uses language resources');
	a.setSettings({ language: 'en' });
	assert(searchLabel(a, editorA).includes('Find'), 'language resources switch at runtime');
	a.setSettings({ language: 'ja' });
	assert(searchLabel(a, editorA).includes('検索') && searchLabel(b, editorB).includes('Find'), 'language resources remain independent');
	a.setSettings({ lineWrapping: true, fontSize: 22 });
	assert(editorA.querySelector('.cm-lineWrapping'), 'wrapping applies to the configured editor');
	assert(!b.getSettings().lineWrapping && !editorB.querySelector('.cm-lineWrapping') && b.getSettings().fontSize === 16, 'settings isolated');
	a.loadDocument('apple apple');
	a.execute('replace');
	const searchPanel = editorA.querySelector('.cm-search');
	const searchInput = searchPanel.querySelector('input[name="search"]');
	const replacement = searchPanel.querySelector('input[name="replace"]');
	assert(document.activeElement === replacement, 'replace focuses the replacement field');
	searchInput.value = 'apple';
	replacement.value = 'pear';
	replacement.dispatchEvent(new Event('change', { bubbles: true }));
	searchPanel.querySelector('button[name="replaceAll"]').click();
	assert(a.getValue() === 'pear pear', 'search panel can replace all matches');
	searchPanel.querySelector('button[name="close"]').click();
	let origin;
	a.on('change', event => origin = event.origin);
	a.loadDocument('const old = 1;');
	assert(origin === 'load' && !a.getState().canUndo, 'load resets history and reports origin');
	a.replaceDocument('const next = 2;');
	assert(origin === 'edit' && a.getState().canUndo, 'API edit is undoable');
	a.execute('undo');
	assert(a.getValue() === 'const old = 1;', 'undo restores source');
	a.execute('redo');
	assert(a.getValue() === 'const next = 2;', 'redo restores edit');
	const pending = a.analyzeNow();
	a.replaceDocument('function newest() {}');
	const older = await pending;
	assert(older.text === 'const next = 2;', 'analysis snapshot keeps matching source');
	assert(a.getAnalysis() === null, 'stale analysis not published');
	let published;
	const unsubscribeAnalysis = a.on('analysis', snapshot => {
		published = structuredClone(snapshot);
		snapshot.structures.length = 0;
	});
	const latest = await a.analyzeNow();
	unsubscribeAnalysis();
	assert(JSON.stringify(published) === JSON.stringify(latest), 'analysis event publishes the shared snapshot');
	latest.structures.length = 0;
	assert(a.getAnalysis().structures.some(range => range.kind === 'function'), 'analysis result detached from internal state');
	a.setSettings({ analysis: false, functionLineNumbers: true });
	assert(a.getAnalysis() === null && editorA.querySelector('.cm-lineNumbers .cm-gutterElement:not([style*="visibility: hidden"])')?.textContent === '1', 'analysis disabled restores ordinary line numbers');
	const once = await a.analyzeNow();
	assert(
		once.text === 'function newest() {}' && once.structures.some(range => range.kind === 'function') && a.getAnalysis() === null,
		'explicit analysis works without enabling automatic display',
	);
	a.setSettings({ readOnly: true, disabled: true });
	a.setSettings({ disabled: false });
	assert(a.getState().readOnly && !a.getState().disabled, 'disabled restores read-only');
	a.execute('undo');
	assert(a.getValue() === 'function newest() {}', 'read-only blocks editing commands');
	a.setSettings({ readOnly: false, analysis: true });
	a.setDefinitions([{ '!name': 'custom', customFunction: { '!type': 'fn(value: string)' } }]);
	a.loadDocument('customF');
	a.moveTo({ line: 0, ch: 7 });
	a.execute('complete');
	await wait(200);
	assert(document.querySelector('#a .cm-tooltip-autocomplete')?.textContent.includes('customFunction'), 'Tern completion uses additional definitions');
	assert(!document.querySelector('#b .cm-tooltip-autocomplete'), 'completion popup belongs to its editor');
	escape(editorA);
	a.loadDocument('customFunction(');
	a.moveTo({ line: 0, ch: 15 });
	await wait(200);
	const argHint = document.querySelector('.cm-tern-arguments');
	assert(argHint?.textContent.includes('value:') && argHint.textContent.includes('string'), 'Tern argument hints retain parameter types');
	a.loadDocument('const sampleNumber = 42;\nsampleN');
	a.moveTo({ line: 1, ch: 7 });
	a.execute('complete');
	await wait(200);
	assert(document.querySelector('#a .cm-tooltip-autocomplete li:has(.cm-tern-number)')?.textContent.includes('sampleNumber'), 'Tern infers number type for completion');
	escape(editorA);
	const id = a.highlightLine(0);
	assert(editorA.querySelector('.error-line'), 'external line highlighting');
	a.clearHighlight(id);
	assert(!editorA.querySelector('.error-line'), 'highlight clears');
	let selection;
	const offSelection = a.on('selection', event => { selection = event.ranges; });
	a.moveTo({ line: 0, ch: 3 }, { focus: false });
	assert(selection?.[0].head.line === 0 && selection[0].head.ch === 3, 'position navigation');
	offSelection();
	a.setSettings({ autoFormat: false });
	a.loadDocument('const x=1;');
	a.execute('format');
	assert(a.getValue().includes('x = 1'), 'manual format works while automatic format disabled');
	a.setSettings({ formatting: false });
	a.loadDocument('const x=1;');
	a.execute('format');
	assert(a.getValue() === 'const x=1;', 'formatting feature switch');
	a.setSettings({ formatting: true, autoFormat: true });
	a.loadDocument('const x=1;\n');
	a.moveTo({ line: 0, ch: 10 });
	assert(document.execCommand('insertText', false, ' '), 'native text insertion accepted');
	await waitFor(() => a.getValue().includes('; '), 'native input did not update document');
	a.moveTo({ line: 1, ch: 0 });
	assert(a.getValue().includes('x = 1'), 'automatic formatting on leaving edited line');
	const content = editorA.querySelector('.cm-content');
	content.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
	assert(editorA.classList.contains('ime'), 'composition activates the IME state');
	content.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
	assert(!editorA.classList.contains('ime'), 'composition end clears the IME state');
	document.querySelector('#a').style.height = '420px';
	await wait(100);
	assert(editorA.getBoundingClientRect().height === 420, 'container resize');
	a.destroy();
	a.destroy();
	for (const method of ['focus', 'blur', 'hasFocus', 'getLineCount']) {
		let rejected = false;
		try {
			a[method]();
		} catch (error) {
			rejected = error.message === 'Editor destroyed';
		}
		assert(rejected, method + ' rejects after destroy');
	}
	assert(document.querySelector('#a').childNodes.length === 0, 'destroy is idempotent and empties container');
	a = await createEditor(document.querySelector('#a'), { value: 'const recreated = true;' });
	assert(a.getValue().includes('recreated') && b.getValue().includes('two'), 'recreate without affecting sibling');
	assert(a.getSettings().language === 'en' && searchLabel(a, document.querySelector('#a')).includes('Find'), 'omitted UI language defaults to English');
	assert(a.getSettings().codeLanguage === 'javascript' && a.getAnalysis().complete, 'omitted code language retains JavaScript analysis');
	b.destroy();
	a.destroy();
	const NativeWorker = window.Worker;
	window.Worker = class {
		constructor() {
			setTimeout(() => this.onerror({ message: 'test worker failure' }), 0);
		}
		terminate() {}
	};
	try {
		let rejected = false;
		try {
			await createEditor(document.querySelector('#a'));
		} catch {
			rejected = true;
		}
		assert(rejected && document.querySelector('#a').childNodes.length === 0, 'initialization failure cleans up container');
	} finally {
		window.Worker = NativeWorker;
	}
	window.Worker = class { constructor() { throw new Error('Plain text must not create a worker'); } };
	try {
		a = await createEditor(document.querySelector('#a'), { codeLanguage: null, value: 'const broken = ;\nordinary text', functionLineNumbers: true });
		const plain = document.querySelector('#a');
		assert(a.getSettings().codeLanguage === null, 'explicit null selects plain text without a worker');
		await wait(600);
		assert([...plain.querySelectorAll('.cm-lineNumbers .cm-gutterElement:not([style*="visibility: hidden"])')].map(node => node.textContent).join(',') === '1,2' && !plain.querySelector('.cm-lint-marker'), 'plain text uses ordinary numbers without diagnostics');
		assert(a.getAnalysis() === null && await a.analyzeNow() === null, 'plain text has no analysis snapshot');
		a.loadDocument('(text)');
		a.moveTo({ line: 0, ch: 0 });
		assert(!plain.querySelector('.cm-matchingBracket'), 'plain text does not enable bracket matching');
		a.loadDocument('const broken = ;\nordinary text');
		a.focus();
		press(plain, 'a', mod);
		assert(
			plain.querySelector('.cm-editor').classList.contains('cm-has-selection') &&
				plain.querySelector('.cm-activeLine') && plain.querySelector('.cm-activeLineGutter') &&
				getComputedStyle(plain.querySelector('.cm-activeLine')).boxShadow === 'none',
			'plain-text selection hides the active-line frame while retaining standard active-line classes',
		);
		a.moveTo({ line: 0, ch: 0 });
		const original = a.getValue();
		for (const command of ['format', 'complete', 'toggleComment']) {
			a.execute(command);
		}
		a.setDefinitions([{ '!name': 'unused' }]);
		assert(a.getValue() === original && !document.querySelector('#a .cm-tooltip-autocomplete'), 'language-specific commands leave plain text unchanged');
		a.replaceRange('!', { line: 1, ch: 13 });
		a.execute('undo');
		assert(a.getValue() === original, 'plain text retains editing and undo');
		a.setSettings({ language: 'ja', analysis: true, completion: true, diagnostics: true });
		await wait(600);
		assert(searchLabel(a, plain).includes('検索') && a.getSettings().codeLanguage === null && !document.querySelector('#a .cm-lint-marker'), 'plain text locale switches independently without producing diagnostics');
		a.execute('find');
		assert(document.querySelector('#a .cm-search input'), 'plain text search remains available');
		let rejected = false;
		try {
			a.setSettings({ codeLanguage: 'javascript' });
		} catch {
			rejected = true;
		}
		assert(rejected && a.getSettings().codeLanguage === null, 'code language is selected at creation');
		a.destroy();
		for (const codeLanguage of ['python', false, 42]) {
			let invalid = false;
			try {
				await createEditor(document.querySelector('#a'), { codeLanguage });
			} catch (error) {
				invalid = error instanceof TypeError;
			}
			assert(invalid && !document.querySelector('#a').childNodes.length, 'unsupported code language rejected before mounting: ' + codeLanguage);
		}
	} finally {
		a?.destroy();
		window.Worker = NativeWorker;
	}
	const { runLanguageContractTests } = await import('./language-contract.js');
	await runLanguageContractTests(assert);
	const javaSource = '// 日本語 😀\nvoid main() {\n\tString message = "Hello";\n\tint count = 10;\n\tif (count > 0) {\n\t\tIO.println(count);\n\t}\n}\nvoid helper() {\n\tIO.println("helper");\n}';
	let javaEditor;
	try {
		javaEditor = await createEditor(document.querySelector('#b'), {
			codeLanguage       : 'java',
			value              : javaSource,
			analysisDelay      : 0,
			functionLineNumbers: true,
		});
		const javaRoot = document.querySelector('#b');
		const javaAnalysis = javaEditor.getAnalysis();
		assert(Object.keys(javaAnalysis).sort().join(',') === analysisKeys, 'public Java analysis uses the shared format');
		javaEditor.focus();
		press(javaRoot, 'a', mod);
		const javaSelection = javaEditor.getSelection();
		javaEditor.execute('format');
		javaEditor.execute('complete');
		assert(javaSelection === javaSource && javaEditor.getSelection() === javaSelection &&
			javaEditor.getValue() === javaSource, 'unavailable Java commands preserve the document and selection');
		const highlighted = (kind, text) => [...javaRoot.querySelectorAll('.cm-syntax-' + kind)]
			.find(node => node.textContent === text);
		assert(
			javaEditor.getSettings().codeLanguage === 'java' && javaAnalysis?.complete,
			'Java Tree-sitter worker analyzes Java 25 simple source files',
		);
		javaEditor.focus();
		press(javaRoot, 'a', mod);
		assert(
			javaRoot.querySelector('.cm-editor').classList.contains('cm-has-selection') &&
				javaRoot.querySelector('.cm-activeLine') && javaRoot.querySelector('.cm-activeLineGutter') &&
				getComputedStyle(javaRoot.querySelector('.cm-activeLine')).boxShadow === 'none',
			'Java selection hides the active-line frame while retaining standard active-line classes',
		);
		javaEditor.moveTo({ line: 0, ch: 0 });
		assert(
			!javaRoot.querySelector('.cm-editor').classList.contains('cm-has-selection') &&
				javaRoot.querySelector('.cm-activeLine') && javaRoot.querySelector('.cm-activeLineGutter'),
			'Java collapsed selection restores active-line and gutter highlighting',
		);
		assert(
			highlighted('keyword', 'void') && highlighted('function', 'main') &&
				highlighted('type', 'String') && highlighted('literal', '"Hello"') &&
				highlighted('variable', 'count'),
			'Java analysis results are passed to the syntax-highlighting extension',
		);
		assert(
			[...javaRoot.querySelectorAll('.cm-syntax-local-reference')].some(node =>
				node.textContent === 'count' && getComputedStyle(node).color === localReferenceColor) &&
				javaRoot.querySelector('.cm-line:nth-child(4) .cm-syntax-definition')?.textContent === 'count',
			'Java variable declarations and local references use shared visual extensions',
		);
		const javaReference = () => [...javaRoot.querySelectorAll('.cm-syntax-variable-reference')]
			.find(node => node.textContent === 'count');
		const javaStyle = getComputedStyle(javaReference());
		assert(
			javaStyle.backgroundColor === jsReferenceAppearance.background &&
				javaStyle.boxShadow === jsReferenceAppearance.shadow &&
				javaStyle.borderRadius === jsReferenceAppearance.radius,
			'Java reference background, shadow and radius match JavaScript',
		);
		assert(
			!javaRoot.querySelector('.cm-line:nth-child(4) .cm-syntax-variable-reference'),
			'Java variable declarations are not decorated as references',
		);
		javaEditor.moveTo({ line: 4, ch: 0 }, { focus: false });
		assert(
			getComputedStyle(javaReference()).boxShadow === 'none' &&
				getComputedStyle(javaReference()).backgroundColor === 'rgba(0, 0, 0, 0)',
			'Java reference background and shadow are hidden on the active line',
		);
		const sectionMarkers = [...javaRoot.querySelectorAll('.cm-sectionNumbers .cm-function-number')]
			.map(element => element.textContent).join();
		const sectionOffsets = javaAnalysis.sections.map(section => section.from).join();
		assert(
			sectionOffsets === [javaSource.indexOf('void main'), javaSource.indexOf('void helper')].join() && sectionMarkers === '1,2',
			`Java methods drive per-function numbering: sections=${sectionOffsets}, markers=${sectionMarkers}`,
		);
		const countOffset = javaSource.indexOf('count');
		assert(
			countOffset >= 0 && javaAnalysis.syntax.some(token =>
				token.from === countOffset && token.to === countOffset + 'count'.length && token.kind === 'variable'),
			'Java syntax ranges map UTF-8 parser positions to UTF-16 editor offsets',
		);
		assert(
			!javaRoot.querySelector('.cm-lint-marker') && !javaRoot.querySelector('.cm-tooltip-autocomplete'),
			'Valid Java code has no diagnostics and Java does not open completion',
		);
		javaEditor.setSettings({ analysis: false });
		javaEditor.loadDocument('void main() {\n if (true) IO.println(1);\n int n = 1\n}');
		await waitFor(() => javaRoot.querySelector('.cm-lint-marker-error') &&
			javaRoot.querySelector('.cm-lint-marker-warning'), 'Java diagnostics render independently of structure analysis');
		assert(javaRoot.querySelector('.cm-lintRange-warning'), 'Java diagnostic underlines use the shared lint extension');
		javaRoot.querySelector('.cm-lint-marker-error').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		await waitFor(() => javaRoot.querySelector('.cm-tooltip-lint li'), 'Java gutter hover opens the diagnostic tooltip');
		javaEditor.setSettings({ diagnostics: false });
		assert(!javaRoot.querySelector('.cm-lint-marker'), 'Disabling diagnostics clears Java gutter markers');
		javaEditor.setSettings({ analysis: true, diagnostics: true });
		const jsStyleSource = '//note\nfunction work(arg) {\n let item = 10;\n let flag = true; let notFlag = false;\n let empty = null;\n if (item > 0) { log(arg); }\n let str = "sample";\n}';
		const javaStyleSource = '//note\nvoid work(int arg) {\n int item = 10;\n boolean flag = true; boolean notFlag = false;\n Object empty = null;\n if (item > 0) { log(arg); }\n String str = "sample";\n}';
		a = await createEditor(document.querySelector('#a'), { value: jsStyleSource });
		javaEditor.loadDocument(javaStyleSource);
		await javaEditor.analyzeNow();
		const jsRoot = document.querySelector('#a');
		const syntaxToken = (root, kind, text) => [...root.querySelectorAll('.cm-syntax-' + kind)]
			.find(node => node.textContent === text);
		for (const operator of ['=', '>']) {
			const keywordStyle = getComputedStyle(syntaxToken(javaRoot, 'keyword', 'if'));
			const operatorStyle = getComputedStyle(syntaxToken(javaRoot, 'operator', operator));
			assert(
				operatorStyle.color === keywordStyle.color && operatorStyle.fontWeight === keywordStyle.fontWeight,
				`Java operator ${operator} matches keyword style`,
			);
		}
		for (const root of [jsRoot, javaRoot]) {
			const token = syntaxToken(root, 'function-definition', 'work');
			assert(token && getComputedStyle(token).color === definitionColor &&
				getComputedStyle(token).fontWeight === '700', 'function declaration uses bold definition color');
			assert(!syntaxToken(root, 'function-definition', 'log'), 'function call is not styled as a declaration');
			const cmEditor = root.querySelector('.cm-editor');
			cmEditor.style.setProperty('--opticm-default-syntax-function-definition-weight', '400');
			assert(getComputedStyle(token).fontWeight === '400', 'function declarations use the configurable default weight');
			root.style.setProperty('--opticm-syntax-function-definition-weight', '600');
			assert(getComputedStyle(token).fontWeight === '600', 'function declaration weight overrides its default');
			root.style.removeProperty('--opticm-syntax-function-definition-weight');
			cmEditor.style.removeProperty('--opticm-default-syntax-function-definition-weight');
			const definition = syntaxToken(root, 'definition', 'arg');
			cmEditor.style.setProperty('--opticm-default-syntax-definition-weight', '400');
			assert(definition && getComputedStyle(definition).fontWeight === '400', 'definitions use the configurable default weight');
			root.style.setProperty('--opticm-syntax-definition-weight', '600');
			assert(getComputedStyle(definition).fontWeight === '600', 'definition weight overrides its default');
			root.style.removeProperty('--opticm-syntax-definition-weight');
			cmEditor.style.removeProperty('--opticm-default-syntax-definition-weight');
		}
		const javaCall = syntaxToken(javaRoot, 'function', 'log');
		assert(javaCall && getComputedStyle(javaCall).color === getComputedStyle(javaRoot.querySelector('.cm-editor')).color &&
			getComputedStyle(javaCall).fontWeight === '400', 'Java method calls use the editor text color and normal weight');
		for (const [jsKind, javaKind, text] of [
			['comment', 'comment', '//note'],
			['keyword', 'keyword', 'if'],
			['keyword', 'operator', '='],
			['keyword', 'operator', '>'],
			['definition', 'definition', 'work'],
			['definition', 'definition', 'arg'],
			['definition', 'definition', 'item'],
			['literal', 'literal', '10'],
			['literal', 'literal', 'true'],
			['literal', 'literal', 'false'],
			['literal', 'literal', 'null'],
			['literal', 'literal', '"sample"'],
			['variable-reference', 'variable-reference', 'item'],
		]) {
			const jsToken = syntaxToken(jsRoot, jsKind, text);
			const javaToken = syntaxToken(javaRoot, javaKind, text);
			assert(jsToken && javaToken, `JavaScript and Java syntax tokens are present: ${text}`);
			const jsStyle = getComputedStyle(jsToken), style = getComputedStyle(javaToken);
			assert(
				jsStyle.fontWeight === (jsKind === 'variable-reference' ? '400' : '700') &&
					jsStyle.textShadow === 'none' &&
					jsStyle.boxShadow === 'none',
				`JavaScript retains expected syntax weight and shadows: ${text}`,
			);
			assert(
				style.fontWeight === jsStyle.fontWeight && style.textShadow === jsStyle.textShadow &&
					style.boxShadow === jsStyle.boxShadow,
				`Java syntax weight and shadows match JavaScript: ${text}`,
			);
		}
		for (const root of [jsRoot, javaRoot]) {
			root.style.setProperty('--opticm-syntax-literal-weight', '400');
			const style = getComputedStyle(syntaxToken(root, 'literal', '10'));
			assert(
				style.fontWeight === '400' && style.textShadow === 'none',
				'Literal weight accepts a CSS custom property',
			);
			root.style.removeProperty('--opticm-syntax-literal-weight');
		}
		a.moveTo({ line: 2, ch: 0 }, { focus: false });
		javaEditor.moveTo({ line: 2, ch: 0 }, { focus: false });
		assert(
			getComputedStyle(syntaxToken(jsRoot, 'literal', '10')).textShadow === 'none' &&
				getComputedStyle(syntaxToken(javaRoot, 'literal', '10')).textShadow === 'none',
			'Both languages hide literal text shadow on the active line',
		);
		a.setSettings({ analysis: false });
		a.loadDocument('const options = { enabled: true, name: 1 };\nconst { enabled, name } = options;');
		const shorthandLine = () => jsRoot.querySelectorAll('.cm-content .cm-line')[1];
		const shorthandStyle = name => {
			const token = [...shorthandLine().querySelectorAll('.cm-syntax-property')].find(node => node.textContent === name);
			if (!token) return null;
			const style = getComputedStyle(token);
			return { color: style.color, fontWeight: style.fontWeight };
		};
		const beforeShorthand = ['enabled', 'name'].map(shorthandStyle);
		assert(
			beforeShorthand.every(style => style && style.fontWeight === '400'),
			'destructuring shorthand uses ordinary property styling before analysis',
		);
		a.setSettings({ analysis: true });
		await a.analyzeNow();
		assert(
			JSON.stringify(['enabled', 'name'].map(shorthandStyle)) === JSON.stringify(beforeShorthand) &&
				!shorthandLine().querySelector('.cm-syntax-definition'),
			'destructuring shorthand retains its property styling after analysis',
		);
		a.setSettings({ analysis: false });
		a.loadDocument('function run() {\n let local = 1;\n const object = { key: local, local };\n}');
		const objectLine = () => jsRoot.querySelectorAll('.cm-content .cm-line')[2];
		const objectToken = name => [...objectLine().querySelectorAll('span')]
			.filter(node => node.textContent === name && !node.children.length).at(-1);
		const isBoldDefinition = node => node && getComputedStyle(node).fontWeight === '700' &&
			getComputedStyle(node).color === definitionColor;
		assert(
			isBoldDefinition(objectToken('key')) && isBoldDefinition(objectToken('local')),
			'object property keys are bold in the definition color before worker analysis',
		);
		a.setSettings({ analysis: true });
		await a.analyzeNow();
		assert(
			isBoldDefinition(objectToken('key')) && isBoldDefinition(objectToken('local')),
			'object property keys remain bold in the definition color after worker analysis',
		);
		const jsEditorElement = jsRoot.querySelector('.cm-editor');
		jsEditorElement.style.setProperty('--opticm-default-syntax-field-definition-weight', '400');
		assert(['key', 'local'].every(name => getComputedStyle(objectToken(name)).fontWeight === '400'),
			'JavaScript property definitions use the configurable default weight');
		jsRoot.style.setProperty('--opticm-syntax-field-definition-weight', '600');
		assert(['key', 'local'].every(name => getComputedStyle(objectToken(name)).fontWeight === '600'),
			'JavaScript property definition weight overrides its default');
		jsRoot.style.removeProperty('--opticm-syntax-field-definition-weight');
		jsEditorElement.style.removeProperty('--opticm-default-syntax-field-definition-weight');
		a.setSettings({ analysis: false });
		a.loadDocument('class Example { field = 1; }');
		const field = syntaxToken(jsRoot, 'field-definition', 'field');
		jsEditorElement.style.setProperty('--opticm-default-syntax-field-definition-weight', '400');
		assert(field && getComputedStyle(field).fontWeight === '400', 'JavaScript field definitions use the configurable default weight');
		jsRoot.style.setProperty('--opticm-syntax-field-definition-weight', '600');
		assert(getComputedStyle(field).fontWeight === '600', 'JavaScript field definition weight overrides its default');
		jsRoot.style.removeProperty('--opticm-syntax-field-definition-weight');
		jsEditorElement.style.removeProperty('--opticm-default-syntax-field-definition-weight');
		javaEditor.setSettings({ analysis: false });
		javaEditor.loadDocument('enum Kind { ONE, TWO }');
		const enumToken = () => [...javaRoot.querySelectorAll('.cm-content span')]
			.find(node => node.textContent === 'ONE' && !node.children.length);
		assert(isBoldDefinition(enumToken()), 'enum constant is bold in the definition color before worker analysis');
		javaEditor.setSettings({ analysis: true });
		await javaEditor.analyzeNow();
		assert(isBoldDefinition(enumToken()), 'enum constant remains bold in the definition color after worker analysis');
		javaEditor.setSettings({ analysis: false });
		javaEditor.loadDocument('class Example { void run(Object value) { if (value instanceof String text) use(text); } }');
		const patternDefinition = () => syntaxToken(javaRoot, 'definition', 'text');
		assert(isBoldDefinition(patternDefinition()), 'instanceof pattern name is bold in the definition color before worker analysis');
		javaEditor.setSettings({ analysis: true });
		await javaEditor.analyzeNow();
		assert(isBoldDefinition(patternDefinition()), 'instanceof pattern name remains bold in the definition color after worker analysis');
		for (const [editor, root, source] of [
			[a, jsRoot, 'function run() { let local = 1; return external + local; }'],
			[javaEditor, javaRoot, 'class Example { void run() { int local = 1; use(external, local); } }'],
		]) {
			editor.setSettings({ analysis: false });
			editor.loadDocument(source);
			const stylesMatch = () => {
				const external = syntaxToken(root, 'variable', 'external');
				const localDefinition = syntaxToken(root, 'definition', 'local');
				const textColor = getComputedStyle(root.querySelector('.cm-editor')).color;
				return external && getComputedStyle(external).color === textColor &&
					localDefinition && getComputedStyle(localDefinition).color === definitionColor;
			};
			assert(stylesMatch(), 'ordinary variables use the editor text color before worker analysis');
			editor.setSettings({ analysis: true });
			await editor.analyzeNow();
			assert(stylesMatch(), 'worker analysis preserves ordinary variable and declaration colors');
		}
		for (const [editor, root, source] of [
			[a, jsRoot, 'function test() {\n const text = "}";\n // }\n if (true) {\n  const values = [text];\n  return text;\n }\n}'],
			[javaEditor, javaRoot, 'class Test {\n String text = "}";\n // }\n void run() {\n  String[] values;\n  use(text);\n }\n}'],
		]) {
			root.scrollIntoView({ block: 'center' });
			editor.setSettings({ analysis: false });
			const codeLanguage = editor.getSettings().codeLanguage;
			const checkDelimiter = async (input, expected, message) => {
				editor.loadDocument('');
				editor.focus();
				assert(document.execCommand('insertText', false, input), 'editor accepts delimiter input');
				await waitFor(() => editor.getValue() !== '', `${codeLanguage}: delimiter ${JSON.stringify(input)} did not reach editor state`);
				const actual = editor.getValue();
				assert(
					actual === expected,
					`${message}: ${codeLanguage} ${input}`,
					`. Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
				);
			};
			for (const [input, expected] of [['(', '()'], ['[', '[]'], ["'", "''"], ['"', '""'], ['{', '{']]) {
				await checkDelimiter(input, expected, 'automatic delimiter insertion');
			}
			for (const [closeBrackets, closeBraces, input, expected] of [
				[true, true, '{', '{}'],
				[false, true, '{', '{'],
				[false, true, '(', '('],
				[false, false, '"', '"'],
				[true, false, '(', '()'],
			]) {
				editor.setSettings({ closeBrackets, closeBraces });
				await checkDelimiter(input, expected, `automatic closing with closeBrackets=${closeBrackets}, closeBraces=${closeBraces}`);
			}
			editor.loadDocument(source);
			editor.moveTo({ line: 0, ch: source.indexOf('{') });
			const lines = [...root.querySelectorAll('.cm-content .cm-line')];
			const matches = [...root.querySelectorAll('.cm-content .cm-matchingBracket')];
			assert(
				matches.length === 2 && matches[0].textContent === '{' && matches[1].textContent === '}' &&
					matches[0].closest('.cm-line') === lines[0] && matches[1].closest('.cm-line') === lines.at(-1),
				'bracket matching ignores braces in strings and comments even when analysis is disabled',
			);
			const overlay = root.querySelector('.cm-bracket-gutter-overlay');
			await waitFor(() => overlay.children.length === 1, 'bracket gutter overlay was not painted');
			const gutter = root.querySelector('.cm-gutters');
			const gutterBox = gutter.getBoundingClientRect();
			const overlayBox = overlay.getBoundingClientRect();
			const bracketBox = matches[1].getBoundingClientRect();
			const overlayMarkBox = overlay.firstElementChild.getBoundingClientRect();
			const ringLeft = overlayMarkBox.left + parseFloat(getComputedStyle(overlay.firstElementChild, '::before').left);
			const gutterEdgeLeft = gutterBox.right - parseFloat(getComputedStyle(gutter, '::after').width);
			const hit = document.elementFromPoint(gutterBox.right - 2, bracketBox.top + bracketBox.height / 2);
			const hitTestable = bracketBox.top >= 0 && bracketBox.bottom <= innerHeight;
			assert(
				Math.abs(overlayBox.right - gutterBox.right) < 1 &&
					Math.abs(overlayBox.left - gutterBox.left) < 1 &&
					ringLeft < gutterEdgeLeft && overlayBox.left <= ringLeft &&
					Math.abs(overlayMarkBox.left - bracketBox.left) < 1 &&
					Math.abs(overlayMarkBox.top - bracketBox.top) < 1 &&
					Number.parseInt(getComputedStyle(overlay).zIndex, 10) > Number.parseInt(getComputedStyle(gutter).zIndex, 10) &&
					getComputedStyle(overlay).pointerEvents === 'none' &&
					getComputedStyle(overlay.firstElementChild, '::before').borderRadius === '50%' &&
					(!hitTestable || hit?.closest('.cm-gutters') === gutter),
				'bracket circle overlaps the line-number gutter without intercepting gutter input',
			);
			const currentMark = getComputedStyle(matches[0], '::before');
			const otherMark = getComputedStyle(matches[1], '::before');
			assert(
				getComputedStyle(matches[0]).fontWeight === '700' &&
					getComputedStyle(matches[0]).backgroundColor === 'rgba(0, 0, 0, 0)' &&
					getComputedStyle(matches[1]).backgroundColor === 'rgba(0, 0, 0, 0)' &&
					currentMark.borderTopWidth === '0px' && currentMark.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
					otherMark.content !== 'none' && otherMark.borderTopWidth === '8px' && otherMark.borderRadius === '50%',
				'bracket matches use the CM5 active-line background and bold yellow circle',
			);
			const theme = root.querySelector('.opticm');
			const originalBorderColor = otherMark.borderTopColor;
			assert(
				getComputedStyle(overlay.firstElementChild, '::before').borderTopColor === originalBorderColor,
				'gutter overlay uses the same circle color',
			);
			theme.style.setProperty('--opticm-l-yellow', '#00ff00');
			assert(
				getComputedStyle(matches[1], '::before').borderTopColor !== originalBorderColor &&
					getComputedStyle(overlay.firstElementChild, '::before').borderTopColor ===
						getComputedStyle(matches[1], '::before').borderTopColor,
				'bracket circle uses the theme yellow color',
			);
			theme.style.removeProperty('--opticm-l-yellow');
			editor.loadDocument(source + '\n//' + 'x'.repeat(200));
			editor.moveTo({ line: 0, ch: source.indexOf('{') });
			await waitFor(() => overlay.children.length === 1, 'bracket gutter overlay did not update after editing');
			const scroller = root.querySelector('.cm-scroller');
			scroller.scrollLeft = 40;
			await waitFor(
				() => scroller.scrollLeft >= 40 && !overlay.children.length,
				'horizontally hidden bracket must not overlap the gutter',
			);
			editor.loadDocument(source);
			editor.moveTo({ line: 3, ch: source.split('\n')[3].indexOf('(') + 1 });
			assert(
				root.querySelectorAll('.cm-matchingBracket').length === 2,
				'parentheses also match while automatic analysis is disabled',
			);
			editor.moveTo({ line: 4, ch: source.split('\n')[4].indexOf('[') });
			assert(
				[...root.querySelectorAll('.cm-matchingBracket')].map(node => node.textContent).join('') === '[]',
				'square brackets match while automatic analysis is disabled',
			);
			editor.loadDocument('class Broken {');
			editor.focus();
			editor.moveTo({ line: 0, ch: 13 });
			const unmatched = root.querySelector('.cm-nonmatchingBracket');
			assert(
				unmatched && !root.querySelector('.cm-matchingBracket') &&
					getComputedStyle(unmatched).backgroundColor !== 'rgba(0, 0, 0, 0)',
				'unmatched brackets use the standard visible nonmatching style, not matching circles',
			);
			editor.loadDocument('[)');
			editor.moveTo({ line: 0, ch: 0 });
			assert(
				root.querySelector('.cm-nonmatchingBracket'),
				'mismatched bracket pairs are marked as nonmatching',
			);
			editor.setSettings({ analysis: true });
			editor.loadDocument(source.replace('// }', '// { }'));
			await editor.analyzeNow();
			editor.setSettings({ functionLineNumbers: true });
			editor.moveTo({ line: 0, ch: source.indexOf('{') });
			await waitFor(
				() => root.querySelector('.cm-sectionNumbers') && overlay.children.length === 1,
				'bracket gutter overlay must also work with per-function line numbers',
			);
			editor.moveTo({ line: 2, ch: 4 });
			assert(
				[...root.querySelectorAll('.cm-matchingBracket')].every(node =>
					getComputedStyle(node, '::before').content === 'none'),
				'brackets in comments do not receive yellow circles',
			);
			await waitFor(() => !overlay.children.length, 'comment brackets must not leave a gutter circle');
		}
		for (const [editor, root, source, editLine, retainedLine] of [
			[a, jsRoot, 'function one() {\n let a = 1;\n}\nfunction two() {\n let b = 2;\n}', 1, 3],
			[javaEditor, javaRoot, 'class Test {\n void one() {\n  int a = 1;\n }\n void two() {\n  int b = 2;\n }\n}', 2, 4],
		]) {
			editor.setSettings({ analysis: true, analysisDelay: 10000 });
			editor.loadDocument(source);
			await editor.analyzeNow();
			root.querySelector('.cm-scroller').scrollTop = 0;
			await wait(150);
			const alphaOnLine = lineNumber => {
				const canvas = root.querySelector('.code-structure-view');
				const line = root.querySelectorAll('.cm-content .cm-line')[lineNumber];
				if (!canvas?.width || !line) return 0;
				const scale = devicePixelRatio;
				const y = Math.max(0, Math.floor((line.getBoundingClientRect().top - canvas.getBoundingClientRect().top) * scale));
				const height = Math.min(canvas.height - y, Math.ceil(line.getBoundingClientRect().height * scale));
				if (height <= 0) return 0;
				const data = canvas.getContext('2d').getImageData(0, y, canvas.width, height).data;
				return data.reduce((sum, value, index) => sum + (index % 4 === 3 ? value : 0), 0);
			};
			await waitFor(() => alphaOnLine(retainedLine) > 0, 'unrelated structure was not initially painted');
			editor.replaceRange('0', { line: editLine, ch: source.split('\n')[editLine].indexOf('1') });
			await wait(150);
			assert(
				editor.getAnalysis() === null && alphaOnLine(retainedLine) > 0,
				'editing preserves unaffected structure until fresh analysis: ' + editor.getSettings().codeLanguage,
			);
			editor.loadDocument(source);
			await editor.analyzeNow();
			await wait(150);
			const headerLine = editor.getSettings().codeLanguage === 'java' ? 1 : 0;
			const beforeHeader = alphaOnLine(headerLine);
			const beforeFollowing = alphaOnLine(retainedLine);
			assert(beforeHeader > 0 && beforeFollowing > 0, 'structure is painted before entering a newline');
			editor.moveTo({ line: editLine, ch: source.split('\n')[editLine].length });
			press(root, 'Enter');
			await waitFor(
				() => editor.getValue().split('\n').length === source.split('\n').length + 1,
				'editor did not process newline input',
			);
			const headerFrames = [];
			for (let i = 0; i < 10; i++) {
				await new Promise(resolve => requestAnimationFrame(resolve));
				headerFrames.push(alphaOnLine(headerLine));
			}
			assert(
				editor.getAnalysis() === null && headerFrames.every(alpha => alpha >= beforeHeader * 0.9) &&
					alphaOnLine(retainedLine + 1) >= beforeFollowing * 0.9,
				'newline preserves enclosing and following structures: ' + editor.getSettings().codeLanguage,
			);
		}
		a.destroy();
		javaEditor.setSettings({ analysis: true, analysisDelay: 10000 });
		const javaEditingSource = 'class Example {\n void run(int arg) {\n  int count = 10;\n  if (count > 0) { use(arg, count); }\n  use(count);\n }\n}';
		javaEditor.loadDocument(javaEditingSource);
		await javaEditor.analyzeNow();
		const javaToken = (kind, text) => [...javaRoot.querySelectorAll('.cm-syntax-' + kind)]
			.find(node => node.textContent === text);
		const referenceColor = getComputedStyle(javaToken('local-reference', 'count')).color;
		javaEditor.moveTo({ line: 2, ch: '  int count = 10'.length });
		assert(document.execCommand('insertText', false, ' + 2'), 'Java accepts native text input');
		await waitFor(
			() => javaEditor.getValue().includes('10 + 2') && javaEditor.getAnalysis() === null,
			'Java did not process native text input',
		);
		assert(
			javaEditor.getAnalysis() === null && javaToken('keyword', 'class') &&
				javaToken('keyword', 'int') && javaToken('function', 'run') &&
				javaToken('local-reference', 'count') && javaToken('variable-reference', 'count') &&
				getComputedStyle(javaToken('local-reference', 'count')).color === referenceColor &&
				javaToken('operator', '+') && javaToken('literal', '2'),
			'Java retains existing syntax and local-reference colors and highlights typed tokens before analysis',
		);
		javaEditor.replaceRange('\n  boolean active = true;', { line: 2, ch: javaEditor.getValue().split('\n')[2].length });
		assert(
			javaToken('keyword', 'boolean') && javaToken('definition', 'active') &&
				javaToken('literal', 'true') && javaToken('local-reference', 'count'),
			'Java highlights newly inserted declarations while preserving shifted reference colors',
		);
		javaEditor.moveTo({ line: 4, ch: 2 });
		assert(
			document.execCommand('insertText', false, '/') && document.execCommand('insertText', false, '/'),
			'Java accepts line-comment input',
		);
		await waitFor(
			() => javaEditor.getValue().split('\n')[4].startsWith('  //if'),
			'Java did not process line-comment input',
		);
		const commentLine = javaRoot.querySelectorAll('.cm-content .cm-line')[4];
		assert(
			[...commentLine.querySelectorAll('.cm-syntax-comment')].map(node => node.textContent).join('') ===
				'//if (count > 0) { use(arg, count); }' &&
				!commentLine.querySelector('.cm-syntax-keyword, .cm-syntax-local-reference, .cm-syntax-variable-reference, .cm-syntax-literal') &&
				javaToken('keyword', 'boolean') &&
				javaRoot.querySelectorAll('.cm-content .cm-line')[5].querySelector('.cm-syntax-local-reference')?.textContent === 'count',
			'Java immediately recolors the whole new line comment without waiting for analysis',
		);
		javaEditor.replaceRange('', { line: 4, ch: 2 }, { line: 4, ch: 3 });
		assert(
			!commentLine.querySelector('.cm-syntax-comment') && javaToken('keyword', 'if') &&
				commentLine.querySelector('.cm-syntax-local-reference')?.textContent === 'count',
			'removing Java comment delimiters immediately restores code highlighting',
		);
		javaEditor.replaceRange('', { line: 4, ch: 2 }, { line: 4, ch: 3 });
		const edited = await javaEditor.analyzeNow();
		assert(
			edited.complete && javaToken('keyword', 'boolean') && javaToken('literal', 'true') &&
				javaToken('local-reference', 'count') &&
				getComputedStyle(javaToken('local-reference', 'count')).color === referenceColor,
			'fresh Java analysis replaces interim highlighting without changing established colors',
		);
		javaEditor.loadDocument('class Existing {\n void run() {\n  //if (true) { use(1); }\n }\n}');
		await javaEditor.analyzeNow();
		javaEditor.replaceRange('', { line: 2, ch: 2 }, { line: 2, ch: 4 });
		assert(
			!javaRoot.querySelector('.cm-syntax-comment') && javaToken('keyword', 'if') &&
				javaToken('literal', 'true') && javaToken('literal', '1'),
			'removing an analyzed Java comment immediately restores syntax coloring',
		);
		javaEditor.setSettings({ analysis: false });
		javaEditor.loadDocument('class Plain {\n int number = 42;\n boolean flag = false;\n Object value = null;\n}');
		assert(
			javaEditor.getAnalysis() === null && javaToken('keyword', 'class') &&
				javaToken('keyword', 'int') && javaToken('literal', '42') &&
				javaToken('literal', 'false') && javaToken('literal', 'null'),
			'Java syntax coloring remains available when automatic analysis is disabled',
		);
		javaEditor.setSettings({ analysis: true });
		javaEditor.loadDocument('class Broken {\n  int value = ;\n}');
		const broken = await javaEditor.analyzeNow();
		assert(
			broken && !broken.complete && !javaRoot.querySelector('.cm-syntax-invalid') &&
				!javaRoot.querySelector('.cm-function-number'),
			'Java analysis clears stale method structure without marking parser errors in the DOM',
		);
		await waitFor(() => javaRoot.querySelector('.cm-lintRange-error') &&
			javaRoot.querySelector('.cm-lint-marker-error'), 'Java syntax errors use the diagnostic underline and gutter');
		javaEditor.setSettings({ diagnostics: false });
		assert(!javaRoot.querySelector('.cm-syntax-invalid, .cm-lintRange-error, .cm-lint-marker-error'),
			'Java shows no error marks when diagnostics are disabled');

		const placeholderSource = `class Person {
	┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
	┃ ここにインスタンス変数 x4 を宣言
	┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

	// コンストラクタ
	Person(String name, double height, double weight, int age) {
		┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
		┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
	}

	┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
	┃ ここにインスタンスメソッド x4 を宣言
	┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
}`;
		javaRoot.style.setProperty('--opticm-structure-class-fill', 'transparent');
		javaRoot.style.setProperty('--opticm-structure-function-fill', 'rgb(255, 0, 255)');
		try {
			javaEditor.setSettings({
				diagnostics: true, structureHighlight: true, declarationHighlight: false,
				referenceHighlight: false, functionLineNumbers: true,
			});
			javaEditor.loadDocument(placeholderSource);
			const placeholder = await javaEditor.analyzeNow();
			const start = placeholderSource.indexOf('Person(String');
			const end = placeholderSource.indexOf('\n\t}', start) + '\n\t}'.length;
			const functions = placeholder.structures.filter(item => item.kind === 'function');
			assert(!placeholder.complete && functions.length === 1 && functions[0].from === start &&
				functions[0].to === end && placeholder.sections.length === 1 &&
				placeholder.sections[0].from === start - 1 && javaEditor.getValue() === placeholderSource,
			'Java recovers the constructor structure without modifying invalid source');

			const colorOnLine = lineNumber => {
				const canvas = javaRoot.querySelector('.code-structure-view');
				const line = javaRoot.querySelectorAll('.cm-content .cm-line')[lineNumber];
				if (!canvas?.width || !line) return false;
				const canvasRect = canvas.getBoundingClientRect();
				const lineRect = line.getBoundingClientRect();
				const top = Math.max(0, Math.floor((lineRect.top - canvasRect.top) * devicePixelRatio));
				const bottom = Math.min(canvas.height, Math.ceil((lineRect.bottom - canvasRect.top) * devicePixelRatio));
				if (top >= bottom) return false;
				const pixels = canvas.getContext('2d').getImageData(0, top, canvas.width, bottom - top).data;
				for (let i = 0; i < pixels.length; i += 4) {
					if (pixels[i] > 200 && pixels[i + 1] < 50 && pixels[i + 2] > 200 && pixels[i + 3] > 0) return true;
				}
				return false;
			};
			javaEditor.refresh();
			await waitFor(() => colorOnLine(6) && colorOnLine(9), 'recovered Java constructor was not painted');
			assert(!colorOnLine(2), 'Java constructor is not painted over the invalid placeholder');
			const functionNumber = javaRoot.querySelector('.cm-function-number');
			const constructorLine = javaRoot.querySelectorAll('.cm-content .cm-line')[6];
			assert(functionNumber && Math.abs(functionNumber.getBoundingClientRect().top -
				constructorLine.getBoundingClientRect().top) < 1, 'Java function numbering starts at the recovered constructor');
			await waitFor(() => javaRoot.querySelector('.cm-lintRange-error') &&
				javaRoot.querySelector('.cm-lint-marker-error'), 'invalid Java placeholder diagnostics were lost');
		} finally {
			javaRoot.style.removeProperty('--opticm-structure-class-fill');
			javaRoot.style.removeProperty('--opticm-structure-function-fill');
		}
	} finally {
		javaEditor?.destroy();
	}
	for (const [codeLanguage, value] of [
		['javascript', 'function run() {\n\tconst count = 1;\n\treturn count;\n}'],
		['java', 'class Example {\n\tint run() {\n\t\tint count = 1;\n\t\treturn count;\n\t}\n}'],
	]) {
		const viewerHost = document.createElement('div');
		const editorHost = document.createElement('div');
		viewerHost.style.height = editorHost.style.height = '200px';
		document.body.append(viewerHost, editorHost);
		let viewer, editor;
		try {
			viewer = await createViewer(viewerHost, { codeLanguage, value, lineNumbers: 'function', lineNumberStart: 90 });
			if (codeLanguage === 'java') await checkDetachedStructureViewer(viewerHost);
			editor = await createEditor(editorHost, { codeLanguage, value, functionLineNumbers: true, lineNumberStart: 90 });
			const tokenColors = host => [...host.querySelectorAll('.cm-syntax-keyword, .cm-syntax-local-reference')]
				.map(token => [token.textContent, getComputedStyle(token).color]);
			const viewerColors = tokenColors(viewerHost);
			assert(
				viewerColors.length && JSON.stringify(viewerColors) === JSON.stringify(tokenColors(editorHost)) &&
					viewerHost.querySelector('.code-structure-view') && viewerHost.querySelector('.cm-function-number'),
				`${codeLanguage}: viewer matches editor token colors and displays structure and function numbers`,
			);
			assert(
				[viewerHost, editorHost].every(host =>
					host.querySelector('.cm-sectionNumbers .cm-function-number')?.textContent === '1'),
				`${codeLanguage}: function numbers ignore the ordinary line-number start`,
			);
			viewer.setHighlightedLines([1]);
			const print = await viewer.createPrintBlock();
			const printedLines = [...print.querySelectorAll('.opticm-print-text')];
			const printGuide = print.querySelector('.opticm-print-guide');
			assert(
				print.parentNode === null &&
					printedLines.map(line => line.textContent).join('\n') === value &&
					printedLines[0].querySelector('span')?.style.color === viewerColors[0][1] &&
					print.querySelector('.opticm-print-number').textContent === '1' &&
					printedLines[1].parentElement.style.backgroundImage !== '' &&
					printGuide?.naturalWidth > 0 && viewerHost.childElementCount === 1,
				`${codeLanguage}: print block preserves source, colors, function numbers, highlights, and guides`,
			);
			const printRuler = print.querySelector('.opticm-print-ruler');
			const printEdge = print.querySelector('.opticm-print-gutter-edge');
			const liveRuler = viewerHost.querySelector('.cm-opticm-rulers > span');
			const liveEdge = getComputedStyle(viewerHost.querySelector('.cm-gutters'), '::after');
			viewerHost.after(print);
			const blockBounds = print.getBoundingClientRect();
			const rulerBounds = printRuler?.getBoundingClientRect();
			const rulerStyle = getComputedStyle(printRuler);
			const rulerBorder = [rulerStyle.borderLeftStyle, rulerStyle.borderLeftColor];
			const edgeBounds = printEdge?.getBoundingClientRect();
			const codeBounds = printedLines[0].parentElement.getBoundingClientRect();
			const tabEnd = textPosition(printedLines[1], 1);
			print.remove();
			assert(
				rulerBorder[0] === getComputedStyle(liveRuler).borderLeftStyle &&
					rulerBorder[1] === getComputedStyle(liveRuler).borderLeftColor &&
					Math.abs(rulerBounds.width - liveRuler.getBoundingClientRect().width) < 0.1 &&
					printEdge?.style.backgroundColor === liveEdge.backgroundColor &&
					printEdge.style.backgroundImage === liveEdge.backgroundImage &&
					print.querySelectorAll('.opticm-print-ruler').length === 3 &&
					print.querySelectorAll('.opticm-print-gutter-edge').length === 1 &&
					rulerBounds?.height === blockBounds.height && edgeBounds?.height === blockBounds.height &&
					Math.abs(rulerBounds.left - tabEnd) < 0.5 &&
					Math.abs(edgeBounds.right - codeBounds.left) < 1,
				`${codeLanguage}: print draws continuous indentation rulers and a patterned gutter edge aligned to the code`,
			);
			const content = viewerHost.querySelector('.cm-content');
			content.focus();
			press(viewerHost, 'a', mod);
			assert(document.getSelection().toString() === value, `${codeLanguage}: viewer text can be selected for copying`);
			const copied = new DataTransfer();
			content.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: copied }));
			assert(copied.getData('text/plain') === value, `${codeLanguage}: viewer copies the selected source text`);
			const clipboard = new DataTransfer();
			clipboard.setData('text/plain', 'replacement');
			content.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }));
			assert(!content.isContentEditable && !viewerHost.querySelector('.cm-cursorLayer, .cm-lint-marker, .cm-search') &&
				viewer.getValue() === value, `${codeLanguage}: viewer preserves source and has no editor-only UI`);
			await Promise.all([viewer.setValue(''), viewer.setValue(value.replaceAll('count', 'total'))]);
			assert(
				viewerHost.querySelector('.cm-syntax-local-reference')?.textContent === 'total',
				`${codeLanguage}: the latest viewer update wins`,
			);
			viewer.setSettings({ lineNumbers: 'off', rulers: false });
			viewer.refresh();
			assert(!viewerHost.querySelector('.cm-function-number, .cm-indent-rulers'), 'viewer display settings can be updated');
			const noGuides = await viewer.createPrintBlock();
			assert(!noGuides.querySelector('.opticm-print-ruler, .opticm-print-gutter-edge'),
				'print omits rulers and gutter edge when their settings are disabled');
			const pending = viewer.setValue(value);
			viewer.destroy();
			await pending;
			assert(!viewerHost.childNodes.length, 'destroy removes the viewer during analysis');
		} finally {
			viewer?.destroy();
			editor?.destroy();
			viewerHost.remove();
			editorHost.remove();
		}
	}
	{
		const host = document.createElement('div');
		host.style.cssText = 'width:480px;height:200px';
		const output = document.createElement('div');
		output.className = 'markdown-rendered';
		const hostStyle = document.createElement('style');
		hostStyle.textContent = '.markdown-preview-view img, .markdown-rendered img { max-width: 100%; }';
		document.head.append(hostStyle);
		document.body.append(host, output);
		let viewer;
		try {
			viewer = await createViewer(host, { value: 'function run() {\n\treturn 1;\n}' });
			const print = await viewer.createPrintBlock({ width: 480 });
			output.append(print);
			const guide = print.querySelector('.opticm-print-guide');
			assert(guide?.naturalWidth > 0, 'Print width test has a decoded structure guide');
			for (const width of [240, 360]) {
				output.style.width = width + 'px';
				const bounds = guide.getBoundingClientRect();
				assert(bounds.width > guide.parentElement.getBoundingClientRect().width &&
					Math.abs(bounds.width - parseFloat(guide.style.width)) < 0.1 &&
					Math.abs(bounds.height - parseFloat(guide.style.height)) < 0.1,
				`Host image width limits do not distort print guides in a ${width}px container`);
			}
		} finally {
			viewer?.destroy();
			host.remove();
			output.remove();
			hostStyle.remove();
		}
	}
	for (const zoom of [1, 1.1]) {
		for (const lineNumbers of ['absolute', 'off']) {
			const host = document.createElement('div');
			host.style.cssText = `position:fixed;left:0;top:0;width:360px;height:200px;zoom:${zoom}`;
			host.className = 'print-ruler-test';
			document.body.append(host);
			let viewer;
			try {
				viewer = await createViewer(host, {
					codeLanguage: null, lineNumbers,
					value: '0123456789abcdefghij\n\tabcdefghij\n\t\tabcdefghij\n\t\t\tabcdefghij',
				});
				viewer.refresh();
				await waitFor(() => Math.abs(host.querySelector('.cm-opticm-rulers span').getBoundingClientRect().left -
					textPosition(host.querySelector('.cm-line'), 4)) < 0.5,
				`live ruler aligns with characters at zoom ${zoom}`);
				const print = await viewer.createPrintBlock({ width: 360 });
				print.style.width = '360px';
				host.append(print);
				const lines = [...print.querySelectorAll('.opticm-print-text')];
				const rules = [...print.querySelectorAll('.opticm-print-ruler')];
				const liveRules = [...host.querySelectorAll('.cm-opticm-rulers > span')];
				assert(rules.length === 3 && rules.every((rule, index) =>
					Math.abs(rule.getBoundingClientRect().left - textPosition(lines[0], (index + 1) * 4)) < 0.5 &&
					Math.abs(rule.getBoundingClientRect().left - textPosition(lines[index + 1], index + 1)) < 0.5 &&
					Math.abs(rule.getBoundingClientRect().width - liveRules[index].getBoundingClientRect().width) < 0.1),
				`print rulers align with characters and tabs at zoom ${zoom} with line numbers ${lineNumbers}`);
				if (lineNumbers === 'absolute') {
					const edge = print.querySelector('.opticm-print-gutter-edge').getBoundingClientRect();
					assert(Math.abs(edge.right - lines[0].parentElement.getBoundingClientRect().left) < 0.5,
						`print gutter aligns with code at zoom ${zoom}`);
				}
				if (zoom === 1 && lineNumbers === 'absolute') {
					const customStyle = document.createElement('style');
					customStyle.textContent = '.print-ruler-test .cm-opticm-rulers > span:first-child { --opticm-indent-ruler-column: 2; }';
					document.head.append(customStyle);
					host.querySelector('.opticm').style.setProperty('--opticm-indent-ruler-color', '#123456');
					try {
						const customPrint = await viewer.createPrintBlock({ width: 360 });
						customPrint.style.width = '360px';
						host.append(customPrint);
						const customRule = customPrint.querySelector('.opticm-print-ruler');
						assert(Math.abs(customRule.getBoundingClientRect().left -
							textPosition(customPrint.querySelector('.opticm-print-text'), 2)) < 0.5 &&
							getComputedStyle(customRule).borderLeftColor === 'rgb(18, 52, 86)',
						'print retains customized ruler columns and colors');
					} finally {
						customStyle.remove();
					}
				}
			} finally {
				viewer?.destroy();
				host.remove();
			}
		}
	}
	for (const width of ['3px', '0.125em']) {
		const host = document.createElement('div');
		host.style.cssText = `position:fixed;left:0;top:0;width:360px;height:200px;zoom:1.1;--opticm-indent-ruler-width:${width};--opticm-indent-ruler-style:solid;--opticm-indent-ruler-color:#123456`;
		document.body.append(host);
		let viewer;
		try {
			viewer = await createViewer(host, { codeLanguage: null, value: 'sample' });
			const print = await viewer.createPrintBlock({ width: 360 });
			print.style.width = '360px';
			host.append(print);
			const source = host.querySelector('.cm-opticm-rulers > span');
			const rule = print.querySelector('.opticm-print-ruler');
			const sourceWidth = source.getBoundingClientRect().width;
			assert(Math.abs(rule.getBoundingClientRect().width - sourceWidth) < 0.1 &&
				getComputedStyle(rule).borderLeftStyle === 'solid' &&
				getComputedStyle(rule).borderLeftColor === 'rgb(18, 52, 86)',
			`print preserves customized ruler width ${width} at zoom 1.1`);
			viewer.destroy();
			assert(Math.abs(rule.getBoundingClientRect().width - sourceWidth) < 0.1 &&
				getComputedStyle(rule).borderLeftStyle === 'solid' && rule.getBoundingClientRect().width > 0,
			`print retains customized ruler width ${width} after Viewer destruction`);
			document.body.append(print);
			host.remove();
			assert(Math.abs(rule.getBoundingClientRect().width - (width === '3px' ? 3 : 2)) < 0.1,
				`print retains customized ruler width ${width} outside the zoomed Viewer`);
			print.remove();
		} finally {
			viewer?.destroy();
			host.remove();
		}
	}
	{
		const host = document.createElement('div');
		host.className = 'print-ruler-override-test';
		host.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:200px;zoom:1.1';
		const customStyle = document.createElement('style');
		customStyle.textContent = '.print-ruler-override-test .cm-opticm-rulers > span:first-child { border-left-width: 5px; }';
		document.head.append(customStyle);
		document.body.append(host);
		let viewer;
		try {
			viewer = await createViewer(host, { codeLanguage: null, value: 'sample' });
			const print = await viewer.createPrintBlock({ width: 360 });
			print.style.width = '360px';
			host.append(print);
			const source = host.querySelector('.cm-opticm-rulers > span');
			const rule = print.querySelector('.opticm-print-ruler');
			assert(Math.abs(rule.getBoundingClientRect().width - source.getBoundingClientRect().width) < 0.1,
				'print preserves directly overridden ruler widths at zoom 1.1');
		} finally {
			viewer?.destroy();
			host.remove();
			customStyle.remove();
		}
	}
	const excerptHost = document.createElement('div');
	const viewerHost = document.createElement('div');
	excerptHost.style.height = viewerHost.style.height = '200px';
	document.body.append(excerptHost, viewerHost);
	let excerptEditor, excerptViewer;
	try {
		const value = 'first\nsecond\nthird';
		excerptEditor = await createEditor(excerptHost, { codeLanguage: null, value, lineNumberStart: 98 });
		excerptViewer = await createViewer(viewerHost, { codeLanguage: null, value, lineNumberStart: 98 });
		const gutterNumbers = host => [...host.querySelectorAll('.cm-lineNumbers .cm-gutterElement:not(:first-child)')]
			.map(element => element.textContent).join(',');
		for (const [host, component] of [[excerptHost, excerptEditor], [viewerHost, excerptViewer]]) {
			assert(gutterNumbers(host) === '98,99,100', 'excerpt numbering starts at the configured value');
			component.setSettings({ lineNumbers: false });
			assert(!host.querySelector('.cm-lineNumbers'), 'the line-number gutter can be hidden');
			component.setSettings({ lineNumbers: true, lineNumberStart: 20 });
			assert(gutterNumbers(host) === '20,21,22', 'line numbers apply the latest settings');
			const highlighted = () => [...host.querySelectorAll('.cm-opticm-highlighted-line')].map(line => line.textContent).join(',');
			component.setHighlightedLines([1]);
			const line = host.querySelector('.cm-opticm-highlighted-line');
			const number = host.querySelector('.cm-lineNumbers .cm-opticm-highlighted-line-number');
			assert(
				line && number &&
					getComputedStyle(line).backgroundImage ===
						'linear-gradient(to right, oklch(0.75 0.25 99 / 0.035), oklch(0.75 0.25 99 / 0.075))' &&
					getComputedStyle(number).backgroundColor === 'oklch(0.75 0.25 99 / 0.075)',
				'static highlights use a left-to-right gradient and its end color in the line-number gutter',
			);
			host.style.setProperty('--opticm-color-highlighted-line', 'rgb(10, 20, 30)');
			component.setHighlightedLines([2, 0, 2, 5]);
			assert(
				highlighted() === 'first,third' &&
					getComputedStyle(host.querySelector('.cm-opticm-highlighted-line')).backgroundColor === 'rgb(10, 20, 30)',
				'static highlights use unique document indices and the host color',
			);
			const replacement = 'one\ntwo\nthree\nfour\nfive\nsix';
			if (component === excerptEditor) {
				excerptEditor.replaceDocument(replacement);
			} else {
				await excerptViewer.setValue(replacement);
			}
			assert(highlighted() === 'one,three,six', 'static highlights are reapplied at the same indices after replacing source');
			component.setHighlightedLines([]);
			assert(highlighted() === '', 'an empty array clears static highlights');
		}
		excerptEditor.setHighlightedLines([0]);
		const marker = excerptEditor.highlightLine(0);
		assert(excerptHost.querySelector('.error-line.cm-opticm-highlighted-line'), 'error and static highlights coexist');
		excerptEditor.clearHighlight(marker);
		assert(
			excerptHost.querySelector('.cm-opticm-highlighted-line') && !excerptHost.querySelector('.error-line'),
			'clearing an error highlight preserves the static highlight',
		);
	} finally {
		excerptEditor?.destroy();
		excerptViewer?.destroy();
		excerptHost.remove();
		viewerHost.remove();
	}
	const jsHost = document.createElement('div');
	const javaHost = document.createElement('div');
	jsHost.className = javaHost.className = 'host';
	document.body.append(jsHost, javaHost);
	let jsViewer, javaViewer;
	try {
		const creations = await Promise.allSettled([
			createStandaloneViewer(jsHost, { value: 'function first() {\n  return 1;\n}', lineNumberStart: 21 })
				.then(viewer => { jsViewer = viewer; }),
			createStandaloneViewer(javaHost, { codeLanguage: 'java', value: 'class Example {\n  void run() {}\n}', lineNumbers: 'function' })
				.then(viewer => { javaViewer = viewer; }),
		]);
		for (const creation of creations) {
			if (creation.status === 'rejected') throw creation.reason;
		}
		jsViewer.setHighlightedLines([1]);
		assert(
			jsHost.querySelector('.cm-opticm-highlighted-line')?.textContent.trim() === 'return 1;' &&
				jsHost.querySelector('.cm-syntax-keyword')?.textContent === 'function' &&
				!javaHost.querySelector('.cm-opticm-highlighted-line') &&
				javaHost.querySelector('.cm-syntax-keyword')?.textContent === 'class' &&
				javaHost.querySelector('.cm-function-number'),
			'standalone JavaScript and Java viewers keep their display settings and analysis separate',
		);
		jsViewer.setSettings({ lineWrapping: true });
		const fullSource = Array.from({ length: 250 }, (_, index) =>
			index === 0 ? '// ' + 'wrapped source '.repeat(20) : '// line ' + index,
		).join('\n');
		await jsViewer.setValue(fullSource);
		const liveScroller = jsHost.querySelector('.cm-scroller');
		const wrapping = getComputedStyle(jsHost.querySelector('.cm-line')).whiteSpace;
		liveScroller.scrollTop = 80;
		await new Promise(resolve => requestAnimationFrame(resolve));
		const scrollTop = liveScroller.scrollTop;
		const fullPrint = await jsViewer.createPrintBlock({ width: 360 });
		const absoluteEdge = fullPrint.querySelector('.opticm-print-gutter-edge');
		assert(absoluteEdge?.style.backgroundColor && absoluteEdge.style.backgroundImage === 'none',
			'absolute line numbers print with a solid gutter edge');
		assert(
			[...fullPrint.querySelectorAll('.opticm-print-text')].map(line => line.textContent).join('\n') === fullSource &&
				fullPrint.querySelector('.opticm-print-row:last-child .opticm-print-number').textContent === '270' &&
				fullPrint.querySelector('.opticm-print-line').style.whiteSpace === wrapping &&
				liveScroller.scrollTop === scrollTop,
			'printing includes offscreen lines, preserves wrapping and numbering, and leaves live scroll intact',
			JSON.stringify({ wrapping, scrollTop, currentScrollTop: liveScroller.scrollTop }),
		);
		const pending = jsViewer.setValue('function next() {}');
		jsViewer.destroy();
		await Promise.all([pending, javaViewer.setValue('class Revised {\n  void updated() {}\n}')]);
		assert(
			!jsHost.childNodes.length && javaViewer.getValue().includes('Revised') &&
				javaHost.querySelector('.cm-function-number'),
			'destroying a viewer during analysis does not interrupt another viewer',
		);
	} finally {
		jsViewer?.destroy();
		javaViewer?.destroy();
		jsHost.remove();
		javaHost.remove();
	}
	const popup = window.open('about:blank', '_blank', 'popup,width=520,height=360');
	assert(popup, 'the browser opens a same-origin popup for Viewer tests');
	let popupViewer;
	try {
		const doc = popup.document;
		const stylesheet = doc.createElement('link');
		stylesheet.rel = 'stylesheet';
		stylesheet.href = new URL('../dist/opticm.min.css', import.meta.url).href;
		const loaded = new Promise((resolve, reject) => {
			stylesheet.onload = resolve;
			stylesheet.onerror = reject;
		});
		doc.head.append(stylesheet);
		await loaded;
		const host = doc.body.appendChild(doc.createElement('div'));
		host.style.height = '200px';
		const queries = [];
		const matchMedia = popup.matchMedia.bind(popup);
		popup.matchMedia = query => {
			queries.push(query);
			return matchMedia(query);
		};
		for (const [create, codeLanguage, value] of [
			[createViewer, 'javascript', 'function run() {\n  return 1;\n}'],
			[createStandaloneViewer, 'java', 'class Example {\n  int run() { return 1; }\n}'],
		]) {
			queries.length = 0;
			popupViewer = await create(host, { codeLanguage, value, colorScheme: 'auto' });
			const content = host.querySelector('.cm-content');
			assert(content.ownerDocument === doc &&
				queries.includes('print') && queries.includes('(prefers-color-scheme: dark)') &&
				host.querySelector('.cm-syntax-keyword') && host.querySelector('.cm-opticm-rulers'),
				`${codeLanguage}: Viewer renders in the popup and uses its media queries`);
			content.focus();
			press(host, 'a', mod);
			assert(doc.getSelection().toString() === value, `${codeLanguage}: Viewer selects text in the popup`);

			await popupViewer.setValue(value.replace('return 1', 'return 2'));
			popupViewer.setSettings({ colorScheme: 'dark', lineNumberStart: 10 });
			popupViewer.setHighlightedLines([1]);
			popupViewer.refresh();
			const print = await popupViewer.createPrintBlock();
			assert(print.ownerDocument === doc &&
				print.querySelector('.opticm-print-number')?.textContent === '10' &&
				print.querySelector('.opticm-print-text')?.textContent &&
				print.textContent.includes('return 2') &&
				host.firstElementChild.dataset.opticmColorScheme === 'dark',
				`${codeLanguage}: popup Viewer updates settings and generates print HTML in its own document`);
			if (codeLanguage === 'javascript') {
				popupViewer.destroy();
				assert(!host.childNodes.length, 'destroy removes a Viewer mounted in a popup');
			}
		}
		popup.close();
		await waitFor(() => {
			try {
				popupViewer.getValue();
				return false;
			} catch (error) {
				return error.message === 'Viewer destroyed';
			}
		}, 'closing the popup destroys its Viewer');
		assert(!host.childNodes.length, 'closing the popup removes the Viewer automatically');
	} finally {
		popupViewer?.destroy();
		popup.close();
	}
	const sizingHost = document.createElement('div');
	Object.assign(sizingHost.style, { height: '120px', width: '230px' });
	document.body.append(sizingHost);
	let sizingViewer;
	try {
		const lifetime = new AbortController();
		sizingViewer = await createStandaloneViewer(sizingHost, {
			codeLanguage: null, value: 'short', autoHeight: true, lineWrapping: true, signal: lifetime.signal,
		});
		const liveEditor = sizingHost.querySelector('.cm-editor');
		const shortHeight = liveEditor.getBoundingClientRect().height;
		await sizingViewer.setValue('wrapped text '.repeat(25) + '\nsecond line');
		await waitFor(() => liveEditor.getBoundingClientRect().height > 120,
			'auto-height Viewer grows beyond the container for wrapped code');
		await sizingViewer.setValue('short');
		await waitFor(() => liveEditor.getBoundingClientRect().height === shortHeight,
			'auto-height Viewer shrinks when source is shortened');
		sizingViewer.setSettings({ autoHeight: false });
		assert(shortHeight > 0 && shortHeight < 120 && liveEditor.getBoundingClientRect().height === 120,
			'Viewer can switch from content height back to container height');
		sizingViewer.setSettings({ autoHeight: true });
		lifetime.abort();
		assert(liveEditor.getBoundingClientRect().height === shortHeight && sizingViewer.getValue() === 'short',
			'Viewer restores content height and ignores its initialization signal after creation');
	} finally {
		sizingViewer?.destroy();
		sizingHost.remove();
	}

	for (const [name, create] of [
		['Editor', () => createEditor(document.createElement('div'), { javaAnalysis: {} })],
		['Viewer', () => createViewer(document.createElement('div'), { javaAnalysis: {} })],
		['Analyzer', () => createStandaloneAnalyzer({ codeLanguage: 'java', createWorker() {} })],
	]) {
		let failure;
		try {
			await create();
		} catch (error) {
			failure = error;
		}
		assert(failure instanceof TypeError, `${name} rejects deprecated per-instance worker options`);
	}

	const abortHost = document.body.appendChild(document.createElement('div'));
	const nativeWorker = globalThis.Worker;
	const controlledWorkers = [];
	class ControlledWorker {
		constructor(url, options) {
			this.url = url;
			this.options = options;
			this.messages = [];
			this.terminated = 0;
			this.requested = false;
			controlledWorkers.push(this);
		}
		postMessage(message) {
			this.messages.push(message);
			if (message.type !== 'initialize') this.requested = true;
		}
		terminate() {
			this.terminated++;
		}
		deliver(data) {
			this.onmessage?.({ data });
		}
	}
	globalThis.Worker = ControlledWorker;
	try {
		for (const phase of ['before mount', 'worker startup', 'first analysis']) {
			const controller = new AbortController();
			const reason = new Error('Cancel ' + phase);
			const workersBefore = controlledWorkers.length;
			if (phase === 'before mount') controller.abort(reason);
			const pending = createStandaloneViewer(abortHost, {
				codeLanguage: 'java',
				value: 'class Example {}',
				signal: controller.signal,
			}).then(() => false, error => error === reason);
			const worker = phase === 'before mount' ? null : await (async () => {
				await waitFor(() => controlledWorkers.length > workersBefore, 'the shared Java worker starts');
				return controlledWorkers.at(-1);
			})();
			if (phase === 'first analysis') {
				worker.deliver({ ready: true });
				await waitFor(() => worker.requested, 'the first analysis is pending');
			}
			controller.abort(reason);
			assert(await pending && !abortHost.childNodes.length &&
				controlledWorkers.length === workersBefore + (worker ? 1 : 0) &&
				(!worker || worker.terminated === 1),
				`Viewer aborts during ${phase}, preserves the reason, and cleans up resources`);
		}
	} finally {
		globalThis.Worker = nativeWorker;
		abortHost.remove();
	}

	const trackedWorkers = [];
	class CountingWorker extends nativeWorker {
		constructor(...args) {
			super(...args);
			this.workerURL = args[0] instanceof URL ? args[0].href : args[0];
			this.terminationCount = 0;
			this.initializationCount = 0;
			trackedWorkers.push(this);
		}
		postMessage(message) {
			if (message.type === 'initialize') this.initializationCount++;
			return super.postMessage(message);
		}
		terminate() {
			this.terminationCount++;
			return super.terminate();
		}
	}
	globalThis.Worker = CountingWorker;
	const asset = name => new URL(`../dist/${name}`, import.meta.url);
	const sharedPopup = window.open('about:blank', '_blank', 'popup,width=520,height=360');
	assert(sharedPopup, 'the browser opens a popup for shared worker coverage');
	const sharedPopupHost = sharedPopup.document.body.appendChild(sharedPopup.document.createElement('div'));
	sharedPopupHost.style.height = '200px';
	const jsOptions = { workerURL: new sharedPopup.URL(asset('analysis-worker.min.js').href) };
	configureAnalyzerAnalysis('javascript', jsOptions);
	configureMainAnalysis('javascript', jsOptions);
	configureViewerAnalysis('javascript', jsOptions);
	const sharedEditorHost = document.body.appendChild(document.createElement('div'));
	const sharedViewerHost = document.body.appendChild(document.createElement('div'));
	let sharedEditor;
	let sharedViewer;
	let sharedPopupViewer;
	let sharedAnalyzer;
	try {
		[sharedEditor, sharedViewer, sharedPopupViewer, sharedAnalyzer] = await Promise.all([
			createEditor(sharedEditorHost, { value: 'function editorEntry() {}', codeLanguage: 'javascript', analysis: false }),
			createStandaloneViewer(sharedViewerHost, { value: 'function viewerEntry() {}', codeLanguage: 'javascript' }),
			createViewer(sharedPopupHost, { value: 'function popupEntry() {}', codeLanguage: 'javascript' }),
			createStandaloneAnalyzer({ codeLanguage: 'javascript' }),
		]);
		assert(trackedWorkers.length === 1, 'Editor, Viewer, and Analyzer entries share one Worker across windows');
		const snapshot = await sharedAnalyzer.analyze('function analyzerEntry() { return 7; }');
		assert(snapshot.sourceLength === 'function analyzerEntry() { return 7; }'.length &&
			snapshot.structures.some(item => item.kind === 'function') &&
				sharedViewer.getValue() === 'function viewerEntry() {}' &&
				sharedPopupViewer.getValue() === 'function popupEntry() {}',
				'shared JavaScript Worker keeps results associated with each window and source');
		sharedPopupViewer.destroy();
		sharedPopupViewer = null;
		sharedPopup.close();
		await sharedViewer.setValue('function afterPopupClose() {}');
		assert(trackedWorkers.length === 1 && trackedWorkers[0].terminationCount === 0,
			'closing the popup does not stop another window consumer');
		sharedEditor.destroy();
		sharedViewer.destroy();
		sharedAnalyzer.destroy();
		assert(trackedWorkers[0].terminationCount === 1, 'last JavaScript consumer terminates the shared Worker exactly once');
		sharedEditor = sharedViewer = sharedAnalyzer = null;
	} finally {
		sharedEditor?.destroy();
		sharedViewer?.destroy();
		sharedPopupViewer?.destroy();
		sharedAnalyzer?.destroy();
		sharedPopup.close();
		sharedEditorHost.remove();
		sharedViewerHost.remove();
		sharedPopupHost.remove();
	}

	for (const count of [1, 10, 30, 100]) {
		const start = performance.now();
		const workerStart = trackedWorkers.length;
		const heapBeforeBytes = performance.memory?.usedJSHeapSize ?? null;
		const instances = [];
		const hosts = [];
		try {
			for (let index = 0; index < count; index++) {
				const host = document.createElement('div');
				host.style.height = '120px';
				document.body.append(host);
				hosts.push(host);
			}
			const viewers = await Promise.all(hosts.map((host, index) => {
				const value = `function loadCase${index}() { return ${index}; }`;
				const create = index % 2 ? createStandaloneViewer : createViewer;
				return create(host, { codeLanguage: 'javascript', value });
			}));
			instances.push(...viewers);
			assert(trackedWorkers.length === workerStart + 1 &&
				viewers.every((viewer, index) => viewer.getValue().includes(`loadCase${index}`)),
				`${count} JavaScript Viewers use one Worker and preserve per-document results`);
			workerSharingMetrics.push({
				codeLanguage: 'javascript',
				instances: count,
				durationMs: performance.now() - start,
				workerCount: trackedWorkers.length - workerStart,
				heapBeforeBytes,
				heapAfterCreateBytes: performance.memory?.usedJSHeapSize ?? null,
			});
		} finally {
			for (const instance of instances) instance.destroy();
			for (const host of hosts) host.remove();
		}
		assert(trackedWorkers[workerStart].terminationCount === 1,
			`${count} JavaScript Viewers release their Worker after the final destroy`);
		workerSharingMetrics.at(-1).heapAfterDestroyBytes = performance.memory?.usedJSHeapSize ?? null;
	}

	const javaOptions = {
		workerURL: asset('analysis-worker-java.min.js'),
		treeSitterWasmURL: asset('web-tree-sitter.wasm'),
		javaWasmURL: asset('tree-sitter-java.wasm'),
	};
	configureAnalyzerAnalysis('java', javaOptions);
	configureMainAnalysis('java', javaOptions);
	configureViewerAnalysis('java', javaOptions);
	const javaLoadStart = performance.now();
	const javaWorkerStart = trackedWorkers.length;
	const javaHeapBeforeBytes = performance.memory?.usedJSHeapSize ?? null;
	const javaEditorHost = document.body.appendChild(document.createElement('div'));
	const sharedJavaEditor = await createEditor(javaEditorHost, {
		value: 'class EditorEntry { void run() {} }',
		codeLanguage: 'java',
		analysis: false,
	});
	const javaAnalyzer = await createStandaloneAnalyzer({ codeLanguage: 'java' });
	const javaHosts = [];
	let javaViewers = [];
	try {
		for (let index = 0; index < 30; index++) {
			const host = document.createElement('div');
			host.style.height = '120px';
			document.body.append(host);
			javaHosts.push(host);
		}
		javaViewers = await Promise.all(javaHosts.map((host, index) => createStandaloneViewer(host, {
			codeLanguage: 'java',
			value: `class ViewerEntry${index} { int run() { return ${index}; } }`,
		})));
		const workers = trackedWorkers.filter(worker => worker.workerURL.endsWith('analysis-worker-java.min.js'));
		const snapshot = await javaAnalyzer.analyze('class AnalyzerEntry { int run() { return 31; } }');
		assert(workers.length === 1 && workers[0].initializationCount === 1 &&
			javaViewers.every((viewer, index) => viewer.getValue().includes(`ViewerEntry${index}`)) &&
			snapshot.structures.some(item => item.kind === 'class'),
			'30 Java Viewers, Editor, and Analyzer share one initialized Worker across distribution entries');
		workerSharingMetrics.push({
			codeLanguage: 'java',
			instances: 30,
			durationMs: performance.now() - javaLoadStart,
			workerCount: trackedWorkers.length - javaWorkerStart,
			heapBeforeBytes: javaHeapBeforeBytes,
			heapAfterCreateBytes: performance.memory?.usedJSHeapSize ?? null,
		});
	} finally {
		for (const viewer of javaViewers) viewer.destroy();
		sharedJavaEditor.destroy();
		javaAnalyzer.destroy();
		for (const host of javaHosts) host.remove();
		javaEditorHost.remove();
	}
	const javaWorker = trackedWorkers.find(worker => worker.workerURL.endsWith('analysis-worker-java.min.js'));
	assert(javaWorker.terminationCount === 1, 'last Java consumer releases the shared Worker');
	workerSharingMetrics.at(-1).heapAfterDestroyBytes = performance.memory?.usedJSHeapSize ?? null;

	const embeddedWorkerSource = await fetch(asset('analysis-worker-java.min.js')).then(response => {
		if (!response.ok) throw new Error('Java Worker source could not be loaded for the embedded-resource test');
		return response.text();
	});
	const [treeSitterWasm, javaWasm] = await Promise.all([
		fetch(asset('web-tree-sitter.wasm')).then(response => response.arrayBuffer()),
		fetch(asset('tree-sitter-java.wasm')).then(response => response.arrayBuffer()),
	]);
	configureViewerAnalysis('java', {
		workerSource: embeddedWorkerSource,
		treeSitterWasm,
		javaWasm,
	});
	const originalRevokeObjectURL = URL.revokeObjectURL;
	const revokedBlobURLs = [];
	URL.revokeObjectURL = url => {
		revokedBlobURLs.push(url);
		return originalRevokeObjectURL.call(URL, url);
	};
	try {
		for (let generation = 0; generation < 2; generation++) {
			const workerStart = trackedWorkers.length;
			const analyzer = await createStandaloneAnalyzer({ codeLanguage: 'java' });
			const embedded = await analyzer.analyze(`class Embedded${generation} { int run() { return ${generation}; } }`);
			analyzer.destroy();
			assert(trackedWorkers.length === workerStart + 1 &&
				trackedWorkers[workerStart].workerURL.startsWith('blob:') &&
				embedded.structures.some(item => item.kind === 'class') &&
				revokedBlobURLs.length === (generation + 1) * 3,
				`embedded Worker and WASM resources initialize and release on generation ${generation + 1}`);
		}
	} finally {
		URL.revokeObjectURL = originalRevokeObjectURL;
		resetViewerAnalysis('java');
	}

	const plainHost = document.body.appendChild(document.createElement('div'));
	const workerCount = trackedWorkers.length;
	const plainViewer = await createViewer(plainHost, { codeLanguage: null, value: 'plain text' });
	plainViewer.destroy();
	plainHost.remove();
	assert(trackedWorkers.length === workerCount, 'Plain Text creates no analysis Worker');
	resetAnalyzerAnalysis('javascript');
	resetMainAnalysis('javascript');
	resetViewerAnalysis('javascript');
	resetAnalyzerAnalysis('java');
	resetMainAnalysis('java');
	resetViewerAnalysis('java');
	globalThis.Worker = nativeWorker;
	assert(true, 'analysis configuration resets after all shared consumers are destroyed');

	await checkResourceCleanup();
	window.testResult = { passed: true, results, workerSharingMetrics };
} catch (error) {
	window.testResult = { passed: false, results, error: error.stack };
	try {
		a?.destroy();
		b?.destroy();
	} catch {
	
		}
	if (originalWorkerConstructor) globalThis.Worker = originalWorkerConstructor;
}
document.querySelector('#results').textContent = JSON.stringify(window.testResult, null, 2);
