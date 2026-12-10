/**
 * Convert common analysis results into structure-view decorations.
 *
 * @author Takuto Yanagida
 * @version 2026-12-11
 */

export function commonDecorations(analysis, doc, options, appearance) {
	const colors = new Map();
	const color = kind => {
		if (!colors.has(kind)) colors.set(kind, appearance.color(`--opticm-structure-${kind}-fill`));
		return colors.get(kind);
	};
	const tokenColors = new Map();
	const tokenColor = kind => {
		if (!tokenColors.has(kind)) {
			tokenColors.set(kind, [
				appearance.color(`--opticm-structure-${kind}-fill`),
				appearance.color(`--opticm-structure-${kind}-stroke`),
			]);
		}
		return tokenColors.get(kind);
	};
	const position = offset => {
		const line = doc.lineAt(offset);
		return { line: line.number - 1, ch: offset - line.from };
	};
	const decorations = [];
	if (options.structures) {
		for (const it of analysis.structures) {
			decorations.push({
				kind       : 'range',
				from       : position(it.from),
				to         : position(it.to),
				fill       : color(it.kind),
				spineChars : 3,
				branchChars: 4,
				branches   : it.branches.map(position),
			});
		}
	}
	if (options.declarations) {
		for (const it of analysis.declarations) {
			const kind = it.scope === 'function'
				? 'declaration-var'
				: it.mutability === 'immutable' ? 'declaration-immutable' : 'declaration-mutable';
			const colors = tokenColor(kind);
			decorations.push({
				kind      : 'token',
				appearance: 'declaration',
				from      : position(it.from),
				to        : position(it.to),
				fill      : colors[0],
				stroke    : colors[1],
			});
		}
	}
	if (options.references) {
		let colors;
		for (const it of analysis.references) {
			if (it.role !== 'reference') continue;
			colors ??= tokenColor('reference');
			decorations.push({
				kind      : 'token',
				appearance: 'reference',
				from      : position(it.from),
				to        : position(it.to),
				fill      : colors[0],
				stroke    : colors[1],
			});
		}
	}
	return decorations;
}
