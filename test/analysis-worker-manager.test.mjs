/**
 * Verify shared analysis worker lifecycle and resource configuration.
 *
 * @author Takuto Yanagida
 * @version 2026-12-10
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
	configureAnalysis,
	createSharedAnalysisClient,
	resetAnalysisConfiguration,
} from '../src/analysis-worker-manager.js';

function installWorkerMock({ autoReady = true, throws = false } = {}) {
	const originalWorker = globalThis.Worker;
	const workers = [];
	class WorkerMock {
		constructor(url, options) {
			if (throws) throw new Error('Worker construction failed');
			this.url = url;
			this.options = options;
			this.messages = [];
			this.terminated = 0;
			workers.push(this);
			if (autoReady) queueMicrotask(() => this.deliver({ ready: true }));
		}
		postMessage(message) {
			this.messages.push(message);
			if (message.type === 'initialize' && autoReady) {
				queueMicrotask(() => this.deliver({ ready: true }));
			}
		}
		terminate() {
			this.terminated++;
		}
		deliver(data) {
			this.onmessage?.({ data });
		}
		fail(message = 'worker failed') {
			this.onerror?.({ message });
		}
	}
	globalThis.Worker = WorkerMock;
	return {
		workers,
		restore() {
			globalThis.Worker = originalWorker;
		},
	};
}

test('configuration is lazy, shared, and blocks replacement while clients are alive', async () => {
	const mock = installWorkerMock();
	let first;
	let second;
	try {
		configureAnalysis('javascript', { workerURL: 'https://example.test/js-worker.js' });
		assert.equal(mock.workers.length, 0);
		first = createSharedAnalysisClient('javascript');
		second = createSharedAnalysisClient('javascript');
		assert.equal(mock.workers.length, 1);
		assert.equal(mock.workers[0].url.href, 'https://example.test/js-worker.js');
		assert.throws(
			() => configureAnalysis('javascript', { workerURL: 'https://example.test/other.js' }),
			/in use/,
		);
		await Promise.all([first.ready, second.ready]);

		const firstRequest = first.request('first', 1);
		const secondRequest = second.request('second', 1);
		await new Promise(resolve => setImmediate(resolve));
		const [firstMessage, secondMessage] = mock.workers[0].messages;
		assert.notEqual(firstMessage.id, secondMessage.id);
		const firstRejected = assert.rejects(firstRequest, /destroyed/);
		first.destroy();
		mock.workers[0].deliver({ id: secondMessage.id, result: { text: 'second', version: 1 } });
		assert.deepEqual(await secondRequest, { text: 'second', version: 1 });
		await firstRejected;
		mock.workers[0].deliver({ id: firstMessage.id, result: { text: 'late', version: 1 } });
		assert.equal(mock.workers[0].terminated, 0);

		second.destroy();
		second.destroy();
		assert.equal(mock.workers[0].terminated, 1);
		configureAnalysis('javascript', { workerURL: 'https://example.test/next.js' });
	} finally {
		first?.destroy();
		second?.destroy();
		resetAnalysisConfiguration('javascript');
		mock.restore();
	}
});

test('initialized repeated requests avoid cancellation races and shared initialization sends only valid requests', async () => {
	const mock = installWorkerMock({ autoReady: false });
	const clients = [];
	try {
		const first = createSharedAnalysisClient('javascript');
		const second = createSharedAnalysisClient('javascript');
		clients.push(first, second);

		const firstRequest = first.request('before-ready-a', 1);
		const secondRequest = second.request('before-ready-b', 1);
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(mock.workers[0].messages.length, 0);

		mock.workers[0].deliver({ ready: true });
		await Promise.all([first.ready, second.ready]);
		const firstMessage = mock.workers[0].messages[0];
		const secondMessage = mock.workers[0].messages[1];
		mock.workers[0].deliver({ id: firstMessage.id, result: { text: 'before-ready-a' } });
		mock.workers[0].deliver({ id: secondMessage.id, result: { text: 'before-ready-b' } });
		assert.deepEqual(await firstRequest, { text: 'before-ready-a' });
		assert.deepEqual(await secondRequest, { text: 'before-ready-b' });

		const originalRace = Promise.race;
		let cancellationRaces = 0;
		Promise.race = function (promises) {
			cancellationRaces++;
			return originalRace(promises);
		};
		try {
			for (let i = 0; i < 1000; i++) {
				const request = first.request(`value-${i}`, i);
				await new Promise(resolve => setImmediate(resolve));
				const message = mock.workers[0].messages.at(-1);
				mock.workers[0].deliver({ id: message.id, result: { text: `value-${i}`, version: i } });
				assert.deepEqual(await request, { text: `value-${i}`, version: i });
			}
		} finally {
			Promise.race = originalRace;
		}
		assert.equal(cancellationRaces, 0);
	} finally {
		for (const client of clients) client.destroy();
		resetAnalysisConfiguration('javascript');
		mock.restore();
	}
});

test('Java initialization is shared and embedded resources are copied and revoked after readiness', async () => {
	const mock = installWorkerMock({ autoReady: false });
	const originalCreate = URL.createObjectURL;
	const originalRevoke = URL.revokeObjectURL;
	const blobs = [];
	const revoked = [];
	URL.createObjectURL = blob => {
		blobs.push(blob);
		return `blob:opticm-${blobs.length}`;
	};
	URL.revokeObjectURL = url => revoked.push(url);
	try {
		const runtimeBytes = new Uint8Array([9, 1, 2, 8]);
		const runtimeView = new Uint8Array(runtimeBytes.buffer, 1, 2);
		const grammarBytes = new Uint8Array([3, 4]);
		configureAnalysis('java', {
			workerSource: 'worker source',
			treeSitterWasm: runtimeView,
			javaWasm: grammarBytes,
		});
		runtimeView.fill(0);
		grammarBytes.fill(0);

		const first = createSharedAnalysisClient('java');
		const second = createSharedAnalysisClient('java');
		assert.equal(mock.workers.length, 1);
		assert.equal(blobs.length, 3);
		assert.deepEqual(await blobs[1].arrayBuffer().then(buffer => [...new Uint8Array(buffer)]), [1, 2]);
		assert.deepEqual(await blobs[2].arrayBuffer().then(buffer => [...new Uint8Array(buffer)]), [3, 4]);
		assert.equal(revoked.length, 0);
		const [initialize] = mock.workers[0].messages;
		assert.equal(initialize.type, 'initialize');
		assert.equal(initialize.treeSitterWasmURL, 'blob:opticm-2');
		assert.equal(initialize.javaWasmURL, 'blob:opticm-3');

		mock.workers[0].deliver({ ready: true });
		await Promise.all([first.ready, second.ready]);
		assert.deepEqual(revoked.sort(), ['blob:opticm-1', 'blob:opticm-2', 'blob:opticm-3']);
		first.destroy();
		second.destroy();
		assert.equal(revoked.length, 3);
	} finally {
		resetAnalysisConfiguration('java');
		URL.createObjectURL = originalCreate;
		URL.revokeObjectURL = originalRevoke;
		mock.restore();
	}
});

test('cancelling one initializer preserves the other and cancelling the last releases the worker', async () => {
	const mock = installWorkerMock({ autoReady: false });
	const clients = [];
	try {
		const first = createSharedAnalysisClient('javascript');
		const second = createSharedAnalysisClient('javascript');
		clients.push(first, second);
		const firstReady = assert.rejects(first.ready, /destroyed/);
		first.destroy();
		await firstReady;
		assert.equal(mock.workers[0].terminated, 0);
		mock.workers[0].deliver({ ready: true });
		await second.ready;
		second.destroy();
		assert.equal(mock.workers[0].terminated, 1);

		const third = createSharedAnalysisClient('javascript');
		const fourth = createSharedAnalysisClient('javascript');
		clients.push(third, fourth);
		const thirdReady = assert.rejects(third.ready, /destroyed/);
		const fourthReady = assert.rejects(fourth.ready, /destroyed/);
		third.destroy();
		fourth.destroy();
		await Promise.all([thirdReady, fourthReady]);
		assert.equal(mock.workers[1].terminated, 1);

		const retry = createSharedAnalysisClient('javascript');
		clients.push(retry);
		assert.equal(mock.workers.length, 3);
		mock.workers[2].deliver({ ready: true });
		await retry.ready;
		retry.destroy();
	} finally {
		for (const client of clients) client.destroy();
		resetAnalysisConfiguration('javascript');
		mock.restore();
	}
});

test('initialization timeout releases the failed acquisition and permits a fresh generation', async () => {
	const mock = installWorkerMock({ autoReady: false });
	const originalSetTimeout = globalThis.setTimeout;
	const originalClearTimeout = globalThis.clearTimeout;
	const callbacks = new Map();
	let nextTimer = 0;
	globalThis.setTimeout = (callback, delay, ...args) => {
		if (delay !== 15000) return originalSetTimeout(callback, delay, ...args);
		const id = ++nextTimer;
		callbacks.set(id, callback);
		return id;
	};
	globalThis.clearTimeout = id => {
		callbacks.delete(id);
		if (typeof id !== 'number' || id > nextTimer) originalClearTimeout(id);
	};
	try {
		const failed = createSharedAnalysisClient('javascript');
		const [timerId, timeout] = callbacks.entries().next().value;
		const failedReady = assert.rejects(failed.ready, /timed out/);
		timeout();
		await failedReady;
		assert.equal(mock.workers[0].terminated, 1);
		assert.equal(callbacks.has(timerId), false);

		const retry = createSharedAnalysisClient('javascript');
		assert.equal(mock.workers.length, 2);
		mock.workers[1].deliver({ ready: true });
		await retry.ready;
		retry.destroy();
		assert.equal(mock.workers[1].terminated, 1);
	} finally {
		globalThis.setTimeout = originalSetTimeout;
		globalThis.clearTimeout = originalClearTimeout;
		resetAnalysisConfiguration('javascript');
		mock.restore();
	}
});

test('worker failure rejects pending requests and a later request creates one replacement', async () => {
	const mock = installWorkerMock();
	let client;
	try {
		client = createSharedAnalysisClient('javascript');
		await client.ready;
		const pendingRequest = client.request('pending', 1);
		await new Promise(resolve => setImmediate(resolve));
		const pending = assert.rejects(pendingRequest, /worker failed/);
		mock.workers[0].fail();
		await pending;

		const nextRequest = client.request('retry', 2);
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(mock.workers.length, 2);
		const request = mock.workers[1].messages[0];
		mock.workers[1].deliver({ id: request.id, result: { text: 'retry', version: 2 } });
		assert.deepEqual(await nextRequest, { text: 'retry', version: 2 });
		client.destroy();
		assert.equal(mock.workers[0].terminated, 1);
		assert.equal(mock.workers[1].terminated, 1);
	} finally {
		client?.destroy();
		resetAnalysisConfiguration('javascript');
		mock.restore();
	}
});

test('invalid configurations preserve the previous setting and constructor failures clean up', async () => {
	const mock = installWorkerMock({ throws: true });
	const originalCreate = URL.createObjectURL;
	const originalRevoke = URL.revokeObjectURL;
	const revoked = [];
	let created = 0;
	URL.createObjectURL = () => `blob:opticm-${++created}`;
	URL.revokeObjectURL = url => revoked.push(url);
	try {
		configureAnalysis('javascript', { workerURL: 'https://example.test/kept.js' });
		assert.throws(() => configureAnalysis('javascript', { createWorker() {} }), /Unknown/);
		assert.throws(() => configureAnalysis('javascript', {
			workerSource: 'source',
			workerURL: 'https://example.test/conflict.js',
		}), /cannot both/);
		assert.throws(() => configureAnalysis('javascript', { workerURL: '/relative.js' }), /absolute URL/);
		assert.throws(() => configureAnalysis('javascript', { treeSitterWasm: new Uint8Array() }), /Unknown/);
		assert.throws(() => createSharedAnalysisClient('javascript'), /construction failed/);
		assert.equal(revoked.length, 0);

		configureAnalysis('java', {
			workerSource: 'source',
			treeSitterWasm: new Uint8Array([1]),
			javaWasm: new Uint8Array([2]),
		});
		assert.throws(() => createSharedAnalysisClient('java'), /construction failed/);
		assert.deepEqual(revoked, ['blob:opticm-1', 'blob:opticm-2', 'blob:opticm-3']);
		assert.equal(mock.workers.length, 0);
	} finally {
		resetAnalysisConfiguration('javascript');
		resetAnalysisConfiguration('java');
		URL.createObjectURL = originalCreate;
		URL.revokeObjectURL = originalRevoke;
		mock.restore();
	}
});
