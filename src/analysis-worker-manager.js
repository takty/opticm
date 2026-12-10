/**
 * Share language analysis workers across independent consumers.
 *
 * @author Takuto Yanagida
 * @version 2026-12-11
 */

import { AnalysisClient } from './analysis-client.js';

const LANGUAGES = new Set(['java', 'javascript']);
const entries   = new Map();
const configs   = new Map();

function validateLanguage(codeLanguage) {
	if (!LANGUAGES.has(codeLanguage)) {
		throw new TypeError('codeLanguage must be java or javascript');
	}
}

function normalizeURL(value, name) {
	if (typeof value === 'string') {
		try {
			return new URL(value);
		} catch {
			throw new TypeError(`${name} must be an absolute URL`);
		}
	}
	if (!(value instanceof URL) && Object.prototype.toString.call(value) !== '[object URL]') {
		throw new TypeError(`${name} must be a string or URL`);
	}
	if (typeof value.href !== 'string') throw new TypeError(`${name} must be a string or URL`);
	return new URL(value.href);
}

function copyData(value, name) {
	const type = Object.prototype.toString.call(value);
	if (value instanceof ArrayBuffer || type === '[object ArrayBuffer]') {
		return new Uint8Array(value).slice();
	}
	if ((value instanceof Uint8Array || ArrayBuffer.isView(value)) && type === '[object Uint8Array]') {
		return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
	}
	throw new TypeError(`${name} must be an ArrayBuffer or Uint8Array`);
}

function validateConfiguration(codeLanguage, options) {
	validateLanguage(codeLanguage);
	if (!options || typeof options !== 'object' || Array.isArray(options)) {
		throw new TypeError('options must be an object');
	}

	const allowed = codeLanguage === 'java'
		? new Set(['workerSource', 'workerURL', 'treeSitterWasm', 'treeSitterWasmURL', 'javaWasm', 'javaWasmURL'])
		: new Set(['workerSource', 'workerURL']);
	for (const key of Reflect.ownKeys(options)) {
		if (typeof key !== 'string' || !allowed.has(key)) {
			throw new TypeError(`Unknown analysis configuration: ${String(key)}`);
		}
	}

	const has = key => Object.hasOwn(options, key);
	for (const [data, url] of [
		['workerSource', 'workerURL'],
		...(codeLanguage === 'java' ? [['treeSitterWasm', 'treeSitterWasmURL'], ['javaWasm', 'javaWasmURL']] : []),
	]) {
		if (has(data) && has(url)) {
			throw new TypeError(`${data} and ${url} cannot both be specified`);
		}
	}

	const next = {};
	if (has('workerSource')) {
		if (typeof options.workerSource !== 'string') throw new TypeError('workerSource must be a string');
		next.workerSource = options.workerSource;
	}
	if (has('workerURL')) next.workerURL = normalizeURL(options.workerURL, 'workerURL');
	if (codeLanguage === 'java') {
		for (const [data, url] of [['treeSitterWasm', 'treeSitterWasmURL'], ['javaWasm', 'javaWasmURL']]) {
			if (has(data)) next[data] = copyData(options[data], data);
			if (has(url)) next[url] = normalizeURL(options[url], url);
		}
	}
	return next;
}

export function configureAnalysis(codeLanguage, options) {
	const next = validateConfiguration(codeLanguage, options);
	const entry = entries.get(codeLanguage);
	if (entry?.clients.size) {
		throw new Error(`Cannot configure ${codeLanguage} analysis while it is in use`);
	}
	configs.set(codeLanguage, next);
}

export function resetAnalysisConfiguration(codeLanguage) {
	validateLanguage(codeLanguage);
	const entry = entries.get(codeLanguage);
	if (entry?.clients.size) {
		throw new Error(`Cannot reset ${codeLanguage} analysis while it is in use`);
	}
	configs.delete(codeLanguage);
}

function makeObjectURL(blob, generation) {
	const url = URL.createObjectURL(blob);
	generation.objectURLs.push(url);
	return url;
}

function releaseObjectURLs(generation) {
	for (const url of generation.objectURLs.splice(0)) URL.revokeObjectURL(url);
}

function resolveResources(entry, generation) {
	const options      = configs.get(entry.codeLanguage) || {};
	const java         = entry.codeLanguage === 'java';
	const workerSource = options.workerSource;
	const workerURL    = workerSource === undefined
		? options.workerURL ?? new URL(java ? './analysis-worker-java.min.js' : './analysis-worker.min.js', import.meta.url)
		: makeObjectURL(new Blob([workerSource], { type: 'text/javascript' }), generation);

	if (!java) return { workerURL };
	const treeSitterWasmURL = options.treeSitterWasm === undefined
		? options.treeSitterWasmURL ?? new URL('./web-tree-sitter.wasm', import.meta.url)
		: makeObjectURL(new Blob([options.treeSitterWasm], { type: 'application/wasm' }), generation);
	const javaWasmURL = options.javaWasm === undefined
		? options.javaWasmURL ?? new URL('./tree-sitter-java.wasm', import.meta.url)
		: makeObjectURL(new Blob([options.javaWasm], { type: 'application/wasm' }), generation);
	return { workerURL, treeSitterWasmURL, javaWasmURL };
}

