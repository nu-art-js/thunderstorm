/*
 * In-flight Mongo work started during module init.
 * Boot waits for this after the primary is ready and the indexes exist.
 * A test that drops or closes the client has to wait for this first.
 */

const pending: Promise<unknown>[] = [];

/** Remember a promise so a later drain can wait for it. A rejection stays on the original promise. */
export function trackBackground(work: Promise<unknown>): void {
	pending.push(work);
	void work.catch(() => undefined).finally(() => {
		const index = pending.indexOf(work);
		if (index >= 0)
			pending.splice(index, 1);
	});
}

/** Wait until every tracked promise has settled. A rejection fails the drain. */
export async function drainBackground(): Promise<void> {
	while (pending.length > 0) {
		const batch = pending.splice(0);
		await Promise.all(batch);
	}
}

/**
 * Wait until every tracked promise has settled. A rejection does not fail the wait.
 * Boot uses `drainBackground()` so a failed tracked call fails launch.
 */
export async function settleBackground(): Promise<void> {
	while (pending.length > 0) {
		const batch = pending.splice(0);
		await Promise.allSettled(batch);
	}
}
