/**
 * Convert JavaScript analysis results and binding ranges into shared snapshots.
 *
 * @author Takuto Yanagida
 * @version 2026-11-28
 */

export function buildCommonAnalysis(analysis, source, nodes, references) {
	const lineStarts = [0];
	for (let index = 0; index < source.length; index++) {
		const char = source.charCodeAt(index);
		if (char === 13 && source.charCodeAt(index + 1) === 10) index++;
		if (char === 10 || char === 13 || char === 0x2028 || char === 0x2029) lineStarts.push(index + 1);
	}
	const sts = [];
	const addStructures = (ranges, kind) => {
		for (const [from, to, ...bras] of ranges) {
			if (from < to) sts.push({ kind, from, to, branches: bras });
		}
	};
	addStructures(nodes.fnLocs, 'function');
	addStructures(nodes.classLocs, 'class');
	addStructures(nodes.ifLocs, 'branch');
	addStructures(nodes.switchLocs, 'branch2');
	addStructures(nodes.forLocs, 'loop');
	addStructures(nodes.whileLocs, 'loop2');
	addStructures(nodes.tryLocs, 'exception');

	const decls = [];
	for (const [sourceKind, ranges] of [
		['var', nodes.varLocs],
		['let', nodes.letLocs],
		['const', nodes.constLocs],
	]) {
		for (const [from, to] of ranges) {
			if (from >= to) continue;
			decls.push({
				kind: 'variable',
				from,
				to,
				mutability: sourceKind === 'const' ? 'immutable' : 'mutable',
				scope: sourceKind === 'var' ? 'function' : 'lexical',
			});
		}
	}
	const sects = [...new Set(analysis.fnStarts)]
		.map(line => ({ kind: 'function', from: lineStarts[line] }))
		.filter(({ from }) => from < source.length)
		.sort((a, b) => a.from - b.from);
	return {
		sourceLength  : source.length,
		complete      : analysis.success,
		structures: sts,
		declarations  : decls,
		syntax        : [...nodes.propertyDefinitions, ...nodes.shorthandProperties],
		syntaxComplete: false,
		references,
		sections      : sects,
	};
}
