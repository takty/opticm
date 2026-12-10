/**
 * Create language analysis workers and expose standalone analysis sessions.
 *
 * @author Takuto Yanagida
 * @version 2026-12-10
 */

import { createSharedAnalysisClient, configureAnalysis, resetAnalysisConfiguration } from './analysis-worker-manager.js';
import { createCommonAnalysis } from './analysis/common-analysis.js';

export { configureAnalysis, resetAnalysisConfiguration };

export function createAnalysisClient(codeLanguage) {
	return createSharedAnalysisClient(codeLanguage);
}

export async function createAnalyzer(options = {}) {
	if (!options || typeof options !== 'object' || Array.isArray(options)) {
		throw new TypeError('options must be an object');
	}
	for (const key of Reflect.ownKeys(options)) {
		if (key !== 'codeLanguage' && key !== 'signal') {
			throw new TypeError(`Unknown analyzer option: ${String(key)}`);
		}
	}
	const { codeLanguage = 'javascript', signal } = options;
	if (signal !== undefined && (
		typeof signal?.throwIfAborted !== 'function' ||
		typeof signal?.addEventListener !== 'function' ||
		typeof signal?.removeEventListener !== 'function'
	)) {
		throw new TypeError('signal must be an AbortSignal');
	}
	signal?.throwIfAborted();
	const client = createAnalysisClient(codeLanguage);
	const abort = () => client.destroy();
	signal?.addEventListener('abort', abort, { once: true });
	if (signal?.aborted) abort();
	try {
		await client.ready;
		signal?.throwIfAborted();
	} catch (error) {
		signal?.throwIfAborted();
		throw error;
	} finally {
		signal?.removeEventListener('abort', abort);
	}
	let nextVersion = 0;
	return {
		async analyze(text) {
			if (typeof text !== 'string') throw new TypeError('Analysis source must be a string');
			const version = nextVersion++;
			const result = await client.request(text, version);
			return createCommonAnalysis({ ...result.commonAnalysis, version: result.version });
		},
		destroy() {
			client.destroy();
		},
	};
}
