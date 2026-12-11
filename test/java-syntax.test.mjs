/**
 * Verify Java parsing, classifications, diagnostics, and shared analysis output.
 *
 * @author Takuto Yanagida
 * @version 2026-11-28
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Language, Parser } from 'web-tree-sitter';
import { EditorState } from '@codemirror/state';
import { java } from '@codemirror/lang-java';
import { commonAnalysisState, createCommonAnalysis, setCommonAnalysis } from '../src/analysis/common-analysis.js';
import { lezerAnalysis, syntaxAnalysisState } from '../src/analysis/lezer-analysis.js';
import { analyzeJava } from '../src/lang/java/analyzer.js';
import { diagnoseJava } from '../src/lang/java/diagnostics.js';
import { lezerSyntax } from '../src/lang/java/lezer-syntax.js';

await Parser.init();
const parser = new Parser();
parser.setLanguage(await Language.load(fileURLToPath(new URL('../node_modules/tree-sitter-java/tree-sitter-java.wasm', import.meta.url))));

test('Java diagnostics report missing and unexpected syntax at UTF-16 positions', () => {
	const source = 'void main() { String greeting = "\u{1F600}"; int n = ; int m = 1 }';
	const tree = parser.parse(source);
	try {
		const diagnostics = diagnoseJava(tree.rootNode, 'en');
		const unexpected = diagnostics.find(item => item.message === 'Unexpected syntax.');
		assert.equal(unexpected?.severity, 'error');
		assert.equal(unexpected.from.ch, source.indexOf('= ;'));
		const missing = diagnostics.find(item => item.message === 'Expected ";".');
		assert.equal(missing?.severity, 'error');
		assert.deepEqual(missing.from, { line: 0, ch: source.indexOf('1 }') + 1 });
		assert.deepEqual(missing.to, missing.from);
		assert.notEqual(diagnoseJava(tree.rootNode, 'ja')[0].message, diagnostics[0].message);
	} finally {
		tree.delete();
	}
});

test('Java worker distinguishes method definitions from calls', () => {
	const source = 'class A { void method() {} void run() { method(); obj.method(); var f = obj::method; } }';
	const tree = parser.parse(source);
	try {
		const names = analyzeJava(source, tree.rootNode).syntaxHighlights
			.filter(item => item.kind === 'function-definition').map(item => source.slice(item.from, item.to));
		assert.deepEqual(names, ['method', 'run']);
	} finally {
		tree.delete();
	}
});

test('Java array type brackets follow their element type before and after worker analysis', () => {
	const source = '// 😀\nclass A { int[][] numbers; String[] names; int extra[]; boolean[] flags; ' +
		'java.util.List<String[]>[] lists; String result()[] { return names; } ' +
		'void run(int arg[], String[] args) { for (double item[] : items) {} ' +
		'int[] values = new int[2][]; int n = values[0]; } } ' +
		'interface I { int constant[] = {}; } record R(String items[]) {}';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		assert.equal(result.success, true);
		let state = EditorState.create({ doc: source, extensions: [java(), commonAnalysisState, lezerAnalysis(lezerSyntax)] });
		const assertBrackets = ranges => {
			for (const [fragment, kind] of [
				['int[][]', 'keyword'],
				['String[] names', 'type'],
				['int extra[]', 'keyword'],
				['String result()[]', 'type'],
				['int arg[]', 'keyword'],
				['String[] args', 'type'],
				['boolean[] flags', 'keyword'],
				['java.util.List<String[]>[] lists', 'type'],
				['double item[]', 'keyword'],
				['int[] values', 'keyword'],
				['int constant[]', 'keyword'],
				['String items[]', 'type'],
			]) {
				const start = source.indexOf(fragment);
				assert.notEqual(start, -1);
				for (let i = 0; i < fragment.length; i++) {
					if (fragment[i] !== '[' && fragment[i] !== ']') continue;
					assert.ok(
						ranges.some(item => item.from === start + i && item.to === start + i + 1 && item.kind === kind),
						`${fragment}: ${fragment[i]} must use ${kind}`,
					);
				}
			}
			for (const fragment of ['new int[2][]', 'values[0]']) {
				const start = source.indexOf(fragment);
				assert.ok(!ranges.some(item => item.from >= start && item.to <= start + fragment.length &&
					['[', ']'].includes(source.slice(item.from, item.to))), `${fragment} is not a type declaration`);
			}
		};
		assertBrackets(state.field(syntaxAnalysisState).data.syntax);
		state = state.update({ effects: setCommonAnalysis.of({ ...result.commonAnalysis, version: 1 }) }).state;
		assertBrackets(state.field(syntaxAnalysisState).data.syntax);
	} finally {
		tree.delete();
	}
});

test('Java if statements and both forms of switch use distinct structures', () => {
	const conditional = 'if (ready) { tick(); }';
	const statement = 'switch (value) { case 1: tick(); break; default: stop(); }';
	const expression = 'switch (value) { case 1 -> 2; default -> 0; }';
	const source = `class Example { void run() { ${conditional} ${statement} int result = ${expression}; } }`;
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		assert.equal(result.success, true);
		const structures = createCommonAnalysis({ ...result.commonAnalysis, version: 1 }).structures
			.filter(item => item.kind === 'branch' || item.kind === 'branch2');
		assert.deepEqual(structures.map(item => [item.kind, source.slice(item.from, item.to)]), [
			['branch', conditional],
			['branch2', statement],
			['branch2', `int result = ${expression}`],
		]);
	} finally {
		tree.delete();
	}
});

test('Java switch expressions align with their containing declaration or statement', () => {
	const expression = 'switch (mood) {\n\tcase HAPPY -> 1;\n\tdefault -> 0;\n}';
	const cases = [
		[`char punctuation = ${expression};`, 'char punctuation'],
		[`final int value = (${expression});`, 'final int value'],
		[`value = ${expression};`, 'value ='],
		[`return ${expression};`, 'return'],
		[`show(${expression});`, 'show('],
		['switch (mood) { default: break; }', 'switch'],
		['if (ready) switch (mood) { default: break; }', 'switch'],
	];
	for (const [statement, start] of cases) {
		const source = `// 日本語 😀\nclass Example { int run() {\n\t${statement}\n} }`;
		const tree = parser.parse(source);
		try {
			const result = analyzeJava(source, tree.rootNode);
			assert.equal(result.success, true);
			const structures = result.commonAnalysis.structures.filter(item => item.kind === 'branch2');
			assert.equal(structures.length, 1);
			assert.equal(structures[0].from, source.indexOf(start));
			assert.equal(structures[0].to, source.indexOf('}', source.indexOf('switch')) + 1);
		} finally {
			tree.delete();
		}
	}
});

test('Java switch structure alignment stays inside lambda and switch rule boundaries', () => {
	const inner = 'switch (other) { default -> 1; }';
	const source = `class Example {
	int field = switch (mood) { default -> 0; };
	void run() {
		var action = () -> ${inner};
		int value = switch (mood) { default -> ${inner}; };
	}
}`;
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		assert.equal(result.success, true);
		const structures = result.commonAnalysis.structures.filter(item => item.kind === 'branch2');
		assert.deepEqual(structures.map(item => item.from), [
			source.indexOf('int field'),
			source.indexOf(inner),
			source.indexOf('int value'),
			source.lastIndexOf(inner),
		]);
	} finally {
		tree.delete();
	}
});

test('Java else-if chains share one structure and preserve nested if statements', () => {
	const nested = 'if (inner) { tick(); } else { stop(); }';
	const cases = [
		['if (first) { tick(); }', [], []],
		['if (first) { tick(); } else { stop(); }', ['{ stop(); }'], []],
		['if (first) { tick(); } else if (second) { stop(); } else if (third) { reset(); }',
			['if (second)', 'if (third)'], []],
		[`if (first) { ${nested} } else if (second) { stop(); } else if (third) { reset(); } else { finish(); }`,
			['if (second)', 'if (third)', '{ finish(); }'], [nested]],
		[`if (first) { tick(); } else { ${nested} }`, [`{ ${nested} }`], [nested]],
	];
	for (const [chain, branches, nestedStatements] of cases) {
		const source = `// 日本語 😀\nclass Example { void run() { ${chain} } }`;
		const tree = parser.parse(source);
		try {
			const result = analyzeJava(source, tree.rootNode);
			assert.equal(result.success, true);
			const structures = createCommonAnalysis({ ...result.commonAnalysis, version: 1 }).structures
				.filter(item => item.kind === 'branch');
			assert.deepEqual(structures.map(item => source.slice(item.from, item.to)), [chain, ...nestedStatements]);
			assert.deepEqual(structures[0].branches, branches.map(text => source.indexOf(text)));
			for (const structure of structures.slice(1)) {
				assert.deepEqual(structure.branches, [source.indexOf('{ stop(); }')]);
			}
		} finally {
			tree.delete();
		}
	}
});

test('Java while and do-while statements use loop2 structures', () => {
	const source = 'class Example { void run() { for (;;) {} while (ready) { tick(); } do { tick(); } while (ready); } }';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		const loops = createCommonAnalysis({ ...result.commonAnalysis, version: 1 }).structures
			.filter(item => item.kind === 'loop' || item.kind === 'loop2');
		assert.deepEqual(loops.map(item => [item.kind, source.slice(item.from, item.to)]), [
			['loop', 'for (;;) {}'],
			['loop2', 'while (ready) { tick(); }'],
			['loop2', 'do { tick(); } while (ready);'],
		]);
	} finally {
		tree.delete();
	}
});

test('Java exception structures mark each direct clause and include resource-only try statements', () => {
	const resources = 'try (var in = open()) { read(in); }';
	const nested = 'try { read(); } finally { close(); }';
	const outer = 'try { ' + nested + ' } catch (IOException error) { recover(); } ' +
		'catch (RuntimeException error) { report(error); } finally { finish(); }';
	const source = '// 😀\nclass Example { void run() { ' + resources + ' ' + outer + ' } }';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		assert.equal(result.success, true);
		const ranges = createCommonAnalysis({ ...result.commonAnalysis, version: 1 }).structures
			.filter(item => item.kind === 'exception');
		assert.deepEqual(ranges.map(item => [source.slice(item.from, item.to), item.branches]), [
			[resources, []],
			[outer, [source.indexOf('catch'), source.lastIndexOf('catch'), source.lastIndexOf('finally')]],
			[nested, [source.indexOf('finally')]],
		]);
	} finally {
		tree.delete();
	}
});

test('Java worker distinguishes class declarations from class references', () => {
	const source = 'class Example {} class Other extends Example { Example field; }';
	const tree = parser.parse(source);
	try {
		const names = analyzeJava(source, tree.rootNode).syntaxHighlights
			.filter(item => item.kind === 'class-definition').map(item => source.slice(item.from, item.to));
		assert.deepEqual(names, ['Example', 'Other']);
	} finally {
		tree.delete();
	}
});

test('Java worker marks interface, enum and record names but not type references', () => {
	const source = 'interface Contract {} enum Kind { ONE } record Point(int x) {} class Use { Contract c; Kind k; Point p; }';
	const tree = parser.parse(source);
	try {
		const names = analyzeJava(source, tree.rootNode).syntaxHighlights
			.filter(item => item.kind === 'class-definition').map(item => source.slice(item.from, item.to));
		assert.deepEqual(names, ['Contract', 'Kind', 'Point', 'Use']);
	} finally {
		tree.delete();
	}
});

test('Java enum constants are definitions in worker analysis', () => {
	const source = 'enum Kind { ONE, TWO } class Example { Kind value = Kind.ONE; }';
	const tree = parser.parse(source);
	try {
		const definitions = analyzeJava(source, tree.rootNode).commonAnalysis.references
			.filter(item => item.role === 'definition').map(item => source.slice(item.from, item.to));
		assert.deepEqual(definitions, ['ONE', 'TWO', 'value']);
	} finally {
		tree.delete();
	}
});

test('Java instanceof pattern name is a definition, not a reference', () => {
	const source = 'class Example { void run(Object value) { if (value instanceof String text) use(text); boolean test = value instanceof String; } }';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		const from = source.indexOf('text)');
		assert.ok(result.commonAnalysis.references.some(item => item.from === from && item.to === from + 4 && item.role === 'definition'));
		assert.ok(result.syntaxHighlights.some(item => item.from === from && item.to === from + 4 && item.kind === 'definition'));
		assert.ok(!result.commonAnalysis.references.some(item => item.from === from && item.role === 'reference'));
		const operand = source.indexOf('value instanceof');
		assert.ok(result.commonAnalysis.references.some(item => item.from === operand && item.role === 'reference'));
	} finally {
		tree.delete();
	}
});

test('Java diagnostics warn for unbraced control bodies and allow else-if chains', () => {
	const source = 'void main() { if (ready) start(); else if (done) { stop(); } else reset();\n' +
		'for (int i = 0; i < 1; i++) tick(); for (var x : xs) tick(x); while (ready); do tick(); while (ready); }';
	const tree = parser.parse(source);
	try {
		const diagnostics = diagnoseJava(tree.rootNode, 'en');
		const lines = source.split('\n');
		assert.ok(diagnostics.every(item => item.severity === 'warning'));
		assert.deepEqual(
			diagnostics.map(({ from, to }) => lines[from.line].slice(from.ch, to.ch)),
			['start();', 'reset();', 'tick();', 'tick(x);', ';', 'tick();'],
		);
	} finally {
		tree.delete();
	}
});

test('Java highlights lexical variable references without confusing declarations or member names', () => {
	const source = [
		'// 日本語 😀',
		'class Example {',
		'  int field;',
		'  void run(int arg, String... args) {',
		'    final int value = arg;',
		'    use(value, arg, args);',
		'    this.value = value;',
		'    { int nested = value; use(nested); }',
		'    use(nested);',
		'    for (int i = 0; i < 2; i++) use(i);',
		'    use(i);',
		'    for (String item : item) use(item);',
		'    use(item);',
		'    list.forEach(v -> use(v));',
		'    use(v);',
		'    int[] numbers = new int[value];',
		'    boolean valid = args instanceof Object;',
		'    Runnable action = args::toString;',
		'    try (var resource = acquire()) { use(resource); } catch (Exception ex) { use(ex); use(resource); }',
		'    use(ex);',
		'  }',
		'}',
	].join('\n');
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		assert.equal(result.success, true);
		const common = createCommonAnalysis({ ...result.commonAnalysis, version: 7 });
		assert.equal(common.version, 7);
		assert.equal(common.sourceLength, source.length);
		assert.ok(common.structures.some(item => item.kind === 'loop'));
		assert.ok(common.declarations.some(item =>
			item.from === source.indexOf('value = arg') && item.mutability === 'immutable'));
		assert.ok(common.sections.some(item => item.from === source.indexOf('  void run')));
		const localOffsets = new Set(result.syntaxHighlights
			.filter(item => item.kind === 'local-reference').map(item => item.from));
		const offset = (fragment, name) => source.indexOf(fragment) + fragment.indexOf(name);
		for (const [fragment, name] of [
			['value = arg', 'arg'],
			['use(value, arg, args)', 'value'],
			['use(value, arg, args)', 'arg'],
			['arg, args)', 'args'],
			['this.value = value', '= value'],
			['nested = value', 'value'],
			['use(nested); }', 'nested'],
			['i < 2', 'i'],
			['i++', 'i'],
			['use(i);', 'i'],
			['use(item);', 'item'],
			['use(v));', 'v'],
			['int[value]', 'value'],
			['args instanceof', 'args'],
			['args::toString', 'args'],
			['use(resource); }', 'resource'],
			['use(ex); use', 'ex'],
		]) {
			const index = offset(fragment, name) + (name === '= value' ? 2 : 0);
			assert.ok(localOffsets.has(index), `expected local reference at ${fragment}: ${name}`);
		}
		for (const [fragment, name] of [
			['int value = arg', 'value'],
			['this.value = value', 'value'],
			['    use(nested);', 'nested'],
			['    use(i);', 'i'],
			[': item)', 'item'],
			['    use(item);', 'item'],
			['    use(v);', 'v'],
		]) {
			assert.ok(!localOffsets.has(offset(fragment, name)), `unexpected local reference at ${fragment}: ${name}`);
		}
		assert.ok(!localOffsets.has(offset('use(ex); use(resource);', 'resource')));
		assert.ok(!localOffsets.has(offset('    use(ex);', 'ex')));
		const referenceOffsets = new Set(result.syntaxHighlights
			.filter(item => item.kind === 'variable-reference').map(item => item.from));
		assert.ok(referenceOffsets.has(offset('use(value, arg, args)', 'value')));
		assert.ok(referenceOffsets.has(offset('    use(nested);', 'nested')));
		assert.ok(!referenceOffsets.has(offset('int value = arg', 'value')));
		assert.ok(!referenceOffsets.has(offset('this.value = value', 'value')));
		assert.ok(!referenceOffsets.has(offset('use(value, arg, args)', 'use')));
		assert.ok(!referenceOffsets.has(offset('args::toString', 'toString')));
		const { declarations } = result.commonAnalysis;
		assert.equal(declarations.length, 9);
		assert.ok(declarations.some(item =>
			item.from === offset('final int value = arg', 'value') && item.mutability === 'immutable'));
	} finally {
		tree.delete();
	}
});

test('Java classifies definitions, literals and operators separately from references and type punctuation', () => {
	const source = 'class Demo<T> { void run(String arg) { int count = 10; boolean flag = true; Object other = null; if (count > 0) { use(arg); } } }';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		assert.equal(result.success, true);
		const kinds = (text, start = 0) => {
			const from = source.indexOf(text, start);
			assert.notEqual(from, -1);
			return result.syntaxHighlights.filter(item => item.from === from && item.to === from + text.length)
				.map(item => item.kind);
		};
		for (const text of ['run', 'arg', 'count', 'flag', 'other']) {
			assert.ok(kinds(text).includes('definition'), `${text} must be a definition`);
		}
		assert.ok(!kinds('count', source.indexOf('if')).includes('definition'));
		assert.ok(!kinds('use').includes('definition'));
		for (const text of ['true', 'null', '10']) {
			assert.ok(kinds(text).includes('literal'), `${text} must be a literal`);
		}
		assert.ok(kinds('0', source.indexOf('if')).includes('literal'));
		assert.ok(kinds('>').includes('operator') === false);
		assert.ok(kinds('>', source.indexOf('if')).includes('operator'));
		assert.ok(kinds('=').includes('operator'));
	} finally {
		tree.delete();
	}
});

test('Java emits matching structure ranges for classes, interfaces, records, and enums', () => {
	const source = 'class Outer {\n  void run() {\n    class Inner {}\n  }\n}\n' +
		'interface Contract {}\nrecord Point(int x) {}\nenum Mode { ON }\n';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		assert.equal(result.success, true);
		const { structures } = result.commonAnalysis;
		const types = structures.filter(item => item.kind === 'class');
		assert.deepEqual(types.map(item => source.slice(item.from, item.to)), [
			'class Outer {\n  void run() {\n    class Inner {}\n  }\n}',
			'class Inner {}',
			'interface Contract {}',
			'record Point(int x) {}',
			'enum Mode { ON }',
		]);
		assert.deepEqual(result.sectionStarts, [1]);
		assert.deepEqual(structures.map(item => item.kind), ['class', 'function', 'class', 'class', 'class', 'class']);
	} finally {
		tree.delete();
	}
});

test('Java analysis retains bounded partial data for incomplete source', () => {
	const source = 'class Incomplete { void run( { int value = }';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode);
		const common = createCommonAnalysis({ ...result.commonAnalysis, version: 8 });
		assert.equal(common.complete, false);
		assert.equal(common.sourceLength, source.length);
		assert.ok(common.syntax.every(item => item.from >= 0 && item.to <= source.length));
		assert.ok(common.structures.every(item => item.from >= 0 && item.to <= source.length));
	} finally {
		tree.delete();
	}
});

test('Java recovers structure and sections around invalid placeholder lines', () => {
	const source = `class Person {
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
	for (const [text, section] of [[source, 6], ['// 😀\r\n' + source.replaceAll('\n', '\r\n'), 7]]) {
		const tree = parser.parse(text);
		try {
			const before = analyzeJava(text, tree.rootNode);
			const diagnostics = diagnoseJava(tree.rootNode, 'en', parser, text);
			const result = analyzeJava(text, tree.rootNode, parser);
			const start = text.indexOf('Person(String');
			const end = text.indexOf('\t}', start) + '\t}'.length;
			assert.equal(result.success, false);
			assert.equal(result.commonAnalysis.complete, false);
			assert.deepEqual(result.commonAnalysis.structures.filter(item => item.kind === 'function'), [
				{ kind: 'function', from: start, to: end, branches: [] },
			]);
			assert.deepEqual(result.sectionStarts, [section]);
			assert.deepEqual(result.commonAnalysis.sections, [{ kind: 'function', from: start - 1 }]);
			assert.deepEqual(result.commonAnalysis.syntax, before.commonAnalysis.syntax);
			assert.deepEqual(result.commonAnalysis.declarations, before.commonAnalysis.declarations);
			assert.deepEqual(result.commonAnalysis.references, before.commonAnalysis.references);
			assert.deepEqual(diagnoseJava(tree.rootNode, 'en', parser, text), diagnostics);
			assert.ok(diagnostics.length);
		} finally {
			tree.delete();
		}
	}
});

test('Java recovery preserves valid Unicode and unambiguous structures on mixed lines', () => {
	const source = 'class 日本語 {\r\n' +
		' String text = "┏😀┃"; // ┗\r\n' +
		' ┃ void 処理() { if (true) {} }\r\n' +
		' void other() { int value = ; while (true) {} }\r\n' +
		'}';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode, parser);
		assert.equal(result.success, false);
		const structures = result.commonAnalysis.structures;
		for (const text of ['void 処理() { if (true) {} }', 'void other() { int value = ; while (true) {} }',
			'if (true) {}', 'while (true) {}']) {
			assert.ok(structures.some(item => source.slice(item.from, item.to) === text), text);
		}
		assert.equal(source.slice(result.commonAnalysis.sections[0].from).startsWith(' ┃ void'), true);
		assert.ok(result.commonAnalysis.syntax.some(item => source.slice(item.from, item.to) === '"┏😀┃"'));
	} finally {
		tree.delete();
	}
});

test('Java hides an unreliable declaration header but retains unrelated structures', () => {
	const source = 'class Person {\n' +
		' ┃ 名前 を宣言\n' +
		' Person(int x, ) {\n' +
		' }\n' +
		' void other() { if (true) {} }\n' +
		'}';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode, parser);
		assert.ok(!result.commonAnalysis.structures.some(item =>
			item.kind === 'function' && source.slice(item.from, item.to).includes('Person(int')));
		assert.deepEqual(result.commonAnalysis.structures.filter(item => item.kind === 'function')
			.map(item => source.slice(item.from, item.to)), ['void other() { if (true) {} }']);
		assert.deepEqual(result.commonAnalysis.sections.map(item => source.slice(item.from).split('\n')[0]), [
			' void other() { if (true) {} }',
		]);
	} finally {
		tree.delete();
	}
});

test('Java does not infer a constructor from an ambiguous isolated error line', () => {
	const source = 'class Person {\n ┃ Widget stray\n Person() {}\n void other() {}\n}';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode, parser);
		assert.deepEqual(result.commonAnalysis.structures.filter(item => item.kind === 'function')
			.map(item => source.slice(item.from, item.to)), ['void other() {}']);
		assert.deepEqual(result.sectionStarts, [3]);
	} finally {
		tree.delete();
	}
});

test('Java recovers an ordinary method after invalid placeholder lines', () => {
	const declaration = 'String run() { return null; }';
	const source = `class Example {
 ┏━━━━━━
 ┃ 名前 そのほか
 ┗━━━━━━
 ${declaration}
}`;
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode, parser);
		assert.deepEqual(result.commonAnalysis.structures.filter(item => item.kind === 'function')
			.map(item => source.slice(item.from, item.to)), [declaration]);
		assert.deepEqual(result.sectionStarts, [4]);
	} finally {
		tree.delete();
	}
});

test('Java recovery retains independent control structures and source offsets', () => {
	const source = [
		'// 😀',
		'class Example {',
		' ┏━━━━━━━━',
		' ┃ 説明',
		' ┗━━━━━━━━',
		' void run(int x) {',
		'  if (x > 0) { x--; } else if (x < 0) { x++; }',
		'  for (int i = 0; i < x; i++) {}',
		'  while (x > 0) { x--; }',
		'  try { x++; } catch (Exception e) { x--; }',
		'  int n = switch (x) { default -> 0; };',
		'  Runnable task = () -> { };',
		' }',
		'}',
	].join('\r\n');
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode, parser);
		assert.equal(result.success, false);
		for (const text of [
			'void run(int x) {',
			'if (x > 0)',
			'for (int i = 0;',
			'while (x > 0)',
			'try { x++; }',
			'int n = switch (x)',
			'() -> { }',
		]) {
			const start = source.indexOf(text);
			assert.ok(result.commonAnalysis.structures.some(item => item.from === start), text);
		}
		const branch = result.commonAnalysis.structures.find(item => item.kind === 'branch');
		assert.deepEqual(branch.branches, [source.indexOf('if (x < 0)')]);
		const exception = result.commonAnalysis.structures.find(item => item.kind === 'exception');
		assert.deepEqual(exception.branches, [source.indexOf('catch')]);
	} finally {
		tree.delete();
	}
});

test('Java recovery preserves valid declarations and suppresses missing closing boundaries', () => {
	for (const source of [
		'class Person {\n @Deprecated\n public\n Person(int x) {}\n int Person() { return 1; }\n}',
		'class 日本語 { String text = "┏😀┃"; void 処理() {} }',
	]) {
		const tree = parser.parse(source);
		try {
			assert.equal(tree.rootNode.hasError, false);
			assert.deepEqual(analyzeJava(source, tree.rootNode, parser), analyzeJava(source, tree.rootNode));
		} finally {
			tree.delete();
		}
	}

	const source = 'class Person {\n ┃ 名前 を宣言\n Person(int x) {\n';
	const tree = parser.parse(source);
	try {
		const result = analyzeJava(source, tree.rootNode, parser);
		assert.ok(!result.commonAnalysis.structures.some(item => item.kind === 'function'));
		assert.deepEqual(result.commonAnalysis.sections, []);
	} finally {
		tree.delete();
	}
});
