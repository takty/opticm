/**
 * Map document positions to structure-view canvas coordinates.
 *
 * @author Takuto Yanagida
 * @version 2026-12-11
 */

import { countColumn } from '@codemirror/state';

export function createCoordinateMapper(view, { frame, left, lineStart }) {
	const { doc, tabSize } = view.state;
	const coordinates = new Map();
	return (pos, side = 1) => {
		const line     = doc.line(Math.max(1, Math.min(doc.lines, pos.line + 1)));
		const offset   = line.from + Math.max(0, Math.min(line.length, pos.ch ?? 0));
		const key      = `${offset}:${side}`;
		if (coordinates.has(key)) return coordinates.get(key);
		const measured = view.coordsAtPos(offset, side);
		const block    = view.lineBlockAt(offset);
		const lineTop  = view.documentTop + block.top - frame.top;
		if (measured) {
			const glyphTop = (measured.top + measured.bottom - view.defaultLineHeight) / 2 - frame.top;
			const row      = Math.max(0, Math.round((glyphTop - lineTop) / view.defaultLineHeight));
			const result = {
				x: measured.left - left,
				y: lineTop + row * view.defaultLineHeight
			};
			coordinates.set(key, result);
			return result;
		}
		const columns = countColumn(doc.sliceString(block.from, offset), tabSize);
		const result = {
			x: lineStart - left + columns * view.defaultCharacterWidth,
			y: lineTop
		};
		coordinates.set(key, result);
		return result;
	};
}

export function measureDecorations(src, coords, resolveColor) {
	return src.map(item => {
		const start = coords(item.from);
		const end   = coords(item.to, -1);
		const fill  = resolveColor(item.fill);
		if (item.kind === 'token') {
			return { ...item, fill, stroke: resolveColor(item.stroke), start, end };
		}
		return {
			...item,
			fill,
			start,
			end,
			spine      : coords({ ...item.from, ch: item.from.ch + item.spineChars + 1 }, -1).x - start.x - item.spineChars,
			branchWidth: coords({ ...item.from, ch: item.from.ch + item.branchChars + 1 }, -1).x - start.x - item.branchChars,
			branchRows : item.branches.map(branch => coords(branch).y),
		};
	});
}
