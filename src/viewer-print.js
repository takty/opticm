/**
 * Render a Viewer state as static, printable HTML.
 *
 * @author Takuto Yanagida
 * @version 2026-12-04
 */

import { EditorView } from '@codemirror/view';
import { refreshIndentRulers } from './extensions/indent-rulers/index.js';
import { refreshStructure } from './extensions/structure-view/index.js';

export async function createPrintBlock(view, { width = view.dom.clientWidth } = {}) {
	if (!view.dom.isConnected || !Number.isFinite(width) || width <= 0) {
		throw new RangeError('Printing requires a mounted Viewer and a positive width');
	}
	const root    = view.dom.parentElement;
	const staging = root.cloneNode(false);
	staging.setAttribute('aria-hidden', 'true');
	Object.assign(staging.style, {
		position: 'fixed', left: '0', top: '0', width: width + 'px', height: 'auto',
		visibility: 'hidden', pointerEvents: 'none',
	});
	root.after(staging);
	let printView;
	let block;
	try {
		printView = new EditorView({ state: view.state, parent: staging });
		Object.assign(printView.dom.style, { height: 'auto', maxHeight: 'none' });
		Object.assign(printView.scrollDOM.style, { height: 'auto', overflow: 'visible' });
		// CodeMirror has no public API to render the entire document on demand.
		// Keep its internal print flag on a temporary view so the live viewport is untouched.
		printView.viewState.printing = true;
		refreshIndentRulers(printView);
		refreshStructure(printView);
		printView.measure();
		// The structure overlay paints in a microtask after measurement.
		await Promise.resolve();
		block = snapshot(printView);
	} finally {
		printView?.destroy();
		staging.remove();
	}
	await Promise.all(Array.from(block.querySelectorAll('img'), image => image.decode()));
	return block;
}