function clearGeneration(entry, generation, error, terminate) {
	if (generation.closed) return;
	generation.closed = true;
	if (entry.generation === generation) entry.generation = null;
	if (terminate && generation.client) generation.client.destroy(error);
	else if (terminate && generation.worker) generation.worker.terminate();
	releaseObjectURLs(generation);
	if (!entry.clients.size && entries.get(entry.codeLanguage) === entry) {
		entries.delete(entry.codeLanguage);
	}
}

function startGeneration(entry) {
	if (entry.generation) return entry.generation;

	const generation = {
		id         : ++entry.nextGeneration,
		worker     : null,
		client     : null,
		objectURLs : [],
		closed     : false,
		initialized: false,
	};
	entry.generation = generation;
	try {
		const resources = resolveResources(entry, generation);
		generation.worker = new Worker(resources.workerURL, { type: 'module' });
		generation.client = new AnalysisClient(generation.worker, error => {
			clearGeneration(entry, generation, error, false);
		});
		generation.ready = generation.client.ready.then(() => {
			if (entry.generation !== generation || generation.closed) {
				throw new Error('Analysis worker generation is no longer available');
			}
			releaseObjectURLs(generation);
			generation.initialized = true;
		}, error => {
			clearGeneration(entry, generation, error, false);
			throw error;
		});
		generation.ready.catch(() => {});
		if (entry.codeLanguage === 'java') {
			generation.worker.postMessage({
				type: 'initialize',
				treeSitterWasmURL: resources.treeSitterWasmURL.href ?? resources.treeSitterWasmURL,
				javaWasmURL: resources.javaWasmURL.href ?? resources.javaWasmURL,
			});
		}
		return generation;
	} catch (error) {
		clearGeneration(entry, generation, error, true);
		throw error;
	}
}

function removeClient(entry, client, reason) {
	if (client.destroyed) return;
	client.destroyed = true;
	client.rejectCancelled(reason);
	entry.generation?.client?.cancelRequests(client, reason);
	entry.clients.delete(client);
	if (entry.clients.size) return;

	if (entries.get(entry.codeLanguage) === entry) entries.delete(entry.codeLanguage);
	if (entry.generation) clearGeneration(entry, entry.generation, reason, true);
}

function watchGeneration(entry, client, generation) {
	client.ready = Promise.race([generation.ready, client.cancelled]).catch(error => {
		if (!client.destroyed) removeClient(entry, client, error);
		throw error;
	});
	client.ready.catch(() => {});
}

function createLogicalClient(entry) {
	let rejectCancelled;
	const cancelled = new Promise((_, reject) => {
		rejectCancelled = reject;
	});
	cancelled.catch(() => {});
	const client = {
		destroyed: false,
		cancelled,
		rejectCancelled,
		ready: null,
		request(text, version, diagnosticLocale) {
			if (client.destroyed) return Promise.reject(new Error('Analysis client destroyed'));
			let current;
			try {
				current = entry.generation ?? startGeneration(entry);
			} catch (error) {
				return Promise.reject(error);
			}
			if (current.initialized) {
				if (client.destroyed) return Promise.reject(new Error('Analysis client destroyed'));
				if (entry.generation !== current || current.closed) {
					return Promise.reject(new Error('Analysis worker is unavailable'));
				}
				return current.client.request(text, version, diagnosticLocale, client);
			}
			return Promise.race([current.ready, cancelled]).then(() => {
				if (client.destroyed) throw new Error('Analysis client destroyed');
				if (entry.generation !== current || current.closed) throw new Error('Analysis worker is unavailable');
				return current.client.request(text, version, diagnosticLocale, client);
			});
		},
		destroy() {
			removeClient(entry, client, new Error('Analysis client destroyed'));
		},
	};
	return client;
}

export function createSharedAnalysisClient(codeLanguage) {
	validateLanguage(codeLanguage);
	let entry = entries.get(codeLanguage);
	if (!entry) {
		entry = { codeLanguage, clients: new Set(), generation: null, nextGeneration: 0 };
		entries.set(codeLanguage, entry);
	}
	const client = createLogicalClient(entry);
	entry.clients.add(client);
	try {
		const generation = startGeneration(entry);
		watchGeneration(entry, client, generation);
		return client;
	} catch (error) {
		removeClient(entry, client, error);
		throw error;
	}
}
