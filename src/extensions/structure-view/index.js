/**
 * Measure and draw structure, declaration, and reference highlights on a canvas.
 *
 * @author Takuto Yanagida
 * @version 2026-11-28
 */

import { Facet, StateEffect, StateField } from '@codemirror/state';
import { EditorView, ViewPlugin, logException } from '@codemirror/view';
import { commonAnalysisState } from '../../analysis/common-analysis.js';
import { extensionStyles } from '../styles.js';
import { createAppearanceReader, readDrawStyle } from './appearance.js';
import { commonDecorations } from './decorations.js';
import { drawStructure } from './drawing.js';
import { createCoordinateMapper, measureDecorations } from './measurement.js';
import css from './style.css';

export const setStructure = StateEffect.define();
const retainOnEditFacet = Facet.define({ combine: values => values.some(Boolean) });
const displayOptions = Facet.define({ combine: values => values.at(-1) ?? { structures: true, declarations: true, references: true } });
export const retainStructureOnEdit = retainOnEditFacet.of(true);

export function structureViewOptions(options) {
	if (!options || typeof options.structures !== 'boolean' || typeof options.declarations !== 'boolean' || typeof options.references !== 'boolean') {
		throw new TypeError('Structure view options must specify structures, declarations and references');
	}
	return displayOptions.of(options);
}

