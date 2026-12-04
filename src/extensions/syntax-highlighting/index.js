/**
 * Render configurable syntax and semantic highlights from shared or supplied ranges.
 *
 * @author Takuto Yanagida
 * @version 2026-11-28
 */

import { Facet, RangeSet, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';
import { syntaxAnalysisState } from '../../analysis/lezer-analysis.js';
import { commonAnalysisState } from '../../analysis/common-analysis.js';
import { extensionStyles } from '../styles.js';
import css from './style.css';

const syntaxKinds = new Set([
	'comment',
	'keyword',
	'operator',
	'type',
	'class-definition',
	'function',
	'function-definition',
	'variable',
	'literal',
	'property',
]);
const semanticKinds = new Set([
	'definition',
	'field-definition',
	'property-definition',
	'local-variable',
	'local-reference',
	'variable-reference',
]);
const allKinds = new Set([...syntaxKinds, ...semanticKinds]);

export const setSyntaxHighlights = StateEffect.define();
const sourceFacet = Facet.define({ combine: sources => sources.at(-1) ?? null });
const displayOptions = Facet.define({ combine: values => values.at(-1) ?? { syntax: true, semantic: true } });

export function syntaxHighlightingOptions(options) {
	if (!options || typeof options.syntax !== 'boolean' || typeof options.semantic !== 'boolean') {
		throw new TypeError('Syntax highlighting options must specify syntax and semantic');
	}
	return displayOptions.of(options);
}

function activeRanges(ranges, options) {
	return ranges.filter(({ kind }) =>
		(options.syntax && syntaxKinds.has(kind)) || (options.semantic && semanticKinds.has(kind)));
}

function commonRanges(analysis, options) {
	const ranges = analysis.syntax.filter(({ kind }) => kind === 'local-variable' || kind === 'field-definition' || kind === 'property-definition');
	const shorthand = new Set(analysis.syntax.filter(({ kind }) => kind === 'destructuring-shorthand')
		.map(({ from, to }) => `${from}:${to}`));
	if (options.syntax) {
		ranges.push(...analysis.syntax.filter(({ kind }) => syntaxKinds.has(kind)));
	}
	if (options.semantic) {
		for (const { from, to, role, scope } of analysis.references) {
			if (role === 'definition') {
				if (!shorthand.has(`${from}:${to}`)) ranges.push({ from, to, kind: 'definition' });
			} else {
				ranges.push({ from, to, kind: 'variable-reference' });
				if (scope === 'local') {
					ranges.push({ from, to, kind: 'local-reference' });
				}
			}
		}
	}
	return activeRanges(ranges, options);
}

function decorationsFor(ranges, doc, options) {
	return Decoration.set(activeRanges(ranges, options).map(({ from, to, kind }) => {
		if (
			!Number.isInteger(from) ||
			!Number.isInteger(to) ||
			from < 0 ||
			from >= to ||
			to > doc.length ||
			!allKinds.has(kind)
		) {
			throw new RangeError('Invalid syntax highlight range');
		}
		return Decoration.mark({ class: `cm-syntax-${kind}` }).range(from, to);
	}), true);
}

const syntaxHighlights = StateField.define({
	create: () => ({ decorations: Decoration.none, current: false, explicit: false, ranges: [] }),
	update(val, trans) {
		if (trans.isUserEvent('load')) {
			val = { decorations: Decoration.none, current: false, explicit: false, ranges: [] };
		} else if (trans.docChanged) {
			const retain = trans.state.facet(sourceFacet)?.retainOnEdit;
			val = {
				decorations: retain ? val.decorations.map(trans.changes) : Decoration.none,
				current    : false,
				explicit   : false,
				ranges     : retain ? val.ranges.map(range => ({
					...range,
					from: trans.changes.mapPos(range.from, 1),
					to  : trans.changes.mapPos(range.to, -1),
				})).filter(range => range.from < range.to) : [],
			};
		}
		const sharedSyntax  = trans.state.field(syntaxAnalysisState, false);
		const common        = sharedSyntax ? null : trans.state.field(commonAnalysisState, false);
		const commonChanged = !sharedSyntax && trans.startState.field(commonAnalysisState, false) !== common;
		const options       = trans.state.facet(displayOptions);
		if (commonChanged) {
			const ranges = common ? commonRanges(common, options) : [];
			val = {
				decorations: decorationsFor(ranges, trans.newDoc, options),
				current    : !!common && !common.stale,
				explicit   : false,
				ranges,
			};
		} else if (trans.startState.facet(displayOptions) !== options) {
			const ranges = common && !val.explicit ? commonRanges(common, options) : val.ranges;
			val = {
				decorations: decorationsFor(ranges, trans.newDoc, options),
				current    : val.explicit ? val.current : val.current && !!common && !common.stale,
				explicit   : val.explicit,
				ranges,
			};
		}
		for (const e of trans.effects) {
			if (!e.is(setSyntaxHighlights)) continue;
			const ranges = e.value;
			val = {
				decorations: decorationsFor(ranges, trans.newDoc, options),
				current    : ranges.length > 0,
				explicit   : true,
				ranges     : ranges.slice(),
			};
		}
		return val;
	},
});

export function syntaxHighlightingSource(analyze, needsRefresh = () => false, { retainOnEdit = false, reconcileComments = null } = {}) {
	return sourceFacet.of({ analyze, needsRefresh, retainOnEdit, reconcileComments });
}

function reconcileRetainedComments(decorations, ranges, doc, parsedTo) {
	if (!Number.isInteger(parsedTo) || parsedTo < 0 || parsedTo > doc.length) {
		throw new RangeError('Invalid parsed syntax extent');
	}
	const comments = [];
	for (const range of ranges.filter(range => range.kind === 'comment' && range.from < parsedTo)
		.sort((a, b) => a.from - b.from)) {
		const prev = comments.at(-1), to = Math.min(range.to, parsedTo);
		if (prev && range.from <= prev.to) {
			prev.to = Math.max(prev.to, to);
		} else {
			comments.push({ from: range.from, to });
		}
	}
	const retained = [];
	decorations.between(0, doc.length, (from, to, decoration) => {
		let low = 0, high = comments.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (comments[middle].to <= from) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}
		if (decoration.spec.class === 'cm-syntax-comment') {
			for (let i = low; i < comments.length && comments[i].from < to; i++) {
				const comment = comments[i];
				const start = Math.max(from, comment.from), end = Math.min(to, comment.to, parsedTo);
				if (start < end) {
					retained.push(decoration.range(start, end));
				}
			}
			if (to > parsedTo) {
				retained.push(decoration.range(Math.max(from, parsedTo), to));
			}
		} else {
			let start = from;
			for (let i = low; i < comments.length && comments[i].from < to; i++) {
				const comment = comments[i];
				if (comment.to <= start) continue;
				if (comment.from > start) {
					retained.push(decoration.range(start, comment.from));
				}
				start = Math.max(start, comment.to);
				if (start >= to) break;
			}
			if (start < to) {
				retained.push(decoration.range(start, to));
			}
		}
	});
	return Decoration.set(retained, true);
}

