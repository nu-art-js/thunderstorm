/*
 * @nu-art/user-account-backend — JWT secret rotation keeps the current secrets serving
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {Day, Hour} from '@nu-art/ts-common';
import {ModuleBE_SecretManager} from '@nu-art/google-services-backend/modules/ModuleBE_SecretManager';
import {MemorySecretManager} from '@nu-art/google-services-backend/modules/MemorySecretManager';
import {JWT_Handler, ModuleBE_JWT_Class} from '../../main/_entity/session/ModuleBE_JWT.js';

const projectId = 'jwt-rotation-test';

/** The in-memory Secret Manager, with reads that can be held open or made to fail. */
class GatedSecretManager
	extends MemorySecretManager {

	private hold?: Promise<void>;
	private failure?: Error;

	holdReads() {
		let release!: () => void;
		this.hold = new Promise<void>(resolve => release = resolve);
		return () => {
			this.hold = undefined;
			release();
		};
	}

	failReads(error: Error) {
		this.failure = error;
	}

	async accessSecretVersion(request: {name: string}) {
		if (this.failure)
			throw this.failure;

		if (this.hold)
			await this.hold;

		return super.accessSecretVersion(request);
	}
}

let key = 0;

/** A handler as one server instance holds it. Two handlers on the same secretKey are two instances sharing a signer. */
function handlerOn(manager: GatedSecretManager, secretKey = `jwt-rotation-${++key}`, rotationIntervalInMs = Day) {
	ModuleBE_SecretManager.useClient(manager);
	return new JWT_Handler<{accountId: string}>({
		label: 'jwt-rotation-test',
		secretKey,
		projectId,
		ttlInMs: Hour,
		rotationIntervalInMs,
		maxSecrets: 2,
	});
}

describe('JWT secret rotation', () => {
	it('verifies a request with the cached secrets while the rotation read is still pending', async () => {
		const manager = new GatedSecretManager();
		const handler = handlerOn(manager);
		const jwt = await handler.create({accountId: 'alice'});

		// Every Secret Manager read now waits. A request that went to Secret Manager would never finish.
		const release = manager.holdReads();
		const rotation = handler.rotateSecret();

		const result = await handler.verifySignature(jwt);
		expect(result.validated).to.equal(true);

		release();
		await rotation;
		expect((await handler.verifySignature(jwt)).validated).to.equal(true);
	});

	it('keeps the current secrets when the rotation read fails, and the timer run does not reject', async () => {
		const manager = new GatedSecretManager();
		const module = new ModuleBE_JWT_Class();
		ModuleBE_SecretManager.useClient(manager);
		const handler = module.jwtHandler<{accountId: string}>({label: 'jwt-rotation-test', secretKey: `jwt-rotation-${++key}`, projectId});
		const jwt = await handler.create({accountId: 'alice'});

		manager.failReads(new Error('Secret Manager unavailable'));
		await module.rotateSecrets();

		expect((await handler.verifySignature(jwt)).validated).to.equal(true);
	});

	it('accepts a token signed by another instance with a secret it added after this instance read the secrets', async () => {
		const manager = new GatedSecretManager();
		const secretKey = `jwt-rotation-${++key}`;
		const rotating = handlerOn(manager, secretKey, 0);
		const other = handlerOn(manager, secretKey);
		const before = await other.create({accountId: 'alice'});

		await rotating.rotateSecret();
		const after = await rotating.create({accountId: 'bob'});

		expect((await other.verifySignature(after)).validated).to.equal(true, 'the other instance learns of the new secret');
		expect((await other.verifySignature(before)).validated).to.equal(true, 'the previous secret still verifies');
		expect((await rotating.verifySignature(before)).validated).to.equal(true, 'the rotating instance keeps the previous secret');
	});

	it('re-reads the secrets for an unknown signature at most once per interval', async () => {
		const manager = new GatedSecretManager();
		const handler = handlerOn(manager);
		const forged = await handlerOn(new GatedSecretManager()).create({accountId: 'mallory'});
		await handler.create({accountId: 'alice'});

		expect((await handler.verifySignature(forged)).validated).to.equal(false);
		// A re-read inside the interval would wait forever on the held read.
		manager.holdReads();
		expect((await handler.verifySignature(forged)).validated).to.equal(false);
		expect((await handler.verifySignatureAllowExpired(forged)).validated).to.equal(false);
	});

	it('rotates on the module timer once init runs', async () => {
		const manager = new GatedSecretManager();
		const module = new ModuleBE_JWT_Class();
		module.setDefaultConfig({rotationCheckInterval: 50});
		ModuleBE_SecretManager.useClient(manager);
		const handler = module.jwtHandler<{accountId: string}>({label: 'jwt-rotation-test', secretKey: `jwt-rotation-${++key}`, projectId, rotationIntervalInMs: 0});
		const first = await handler.create({accountId: 'alice'});
		const [original] = (await handler.secret.get())!;

		module.init();
		try {
			const deadline = Date.now() + 2_000;
			while ((await handler.secret.get())![0] === original && Date.now() < deadline)
				await new Promise(resolve => setTimeout(resolve, 5));
		} finally {
			module.stopRotation();
		}

		const stored = (await handler.secret.get())!;
		expect(stored[0]).to.not.equal(original, 'the timer added a new secret');
		expect(stored).to.include(original, 'the previous secret is kept');
		expect((await handler.verifySignature(first)).validated).to.equal(true);
	});
});
