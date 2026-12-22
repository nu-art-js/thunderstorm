/*
 * @nu-art/http-server - Express HTTP server and typed ServerApi
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {execFileSync} from 'child_process';
import {mkdtempSync, readFileSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';
import {connect as tlsConnect, type TLSSocket} from 'tls';
import {expect} from 'chai';
import {HttpServer} from '../../main/index.js';
import {ensureBeLoggedTerminal} from '../ensure-belogged.js';
import {killProcessOnPort} from './test-server.js';

const TlsTestPort = 39484;

type HandshakeResult = {
	protocol: string | null;
	group: string | undefined;
};

function generateLocalCert(): {dir: string; key: string; cert: string} {
	const dir = mkdtempSync(join(tmpdir(), 'http-server-tls-'));
	const keyPath = join(dir, 'key.pem');
	const certPath = join(dir, 'cert.pem');
	execFileSync('openssl', [
		'req', '-x509', '-newkey', 'rsa:2048',
		'-keyout', keyPath, '-out', certPath,
		'-days', '1', '-nodes', '-subj', '/CN=localhost',
	], {stdio: 'ignore'});
	return {
		dir,
		key: readFileSync(keyPath, 'utf8'),
		cert: readFileSync(certPath, 'utf8'),
	};
}

function negotiatedGroup(socket: TLSSocket): string | undefined {
	const info = socket.getEphemeralKeyInfo();
	if (info && 'name' in info && typeof info.name === 'string')
		return info.name;
	return undefined;
}

function handshake(port: number, ecdhCurve?: string): Promise<HandshakeResult> {
	return new Promise((resolve, reject) => {
		const socket: TLSSocket = tlsConnect({
			host: '127.0.0.1',
			port,
			servername: 'localhost',
			rejectUnauthorized: false,
			minVersion: 'TLSv1.3',
			...(ecdhCurve ? {ecdhCurve} : {}),
		}, () => {
			const result = {
				protocol: socket.getProtocol(),
				group: negotiatedGroup(socket),
			};
			socket.end();
			resolve(result);
		});
		socket.on('error', reject);
	});
}

describe('HttpServer HTTPS - TLS key exchange groups', () => {
	let certDir: string | undefined;
	let server: HttpServer | undefined;

	before(() => ensureBeLoggedTerminal());

	beforeEach(async () => {
		killProcessOnPort(TlsTestPort);
		const pem = generateLocalCert();
		certDir = pem.dir;
		server = new HttpServer({
			tag: 'tls-groups-test',
			port: TlsTestPort,
			baseUrl: '',
			cors: {headers: [], responseHeaders: []},
			ssl: {key: pem.key, cert: pem.cert},
		});
		server.init();
		await server.startServer();
	});

	afterEach(async () => {
		if (server)
			await server.terminate();
		server = undefined;
		if (certDir)
			rmSync(certDir, {recursive: true, force: true});
		certDir = undefined;
	});

	it('negotiates X25519MLKEM768 with a hybrid-capable client', async () => {
		const result = await handshake(TlsTestPort);
		expect(result.protocol).to.equal('TLSv1.3');
		expect(result.group).to.equal('X25519MLKEM768');
	});

	it('still connects a classical-only client offering X25519 and secp256r1', async () => {
		const result = await handshake(TlsTestPort, 'X25519:prime256v1');
		expect(result.protocol).to.equal('TLSv1.3');
		expect(result.group).to.be.oneOf(['X25519', 'prime256v1']);
	});
});