function snapshot(view) {
	const document = view.dom.ownerDocument;
	const { defaultView: window } = document;
	const style  = (node, pseudo) => window.getComputedStyle(node, pseudo);
	const lines  = Array.from(view.contentDOM.querySelectorAll('.cm-line'));
	const gutter = view.dom.querySelector('.cm-lineNumbers, .cm-sectionNumbers');
	// CodeMirror renders an initial spacer to reserve the width of the gutter.
	const numbers = gutter ? Array.from(gutter.children).slice(1) : [];
	if (lines.length !== view.state.doc.lines || (gutter && numbers.length !== lines.length)) {
		throw new Error('Could not render all Viewer lines for printing');
	}
	const block     = document.createElement('div');
	block.className = 'opticm-print-code';
	const content   = style(view.contentDOM);
	const editor    = style(view.dom);
	Object.assign(block.style, {
		fontFamily     : content.fontFamily,
		fontSize       : content.fontSize,
		lineHeight     : content.lineHeight,
		tabSize        : content.tabSize,
		direction      : content.direction,
		color          : content.color,
		backgroundColor: editor.backgroundColor,
	});

	const canvas           = view.dom.querySelector('canvas.code-structure-view');
	const canvasBounds     = canvas?.getBoundingClientRect();
	const strip            = document.createElement('canvas');
	const context          = strip.getContext('2d');
	const gutters          = gutter?.parentElement;
	const gutterWidth      = (gutters?.getBoundingClientRect().width ?? 0) / view.scaleX;
	const gutterBackground = gutters ? style(gutters).backgroundColor : '';
	const edgeStyle        = gutters ? style(gutters, '::after') : null;
	const edgeWidth        = edgeStyle && edgeStyle.content !== 'none' && edgeStyle.content !== 'normal'
		? parseFloat(edgeStyle.width) || 0 : 0;
	block.style.setProperty('--opticm-print-gutter-width', gutterWidth + 'px');
	block.style.setProperty('--opticm-print-edge-width', edgeWidth + 'px');
	const rulerOverlay = view.dom.querySelector('.cm-ruler-overlay');
	const rulerRight   = rulerOverlay?.getBoundingClientRect().right;
	const codeLeft     = lines[0].getBoundingClientRect().left;
	if (rulerOverlay) {
		const rulers = block.appendChild(document.createElement('div'));
		rulers.className = 'opticm-print-rulers';
		rulers.setAttribute('aria-hidden', 'true');
		for (const liveRule of rulerOverlay.querySelectorAll('.cm-opticm-rulers > span')) {
			const left = liveRule.getBoundingClientRect().left;
			if (left >= rulerRight) continue;
			const rule = rulers.appendChild(document.createElement('span'));
			const ruleStyle = style(liveRule);
			rule.className = 'opticm-print-ruler';
			rule.style.left = (left - codeLeft) / view.scaleX + 'px';
			rule.style.font = ruleStyle.font;
			rule.style.borderLeft = ruleStyle.borderLeft;
			rule.style.borderLeftWidth = rulerBorderWidth(liveRule, ruleStyle, style);
		}
	}
	if (edgeWidth) {
		const edge = block.appendChild(document.createElement('span'));
		edge.className = 'opticm-print-gutter-edge';
		edge.setAttribute('aria-hidden', 'true');
		edge.style.backgroundColor = edgeStyle.backgroundColor;
		edge.style.backgroundImage = edgeStyle.backgroundImage;
	}
	for (const [index, line] of lines.entries()) {
		const row = block.appendChild(document.createElement('div'));
		row.className = 'opticm-print-row';
		if (gutter) {
			const number = row.appendChild(document.createElement('div'));
			number.className = 'opticm-print-number';
			const marker      = numbers[index];
			const markerStyle = style(marker);
			const alternate   = style(marker, '::before');
			number.style.backgroundColor = gutterBackground;
			if (alternate.content !== 'none' && alternate.content !== 'normal') {
				number.style.backgroundColor = alternate.backgroundColor;
			}
			if (markerStyle.backgroundColor !== 'rgba(0, 0, 0, 0)') {
				number.style.backgroundColor = markerStyle.backgroundColor;
			}
			number.style.backgroundImage = markerStyle.backgroundImage;
			number.style.color = markerStyle.color;
			copyStyledText(marker, number, style);
		}
		const code = row.appendChild(document.createElement('div'));
		code.className = 'opticm-print-line';
		const lineStyle = style(line);
		Object.assign(code.style, {
			backgroundColor: lineStyle.backgroundColor, backgroundImage: lineStyle.backgroundImage,
			paddingLeft: lineStyle.paddingLeft, paddingRight: lineStyle.paddingRight,
			whiteSpace: lineStyle.whiteSpace,
		});
		if (canvasBounds?.width && canvasBounds.height && context) {
			const bounds = line.getBoundingClientRect();
			const scale  = canvas.height / canvasBounds.height;
			const start  = Math.max(0, Math.round((bounds.top - canvasBounds.top) * scale));
			const end    = Math.min(canvas.height, Math.round((bounds.bottom - canvasBounds.top) * scale));
			if (end > start) {
				strip.width = canvas.width;
				strip.height = end - start;
				context.drawImage(canvas, 0, start, strip.width, strip.height, 0, 0, strip.width, strip.height);
				const guide = code.appendChild(document.createElement('img'));
				guide.className    = 'opticm-print-guide';
				guide.alt          = '';
				guide.style.left   = (canvasBounds.left - bounds.left) / view.scaleX + 'px';
				guide.style.width  = canvasBounds.width / view.scaleX + 'px';
				guide.style.height = (end - start) / scale / view.scaleY + 'px';
				guide.src          = strip.toDataURL();
			}
		}
		const text = code.appendChild(document.createElement('span'));
		text.className = 'opticm-print-text';
		copyStyledText(line, text, style);
	}
	return block;
}

function rulerBorderWidth(rule, ruleStyle, style) {
	const width = ruleStyle.getPropertyValue('--opticm-indent-ruler-width') ||
		ruleStyle.getPropertyValue('--opticm-default-indent-ruler-width');
	const probe = rule.ownerDocument.createElement('span');
	probe.style.setProperty('border-left', `${width} ${ruleStyle.borderLeftStyle} transparent`, 'important');
	rule.append(probe);
	let matches;
	try {
		matches = style(probe).borderLeftWidth === ruleStyle.borderLeftWidth;
	} finally {
		probe.remove();
	}
	if (matches) return width;
	// Preserve direct border overrides when they differ from the documented width variable.
	const measured = rule.computedStyleMap?.().get('border-left-width');
	return measured?.unit === 'px' ? measured.value + 'px' : ruleStyle.borderLeftWidth;
}

function copyStyledText(source, target, style) {
	const document = target.ownerDocument;
	for (const node of source.childNodes) {
		if (node.nodeType === 3) {
			target.append(document.createTextNode(node.data));
		} else if (node.nodeType === 1 && node.textContent) {
			const span = target.appendChild(document.createElement('span'));
			const { color, fontWeight, fontStyle, display, textAlign, paddingLeft, paddingRight } = style(node);
			Object.assign(span.style, { color, fontWeight, fontStyle, display, textAlign, paddingLeft, paddingRight });
			copyStyledText(node, span, style);
		}
	}
}
