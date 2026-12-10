/**
 * Manage analysis worker requests, initialization, failures, and disposal.
 *
 * @author Takuto Yanagida
 * @version 2026-12-10
 */

export class AnalysisClient {

	constructor(worker, onFailure = () => {}) {
		this.worker  = worker;
		this.pending = new Map();
		this.nextId  = 0;
		this.failure = null;
		this.onFailure = onFailure;
		this.ready   = new Promise((resolve, reject) => {
			this.rejectReady = reject;
			this.timeout     = setTimeout(() => this.fail(new Error('Analysis worker initialization timed out')), 15000);
			worker.onmessage = ({ data }) => {
				if (data.ready) {
					clearTimeout(this.timeout);
					resolve();
					return;
				}
				if (data.error && data.id === undefined) {
					this.fail(new Error(data.error));
					return;
				}
				const pending = this.pending.get(data.id);
				if (!pending) return;

				this.pending.delete(data.id);
				if (data.error) {
					pending.reject(new Error(data.error));
				} else {
					pending.resolve(data.result);
				}
			};
			worker.onerror        = event => this.fail(new Error(event.message || 'Analysis worker failed'));
			worker.onmessageerror = () => this.fail(new Error('Invalid analysis worker message'));
		});
		this.ready.catch(() => {});
	}

	request(text, version, diagnosticLocale, owner = null) {
		if (this.failure) return Promise.reject(this.failure);
		const id = ++this.nextId;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject, owner });
			try {
				this.worker.postMessage({ id, text, version, diagnosticLocale });
			} catch (error) {
				this.pending.delete(id);
				reject(error);
			}
		});
	}

	cancelRequests(owner, error) {
		for (const [id, pending] of this.pending) {
			if (pending.owner !== owner) continue;
			this.pending.delete(id);
			pending.reject(error);
		}
	}

	fail(error) {
		if (this.failure) return;

		this.failure = error;
		clearTimeout(this.timeout);
		this.rejectReady(error);
		for (const p of this.pending.values()) {
			p.reject(error);
		}
		this.pending.clear();
		this.worker.onmessage      = null;
		this.worker.onerror        = null;
		this.worker.onmessageerror = null;
		this.worker.terminate();
		this.onFailure(error);
	}
	destroy(error = new Error('Analysis worker destroyed')) {
		this.fail(error);
	}
}
