/*
 * @nu-art/storm-core - Storm backend bootstrap
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';

import {Storm} from '../main/Storm.js';

class FailingLaunchStorm
	extends Storm {

	protected resolveConfig = async () => {
		this.setConfig({});
	};

	async prepareMongoBoot() {
		throw new Error('MongoWaitQueueTimeoutError: Timed out while checking out a connection from connection pool');
	}
}

describe('Storm startServer launch failure', () => {
	it('logs and exits 1 when launch fails', async () => {
		const codes: number[] = [];
		const originalExit = process.exit;
		process.exit = ((code?: number) => {
			codes.push(code ?? 0);
			return undefined as never;
		}) as typeof process.exit;

		try {
			const storm = new FailingLaunchStorm({
				envKey: 'local',
				pathToDefaultConfig: '_config/default',
				pathToEnvOverrideConfig: '_config/local',
				rootLiveliness: false,
			});
			storm.startServer();

			const deadline = Date.now() + 5000;
			while (codes.length === 0 && Date.now() < deadline)
				await new Promise(resolve => setTimeout(resolve, 20));

			expect(codes).to.deep.equal([1]);
		} finally {
			process.exit = originalExit;
		}
	});
});
