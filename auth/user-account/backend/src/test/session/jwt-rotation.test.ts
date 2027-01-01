/*
 * @nu-art/user-account-backend — JWT secret rotation keeps the current secrets serving
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {expect} from 'chai';
import {Day, Hour, JwtTools} from '@nu-art/ts-common';
import {TimeProxy} from '@nu-art/ts-common/utils/time-proxy';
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

	it('rotateSecrets adds one new secret and keeps the previous', async () => {
		const manager = new GatedSecretManager();
		const module = new ModuleBE_JWT_Class();
		ModuleBE_SecretManager.useClient(manager);
		const handler = module.jwtHandler<{accountId: string}>({label: 'jwt-rotation-test', secretKey: `jwt-rotation-${++key}`, projectId, rotationIntervalInMs: 0});
		const first = await handler.create({accountId: 'alice'});
		const [original] = (await handler.secret.get())!;

		await module.rotateSecrets();

		const stored = (await handler.secret.get())!;
		expect(stored[0]).to.not.equal(original, 'the run added a new secret');
		expect(stored).to.include(original, 'the previous secret is kept');
		expect((await handler.verifySignature(first)).validated).to.equal(true);
	});

	it('signs with the new key, tries it before the old key, and drops the oldest on the next rotation', async () => {
		const handler = handlerOn(new GatedSecretManager(), `jwt-rotation-${++key}`, 0);
		const first = await handler.create({accountId: 'alice'});
		const [original] = (await handler.secret.get())!;

		await handler.rotateSecret();
		const [newest, previous] = (await handler.secret.get())!;
		expect(previous).to.equal(original);
		expect((await handler.secret.get())!).to.have.length(2);

		const second = await handler.create({accountId: 'bob'});
		expect(await signedBy(second, newest)).to.equal(true);
		expect(await signedBy(second, original)).to.equal(false);

		expect(await secretsTried(handler, second)).to.deep.equal([newest]);
		expect(await secretsTried(handler, first)).to.deep.equal([newest, original]);

		await handler.rotateSecret();
		const after = (await handler.secret.get())!;
		expect(after).to.have.length(2);
		expect(after).to.not.include(original);
		expect(after[1]).to.equal(newest);

		const third = await handler.create({accountId: 'cara'});
		expect(await signedBy(third, after[0])).to.equal(true);
		expect((await handler.verifySignature(first)).validated).to.equal(false);
		expect((await handler.verifySignature(second)).validated).to.equal(true);
		expect((await handler.verifySignature(third)).validated).to.equal(true);
	});

	it('a session signature still verifies after 30 daily ticks with weekly rotation and 8 secrets', async () => {
		const manager = new ClockedSecretManager();
		ModuleBE_SecretManager.useClient(manager);
		const handler = new JWT_Handler<{accountId: string}>({
			label: 'jwt-rotation-test',
			secretKey: `jwt-rotation-${++key}`,
			projectId,
			ttlInMs: Day,
			rotationIntervalInMs: 7 * Day,
			maxSecrets: 8,
		});
		const start = TimeProxy.currentTimeMillis();
		try {
			const jwt = await handler.create({accountId: 'alice'});

			for (let day = 1; day <= 30; day++) {
				TimeProxy.setVirtualTime(start + day * Day);
				await handler.rotateSecret();
			}

			expect((await handler.verifySignatureAllowExpired(jwt)).validated).to.equal(true);
		} finally {
			TimeProxy.reset();
		}
	});
});

/** Versions stamped with virtual time, so a daily tick can age the signer. */
class ClockedSecretManager
	extends GatedSecretManager {

	async addSecretVersion(request: {parent: string; payload: {data: Buffer}}) {
		const stored = (this as unknown as {secrets: Map<string, {versions: {payload: string; createdAtMs: number}[]}>}).secrets.get(request.parent);
		if (!stored)
			throw Object.assign(new Error(`Secret not found: ${request.parent}`), {code: 5});

		stored.versions.push({
			payload: request.payload.data.toString('utf8'),
			createdAtMs: TimeProxy.currentTimeMillis(),
		});
		return [];
	}
}

async function signedBy(jwt: string, secret: string) {
	try {
		await JwtTools.verifySignature(jwt, secret);
		return true;
	} catch {
		return false;
	}
}

/** The secrets `verifySignature` tries, in order, until one matches. */
async function secretsTried(handler: JWT_Handler<{accountId: string}>, jwt: string) {
	const tried: string[] = [];
	const verify = JwtTools.verifySignature;
	JwtTools.verifySignature = async (token, secret) => {
		tried.push(secret);
		return verify(token, secret);
	};
	try {
		await handler.verifySignature(jwt);
		return tried;
	} finally {
		JwtTools.verifySignature = verify;
	}
}
