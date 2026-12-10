/**
 * Draw measured structure-view decorations on a canvas.
 *
 * @author Takuto Yanagida
 * @version 2026-12-11
 */

import { createTransparentColorReader } from './appearance.js';

export function drawStructure(canvas, { width, height, charWidth, lineHeight, drawStyle, decorations }, scale) {
	const pixelsWide = Math.round(width * scale), pixelsHigh = Math.round(height * scale);
	if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
	if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
	if (!pixelsWide || !pixelsHigh) return;
	const ctx = canvas.getContext('2d');
	ctx.setTransform(scale, 0, 0, scale, 0, 0);
	ctx.clearRect(0, 0, width, height);

	const padding = Math.min(drawStyle.rangePadding, lineHeight / 4);
	const band = lineHeight - padding * 2;
	const transparentColor = createTransparentColorReader(canvas);
	for (const it of decorations) {
		ctx.fillStyle = it.fill;

		if (it.kind === 'range') {
			drawRange(ctx, it, charWidth, drawStyle, padding, band, transparentColor);
		} else if (it.appearance === 'reference') {
			drawReference(ctx, it, charWidth, lineHeight, drawStyle);
		} else if (it.appearance === 'declaration') {
			drawDeclaration(ctx, it, charWidth, lineHeight, drawStyle);
		}
	}
}

function drawRange(ctx, it, charWidth, drawStyle, padding, band, transparentColor) {
	const { start, end } = it;
	const left   = start.x + drawStyle.spineInset;
	const spine  = Math.max(1, it.spine - drawStyle.spineInset);
	const top    = start.y + padding;
	const bottom = end.y + padding;
	fill(ctx, left, top, spine, bottom - top + band, [band / 2, 0, 0, band / 2]);

	const capWidth       = Math.max(0, charWidth * drawStyle.fadeLength - spine);
	const fadeColor      = transparentColor(it.fill);
	const fillHorizontal = (x, y, width, radii) => {
		if (width <= 0) return;

		const gradient = ctx.createLinearGradient(x, y, x + width, y);
		gradient.addColorStop(0, it.fill);
		gradient.addColorStop(1, fadeColor);
		ctx.fillStyle = gradient;
		fill(ctx, x, y, width, band, radii);
		ctx.fillStyle = it.fill;
	};
	fillHorizontal(left + spine, top, capWidth, [0, 0, 0, 0]);
	if (it.from.line !== it.to.line) {
		fillHorizontal(left + spine, bottom, capWidth, [0, 0, 0, 0]);
	}
	for (const row of it.branchRows) {
		fillHorizontal(
			left + spine,
			row + padding,
			Math.max(1, it.branchWidth - drawStyle.spineInset),
			[0, band / 2, band / 2, 0],
		);
	}
}

function drawReference(ctx, it, charWidth, lineHeight, drawStyle) {
	const { start, end } = it;
	const x = start.x, h = charWidth * drawStyle.tokenHeightScale;
	const y = start.y + (lineHeight - h) / 2;
	ctx.save();
	ctx.shadowColor   = it.stroke;
	ctx.shadowBlur    = drawStyle.referenceShadowBlur;
	ctx.shadowOffsetY = drawStyle.referenceShadowOffsetY;
	fill(ctx, x, y, end.x - x, h, [0, lineHeight * drawStyle.tokenRadiusScale, lineHeight * drawStyle.tokenRadiusScale, 0]);
	ctx.restore();
}

function drawDeclaration(ctx, it, charWidth, lineHeight, drawStyle) {
	const { start, end } = it;
	const x           = start.x - drawStyle.declarationInset;
	const tokenHeight = charWidth * drawStyle.tokenHeightScale;
	const y           = start.y + (lineHeight - tokenHeight) / 2;
	const h           = end.y - start.y + tokenHeight;
	const radius = lineHeight * drawStyle.tokenRadiusScale;

	if (fill(ctx, x, y, end.x - x + drawStyle.declarationWidthPadding, h, [0, radius, radius, 0])) {
		ctx.strokeStyle = it.stroke;
		ctx.lineWidth   = drawStyle.declarationBorderWidth;
		ctx.stroke();
		ctx.lineWidth = charWidth * drawStyle.declarationSideWidthScale;
		ctx.beginPath();
		ctx.moveTo(x - ctx.lineWidth / 2, y - 0.5);
		ctx.lineTo(x - ctx.lineWidth / 2, y + h + 0.5);
		ctx.stroke();
	}
}

function fill(ctx, x, y, width, height, radii) {
	if (width <= 0 || height <= 0) return false;
	ctx.beginPath();
	ctx.roundRect(x, y, width, height, radii);
	ctx.fill();
	return true;
}
