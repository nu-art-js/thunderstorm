/*
 * @nu-art/db-api-backend — boot settle-wait vs strict drain of tracked background work
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {drainBackground, settleBackground, trackBackground} from '../main/background-work.js';

describe('background work — settle vs drain', () => {
	it('settleBackground waits for tracked work and does not fail when that work rejects', async () => {
		let settled = false;
		trackBackground(new Promise((_, reject) => {
			setTimeout(() => {
				settled = true;
				reject(new Error('ensureIndices failed'));
			}, 40);
		}));

		await settleBackground();
		expect(settled, 'boot settle waited for the tracked rejection').to.equal(true);
	});

	it('drainBackground still fails when tracked work rejects', async () => {
		let rejectWork: (reason: Error) => void = () => undefined;
		trackBackground(new Promise((_, reject) => {
			rejectWork = reject;
		}));

		const drained = drainBackground();
		rejectWork(new Error('drop client after failed work'));
		try {
			await drained;
			expect.fail('drainBackground continued after a rejection');
		} catch (error: unknown) {
			expect(error).to.be.instanceOf(Error);
			expect((error as Error).message).to.equal('drop client after failed work');
		}
	});
});
