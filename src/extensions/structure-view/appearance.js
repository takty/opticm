/**
 * Read structure-view appearance values and create transparent colors.
 *
 * @author Takuto Yanagida
 * @version 2026-12-11
 */

export function createAppearanceReader(styles) {
	const values = new Map();
	const getValue = name => {
		if (!values.has(name)) values.set(name, styles.getPropertyValue(name).trim());
		return values.get(name);
	};
	const resolveColor = value => {
		const match = /^var\(\s*(--[\w-]+)\s*,\s*(.+)\)$/.exec(value);
		return match ? getValue(match[1]) || match[2] : value;
	};
	const readValue = name => getValue(name) || getValue(name.replace('--opticm-', '--opticm-default-'));
	const readNumber = name => {
		const value = readValue(name);
		const number = Number(value);
		if (!value || !Number.isFinite(number)) {
			throw new TypeError(`CSS custom property ${name} must be a finite number`);
		}
		return number;
	};
	return {
		color : name => resolveColor(readValue(name)),
		number: readNumber,
		resolveColor,
	};
}

export function readDrawStyle(appearance) {
	return {
		rangePadding             : appearance.number('--opticm-structure-range-padding'),
		spineInset               : appearance.number('--opticm-structure-spine-inset'),
		fadeLength               : appearance.number('--opticm-structure-fade-length'),
		referenceShadowBlur      : appearance.number('--opticm-structure-reference-shadow-blur'),
		referenceShadowOffsetY   : appearance.number('--opticm-structure-reference-shadow-offset-y'),
		tokenHeightScale         : appearance.number('--opticm-structure-token-height-scale'),
		tokenRadiusScale         : appearance.number('--opticm-structure-token-radius-scale'),
		declarationInset         : appearance.number('--opticm-structure-declaration-padding-left'),
		declarationWidthPadding  : appearance.number('--opticm-structure-declaration-padding-right'),
		declarationBorderWidth   : appearance.number('--opticm-structure-declaration-border-width'),
		declarationSideWidthScale: appearance.number('--opticm-structure-declaration-side-width-scale'),
	};
}

export function createTransparentColorReader(canvas) {
	let colorContext;
	const colors = new Map();
	return color => {
		if (colors.has(color)) return colors.get(color);
		if (!colorContext) {
			const colorCanvas = canvas.ownerDocument.createElement('canvas');
			colorCanvas.width = colorCanvas.height = 1;
			colorContext = colorCanvas.getContext('2d', { willReadFrequently: true });
		}
		colorContext.clearRect(0, 0, 1, 1);
		colorContext.fillStyle = color;
		colorContext.fillRect(0, 0, 1, 1);
		const [red, green, blue] = colorContext.getImageData(0, 0, 1, 1).data;
		const transparent = `rgba(${red}, ${green}, ${blue}, 0)`;
		colors.set(color, transparent);
		return transparent;
	};
}