function sourceDecorations(state, src) {
	const supplied = state.field(syntaxHighlights);
	const common   = state.field(commonAnalysisState, false);
	const options  = state.facet(displayOptions);
	if (supplied.explicit) return supplied.decorations;

	const sharedSyntax = state.field(syntaxAnalysisState, false);
	if (sharedSyntax) {
		return decorationsFor(commonRanges(sharedSyntax.data, options), state.doc, options);
	}
	if (common && !common.stale) {
		return supplied.current ? supplied.decorations : decorationsFor(commonRanges(common, options), state.doc, options);
	}
	if (!src || (src.retainOnEdit && supplied.current)) {
		return supplied.decorations;
	}
	const ranges = src.analyze(state);
	if (!src.retainOnEdit) {
		return decorationsFor(ranges, state.doc, options);
	}
	const retained = src.reconcileComments
		? reconcileRetainedComments(supplied.decorations, activeRanges(ranges, options), state.doc, src.reconcileComments(state))
		: supplied.decorations;
	const uncovered = [];
	for (const range of activeRanges(ranges, options)) {
		let from = range.from;
		retained.between(range.from, range.to, (start, end) => {
			if (start > from) {
				uncovered.push({ ...range, from, to: Math.min(start, range.to) });
			}
			from = Math.max(from, end);
		});
		if (from < range.to) {
			uncovered.push({ ...range, from, to: range.to });
		}
	}
	return RangeSet.join([retained, decorationsFor(uncovered, state.doc, options)]);
}

const sourceHighlights = ViewPlugin.fromClass(class {
	constructor(view) {
		const src = view.state.facet(sourceFacet);
		this.decorations = sourceDecorations(view.state, src);
	}

	update(update) {
		const src = update.state.facet(sourceFacet);
		if (
			src !== update.startState.facet(sourceFacet) ||
			update.docChanged ||
			src?.needsRefresh(update) ||
			update.startState.field(syntaxHighlights) !== update.state.field(syntaxHighlights) ||
			update.startState.field(syntaxAnalysisState, false) !== update.state.field(syntaxAnalysisState, false)
		) {
			this.decorations = sourceDecorations(update.state, src);
		}
	}
}, { decorations: plugin => plugin.decorations });

export const syntaxHighlightingExtension = [
	syntaxHighlights,
	sourceHighlights,
	EditorView.editorAttributes.of({ class: 'cm-syntax-highlighting' }),
	extensionStyles(css),
];
