/*
 * @nu-art/storm-core - Storm backend bootstrap
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {createConnection} from 'net';
import {expect} from 'chai';
import {HttpServer} from '@nu-art/http-server';

import {Storm} from '../main/Storm.js';

const stormConfig = {
	envKey: 'local',
	pathToDefaultConfig: '_config/default',
	pathToEnvOverrideConfig: '_config/local',
	rootLiveliness: false,
};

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

describe('Storm startServer pre-listen actions', () => {
	const port = 18941;

	beforeEach(() => {
		HttpServer.getDefault().mergeRuntimeConfig({port, baseUrl: ''}).init();
	});

	afterEach(async () => {
		if (await portOpen(port))
			await HttpServer.getDefault().terminate();
	});

	it('runs pre-listen work after Mongo boot and before the port opens', async () => {
		const order: string[] = [];
		const storm = new BootStorm(stormConfig);
		storm.addPreListenAction(async () => {
			order.push('pre-listen');
			expect(await portOpen(port)).to.equal(false);
		});
		storm.addPostBuildAction(async () => {
			order.push('post-build');
			expect(await portOpen(port)).to.equal(true);
		});

		storm.startServer();

		const deadline = Date.now() + 5000;
		while (order.length < 2 && Date.now() < deadline)
			await new Promise(resolve => setTimeout(resolve, 20));

		expect(order).to.deep.equal(['pre-listen', 'post-build']);
	});
});