function mapUnchangedStructure(items, trans) {
	const oldDoc   = trans.startState.doc, newDoc = trans.newDoc;
	const affected = [];
	let unsafeFrom = Infinity;
	trans.changes.iterChanges((from, to, newFrom, newTo) => {
		const first            = oldDoc.lineAt(from).number - 1, last = oldDoc.lineAt(to).number - 1;
		const removed          = oldDoc.sliceString(from, to), inserted = newDoc.sliceString(newFrom, newTo);
		const changed          = removed + inserted;
		const oldContext       = oldDoc.sliceString(Math.max(0, from - 1), Math.min(oldDoc.length, to + 1));
		const newContext       = newDoc.sliceString(Math.max(0, newFrom - 1), Math.min(newDoc.length, newTo + 1));
		const line             = oldDoc.lineAt(from);
		const prefix           = line.text.slice(0, from - line.from), suffix = line.text.slice(from - line.from);
		const newlineInsertion = from === to && /^[ \t\n]*\n[ \t\n]*$/.test(inserted) &&
			!(/\/\/|\b(?:return|throw|break|continue|yield)\s*$/.test(prefix) && suffix.trim()) &&
			!(/[\w$]$/.test(prefix) && /^[\w$]/.test(suffix));
		const indentation = trans.isUserEvent('format') && /^[ \t]*$/.test(changed) &&
			/^[ \t]*$/.test(line.text.slice(0, to - line.from));
		const layoutOnly = newlineInsertion || indentation;
		affected.push({ first, last, from, to, layoutOnly });
		if (
			(!layoutOnly && /[()[\]{}/*'"`\\\n;:,?]/.test(changed)) ||
			/\/\/|\/\*|\*\//.test(oldContext + '\n' + newContext)
		) {
			unsafeFrom = Math.min(unsafeFrom, first);
		}
		if (!layoutOnly && /\b(?:else|catch|finally|while)\b/.test(line.text + '\n' + newDoc.lineAt(newFrom).text)) {
			let preceding = first;
			while (preceding > 0 && !oldDoc.line(preceding).text.trim()) {
				preceding--;
			}
			unsafeFrom = Math.min(unsafeFrom, Math.max(0, preceding - 1));
		}
	});
	const offset = position => {
		const line = oldDoc.line(Math.max(1, Math.min(oldDoc.lines, position.line + 1)));
		return line.from + Math.max(0, Math.min(line.length, position.ch ?? 0));
	};
	const mapPosition = (position, assoc) => {
		const mapped = trans.changes.mapPos(offset(position), assoc);
		const line   = newDoc.lineAt(mapped);
		return { line: line.number - 1, ch: mapped - line.from };
	};
	return items.filter(item => item.to.line < unsafeFrom &&
		!affected.some(({ first, last, from, to, layoutOnly }) => {
			if (!layoutOnly) {
				return item.from.line <= last && item.to.line >= first;
			}
			if (item.kind !== 'token') {
				return false;
			}
			const start = offset(item.from);
			const end   = offset(item.to);
			return from < end && to > start || (from === to && from > start && from < end);
		}))
		.map(item => ({
			...item,
			from: mapPosition(item.from, 1),
			to  : mapPosition(item.to, -1),
			...(item.kind === 'range' ? { branches: item.branches.map(branch => mapPosition(branch, 1)) } : {}),
		}));
}

const structureField = StateField.define({
	create: () => [],
	update(val, trans) {
		if (trans.isUserEvent('load')) {
			val = [];
		} else if (trans.docChanged) {
			val = trans.state.facet(retainOnEditFacet) ? mapUnchangedStructure(val, trans) : [];
		}
		for (const e of trans.effects) {
			if (e.is(setStructure)) {
				val = e.value;
			}
		}
		return val;
	},
});

const structurePlugin = ViewPlugin.fromClass(class {
	constructor(view) {
		this.view = view;
		const document = view.dom.ownerDocument;
		this.overlay = document.createElement('div');
		this.overlay.className = 'cm-structure-overlay';
		this.overlay.setAttribute('aria-hidden', 'true');
		this.canvas = document.createElement('canvas');
		this.canvas.className = 'code-structure-view';
		this.overlay.append(this.canvas);
		view.dom.append(this.overlay);
		this.destroyed = false;
		this.pendingDraw = null;
		this.measure = {
			key  : this,
			read : view => this.read(view),
			write: data => this.queueDraw(data),
		};
		this.onScroll = () => this.refresh();
		view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
		const ResizeObserver = document.defaultView.ResizeObserver;
		this.resizeObserver = ResizeObserver ? new ResizeObserver(this.onScroll) : null;
		this.resizeObserver?.observe(view.scrollDOM);
		this.refresh();
	}

	update(update) {
		const before  = update.startState.field(commonAnalysisState, false);
		const after   = update.state.field(commonAnalysisState, false);
		const options = update.state.facet(displayOptions);
		if (
			update.docChanged ||
			update.geometryChanged ||
			update.viewportChanged ||
			Boolean(before) !== Boolean(after) ||
			(options.structures && before?.structures !== after?.structures) ||
			(options.declarations && before?.declarations !== after?.declarations) ||
			(options.references && before?.references !== after?.references) ||
			(!after && update.startState.field(structureField) !== update.state.field(structureField)) ||
			update.startState.facet(displayOptions) !== options
		) {
			this.refresh();
		}
	}

	refresh() {
		if (this.destroyed) return;
		this.view.requestMeasure(this.measure);
	}

	checkConnection() {
		if (this.destroyed) return false;
		const { dom, root } = this.view;
		if (dom.isConnected) return true;
		if (this.reconnectObserver) return false;

		// A detach and reattach before the next frame can leave the measured size unchanged.
		const document = dom.ownerDocument;
		const observer = new document.defaultView.MutationObserver(() => {
			if (this.destroyed) return;
			if (!dom.isConnected) return;
			observer.disconnect();
			this.reconnectObserver = null;
			this.refresh();
		});
		const options = { childList: true, subtree: true };
		observer.observe(document, options);
		if (root !== document) observer.observe(root, options);
		this.reconnectObserver = observer;
		return false;
	}

	read(view) {
		if (this.destroyed || !this.checkConnection()) return null;

		const root     = view.dom.getBoundingClientRect();
		const scroller = view.scrollDOM;
		const frame    = scroller.getBoundingClientRect();
		const content  = view.contentDOM.getBoundingClientRect();
		const window   = view.dom.ownerDocument.defaultView;
		const styles   = window.getComputedStyle(view.dom);
		const { scrollTop, scrollLeft } = scroller;
		const { viewport } = view;

		const appearance = createAppearanceReader(styles);
		const drawStyle  = readDrawStyle(appearance);
		const line = view.contentDOM.querySelector('.cm-line');
		const lineStart = line
			? line.getBoundingClientRect().left + parseFloat(window.getComputedStyle(line).paddingLeft)
			: content.left;
		const left   = Math.max(frame.left, content.left);
		const width  = Math.max(0, frame.left + scroller.clientWidth - left);
		const height = scroller.clientHeight;
		const { doc } = view.state;
		const coords = createCoordinateMapper(view, { frame, left, lineStart });
		const analysis    = view.state.field(commonAnalysisState, false);
		const options     = view.state.facet(displayOptions);
		const src         = analysis ? commonDecorations(analysis, doc, options, appearance) : view.state.field(structureField);
		const decorations = measureDecorations(src, coords, appearance.resolveColor);
		return {
			left      : left - root.left,
			top       : frame.top - root.top,
			width,
			height,
			charWidth : view.defaultCharacterWidth,
			lineHeight: view.defaultLineHeight,
			scrollTop,
			scrollLeft,
			viewport,
			drawStyle,
			decorations,
		};
	}

	queueDraw(data) {
		if (this.destroyed || data === null) return;

		const alreadyQueued = this.pendingDraw !== null;
		this.pendingDraw = data;
		if (alreadyQueued) return;

		// CodeMirror can adjust the scroll position after the measure write phase.
		queueMicrotask(() => {
			const pending = this.pendingDraw;
			this.pendingDraw = null;
			if (this.destroyed || pending === null) return;

			const { view }                  = this;
			if (!this.checkConnection()) return;

			const { scrollTop, scrollLeft } = view.scrollDOM;
			const { viewport }              = view;

			const moved = pending.scrollTop !== scrollTop || pending.scrollLeft !== scrollLeft ||
				pending.viewport.from !== viewport.from || pending.viewport.to !== viewport.to;
			try {
				const drawing = moved ? this.read(view) : pending;
				if (drawing !== null && this.checkConnection()) this.write(drawing);
			} catch (error) {
				logException(view.state, error);
			}
		});
	}

	write(data) {
		if (this.destroyed) return;
		for (const [property, value] of Object.entries({
			left  : data.left + 'px',
			top   : data.top + 'px',
			width : data.width + 'px',
			height: data.height + 'px',
		})) {
			if (this.overlay.style[property] !== value) this.overlay.style[property] = value;
		}
		const scale = this.canvas.ownerDocument.defaultView.devicePixelRatio;
		const { width, height, charWidth, lineHeight, drawStyle, decorations } = data;
		const drawing = JSON.stringify([
			scale,
			width,
			height,
			charWidth,
			lineHeight,
			drawStyle,
			decorations.map(item => (
				item.kind === 'range'
					? [
						item.kind,
						item.fill,
						item.opacity,
						item.start,
						item.end.y,
						item.spine,
						item.from.line === item.to.line,
						item.branchWidth,
						item.branchRows,
					] : [
						item.kind,
						item.appearance,
						item.fill,
						item.stroke,
						item.start,
						item.end
					]
			)),
		]);
		if (drawing === this.lastDrawing) return;

		drawStructure(this.canvas, data, scale);
		this.lastDrawing = drawing;
	}

	destroy() {
		if (this.destroyed) return;
		this.destroyed = true;
		this.pendingDraw = null;
		this.lastDrawing = null;
		this.reconnectObserver?.disconnect();
		this.resizeObserver?.disconnect();
		this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
		this.canvas.width = 0;
		this.canvas.height = 0;
		this.overlay.remove();
	}
});

export const structureView = [
	structureField,
	structurePlugin,
	EditorView.editorAttributes.of({ class: 'cm-structure-view' }),
	extensionStyles(css),
];

export function refreshStructure(view) {
	view.plugin(structurePlugin)?.refresh();
}
