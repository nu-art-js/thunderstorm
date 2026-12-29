/*
 * @nu-art/storm-core - Storm backend bootstrap
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {createConnection} from 'net';
import {expect} from 'chai';
import {HttpServer} from '@nu-art/http-server';

import {Storm} from '../main/Storm.js';

class BootStorm
	extends Storm {

	protected resolveConfig = async () => {
		this.setConfig({});
	};

	async prepareMongoBoot() {
	}
}

const portOpen = (port: number) => new Promise<boolean>(resolve => {
	const socket = createConnection({host: '127.0.0.1', port}, () => {
		socket.end();
		resolve(true);
	});
	socket.on('error', () => resolve(false));
});

describe('Storm startServer pre-listen failure', () => {
	const port = 18942;

	it('exits 1 and never opens the port when pre-listen work fails', async () => {
		HttpServer.getDefault().mergeRuntimeConfig({port, baseUrl: ''}).init();

		const codes: number[] = [];
		const originalExit = process.exit;
		process.exit = ((code?: number) => {
			codes.push(code ?? 0);
			return undefined as never;
		}) as typeof process.exit;

		try {
			const storm = new BootStorm({
				envKey: 'local',
				pathToDefaultConfig: '_config/default',
				pathToEnvOverrideConfig: '_config/local',
				rootLiveliness: false,
			});
			storm.addPreListenAction(async () => {
				throw new Error('setup failed');
			});
			storm.startServer();

			const deadline = Date.now() + 5000;
			while (codes.length === 0 && Date.now() < deadline)
				await new Promise(resolve => setTimeout(resolve, 20));

			expect(codes).to.deep.equal([1]);
			expect(await portOpen(port)).to.equal(false);
		} finally {
			process.exit = originalExit;
		}
	});
});
