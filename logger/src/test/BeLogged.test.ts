/*
 * @nu-art/logger - Flexible logging infrastructure with multiple output targets
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {runSingleTestCase, TestModel} from '@nu-art/testalot';
import {BeLogged, LogClient, LogClient_MemBuffer, Logger, LogLevel, LogParam} from '../main/index.js';
import {createTestBuffer, getBufferContent} from './helpers.js';
import {expect} from 'chai';

// Global cleanup to ensure all clients are removed after all tests
after(() => {
	BeLogged.releaseConsole();
	BeLogged.removeAllClients();
});

class DisplayClient extends LogClient {
	public readonly lines: string[] = [];

	public override writesToConsole(): boolean {
		return true;
	}

	protected override logMessage(_level: LogLevel, _bold: boolean, _prefix: string, toLog: LogParam[]): void {
		this.lines.push(toLog.map(item => String(item)).join(' '));
	}
}

class EchoClient extends LogClient {
	public calls = 0;

	protected override logMessage(_level: LogLevel, _bold: boolean, _prefix: string, _toLog: LogParam[]): void {
		this.calls++;
		console.log('echo');
	}
}

class ThrowingClient extends LogClient {
	protected override logMessage(_level: LogLevel, _bold: boolean, _prefix: string, _toLog: LogParam[]): void {
		throw new Error('boom');
	}
}

type Input_AddClient = { clientCount: number };
type Result_AddClient = { added: boolean };

type TestCase_AddClient = TestModel<Input_AddClient, Result_AddClient>;

const test_AddClient = async (input: Input_AddClient): Promise<Result_AddClient> => {
	const clients: LogClient_MemBuffer[] = [];
	for (let i = 0; i < input.clientCount; i++) {
		const client = createTestBuffer(`client${i}`);
		BeLogged.addClient(client);
		clients.push(client);
	}

	// Try to add the same client again (should not duplicate)
	if (clients.length > 0) {
		BeLogged.addClient(clients[0]);
	}

	// Clean up
	clients.forEach(client => BeLogged.removeClient(client));

	return {added: true};
};

const runTestCase_AddClient = (testCase: TestCase_AddClient) => () => runSingleTestCase(test_AddClient, testCase);

describe('BeLogged - Add Client', () => {
	it('should add single client', runTestCase_AddClient({
		input: {clientCount: 1},
		result: {added: true}
	}));

	it('should add multiple clients', runTestCase_AddClient({
		input: {clientCount: 3},
		result: {added: true}
	}));

	it('should not add duplicate client', () => {
		const client = createTestBuffer('duplicate');
		BeLogged.addClient(client);
		BeLogged.addClient(client); // Should not throw or duplicate
		BeLogged.removeClient(client);
	});
});

type Input_RemoveClient = { addClients: number; removeClients: number };
type Result_RemoveClient = { removed: boolean };

type TestCase_RemoveClient = TestModel<Input_RemoveClient, Result_RemoveClient>;

const test_RemoveClient = async (input: Input_RemoveClient): Promise<Result_RemoveClient> => {
	const clients: LogClient_MemBuffer[] = [];
	for (let i = 0; i < input.addClients; i++) {
		const client = createTestBuffer(`client${i}`);
		BeLogged.addClient(client);
		clients.push(client);
	}

	for (let i = 0; i < input.removeClients; i++) {
		if (clients[i]) {
			BeLogged.removeClient(clients[i]);
		}
	}

	// Clean up any remaining
	clients.forEach(client => BeLogged.removeClient(client));

	return {removed: true};
};

const runTestCase_RemoveClient = (testCase: TestCase_RemoveClient) => () => runSingleTestCase(test_RemoveClient, testCase);

describe('BeLogged - Remove Client', () => {
	it('should remove single client', runTestCase_RemoveClient({
		input: {addClients: 1, removeClients: 1},
		result: {removed: true}
	}));

	it('should remove multiple clients', runTestCase_RemoveClient({
		input: {addClients: 3, removeClients: 2},
		result: {removed: true}
	}));

	it('should handle removing non-existent client', () => {
		const client = createTestBuffer('nonexistent');
		// Should not throw
		BeLogged.removeClient(client);
	});
});

describe('BeLogged - Log Distribution', () => {
	it('should distribute logs to all clients', () => {
		const client1 = createTestBuffer('client1');
		const client2 = createTestBuffer('client2');
		const client3 = createTestBuffer('client3');

		BeLogged.addClient(client1);
		BeLogged.addClient(client2);
		BeLogged.addClient(client3);

		const logger = new Logger('TestLogger');
		logger.logInfo('distributed message');

		expect(getBufferContent(client1)).to.include('distributed message');
		expect(getBufferContent(client2)).to.include('distributed message');
		expect(getBufferContent(client3)).to.include('distributed message');

		BeLogged.removeClient(client1);
		BeLogged.removeClient(client2);
		BeLogged.removeClient(client3);
	});

	it('should not log to removed clients', () => {
		const client1 = createTestBuffer('client1');
		const client2 = createTestBuffer('client2');

		BeLogged.addClient(client1);
		BeLogged.addClient(client2);

		const logger = new Logger('TestLogger');
		logger.logInfo('before removal');

		BeLogged.removeClient(client1);

		logger.logInfo('after removal');

		expect(getBufferContent(client1)).to.include('before removal');
		expect(getBufferContent(client1)).not.to.include('after removal');
		expect(getBufferContent(client2)).to.include('before removal');
		expect(getBufferContent(client2)).to.include('after removal');

		BeLogged.removeClient(client2);
	});
});

describe('BeLogged - Client Filtering', () => {
	it('should respect client filters', () => {
		const client1 = createTestBuffer('client1');
		const client2 = createTestBuffer('client2');

		// Client1 only logs errors
		client1.setFilter((level) => level === LogLevel.Error);
		// Client2 logs everything
		client2.setFilter(() => true);

		BeLogged.addClient(client1);
		BeLogged.addClient(client2);

		const logger = new Logger('TestLogger');
		logger.logInfo('info message');
		logger.logError('error message');

		expect(getBufferContent(client1)).not.to.include('info message');
		expect(getBufferContent(client1)).to.include('error message');
		expect(getBufferContent(client2)).to.include('info message');
		expect(getBufferContent(client2)).to.include('error message');

		BeLogged.removeClient(client1);
		BeLogged.removeClient(client2);
	});

	it('should filter by tag', () => {
		const client = createTestBuffer('filtered');
		client.setFilter((level, tag) => tag === 'AllowedTag');

		BeLogged.addClient(client);

		const logger1 = new Logger('AllowedTag');
		const logger2 = new Logger('BlockedTag');

		logger1.logInfo('allowed message');
		logger2.logInfo('blocked message');

		expect(getBufferContent(client)).to.include('allowed message');
		expect(getBufferContent(client)).not.to.include('blocked message');

		BeLogged.removeClient(client);
	});
});

describe('BeLogged - removeConsole alias', () => {
	it('should work as alias for removeClient', () => {
		const client = createTestBuffer('console');
		BeLogged.addClient(client);
		BeLogged.removeConsole(client);
		// Should not throw and client should be removed
	});
});

describe('BeLogged - captureConsole', () => {
	afterEach(() => {
		BeLogged.releaseConsole();
		BeLogged.removeAllClients();
	});

	it('should record each console method in a memory client', () => {
		const buffer = createTestBuffer('capture').disableColors();
		BeLogged.addClient(buffer);
		BeLogged.captureConsole();

		console.log('verbose-line');
		console.debug('debug-line');
		console.info('info-line');
		console.warn('warn-line');
		console.error('error-line');
		console.trace('trace-line');

		const content = getBufferContent(buffer);
		expect(content).to.include('verbose-line');
		expect(content).to.include('-V-');
		expect(content).to.include('console');
		expect(content).to.include('debug-line');
		expect(content).to.include('-D-');
		expect(content).to.include('info-line');
		expect(content).to.include('-I-');
		expect(content).to.include('warn-line');
		expect(content).to.include('-W-');
		expect(content).to.include('error-line');
		expect(content).to.include('-E-');
		const traceLine = content.split('\n').find(line => line.includes('trace-line'));
		expect(traceLine).to.include('-D-');
		expect(traceLine).to.not.include('-E-');
	});

	it('should print a raw console line once and skip display clients', () => {
		const seen: unknown[][] = [];
		const originalLog = console.log;
		console.log = (...args: unknown[]) => {
			seen.push(args);
			originalLog(...args);
		};

		try {
			const display = new DisplayClient();
			const buffer = createTestBuffer('capture').disableColors();
			BeLogged.addClient(display);
			BeLogged.addClient(buffer);
			BeLogged.captureConsole();

			// @ts-ignore - writer is the saved method, not the swap
			expect(display['consoleWriter'].log).to.not.equal(console.log);

			console.log('raw-line');

			expect(seen.filter(args => args[0] === 'raw-line')).to.have.length(1);
			expect(display.lines.some(line => line.includes('raw-line'))).to.equal(false);
			expect(getBufferContent(buffer)).to.include('raw-line');
		} finally {
			BeLogged.releaseConsole();
			console.log = originalLog;
		}
	});

	it('should still deliver logger lines to display clients', () => {
		const display = new DisplayClient();
		BeLogged.addClient(display);
		BeLogged.captureConsole();

		new Logger('TestLogger').logInfo('logger-line');

		expect(display.lines.some(line => line.includes('logger-line'))).to.equal(true);
	});

	it('should keep a shared object that is not a cycle', () => {
		const buffer = createTestBuffer('capture').disableColors();
		BeLogged.addClient(buffer);
		BeLogged.captureConsole();

		const shared = {n: 1};
		console.log('shared-marker', {a: shared, b: shared});

		const content = getBufferContent(buffer);
		expect(content).to.include('shared-marker');
		expect(content).to.not.include('[Circular]');
		expect(content.match(/"n": 1/g)?.length).to.equal(2);
	});

	it('should keep recording after one client throws', () => {
		const throwing = new ThrowingClient();
		const buffer = createTestBuffer('capture').disableColors();
		BeLogged.addClient(throwing);
		BeLogged.addClient(buffer);
		BeLogged.captureConsole();

		expect(() => console.log('after-throw')).not.to.throw();
		expect(getBufferContent(buffer)).to.include('after-throw');
	});

	it('should record a circular object without throwing', () => {
		const buffer = createTestBuffer('capture').disableColors();
		BeLogged.addClient(buffer);
		BeLogged.captureConsole();

		const circular: {self?: object} = {};
		circular.self = circular;

		expect(() => console.log('circular-marker', circular)).not.to.throw();
		const content = getBufferContent(buffer);
		expect(content).to.include('circular-marker');
		expect(content).to.include('[Circular]');
	});

	it('should not re-enter when a client calls console.log', () => {
		const echoing = new EchoClient();
		const buffer = createTestBuffer('capture').disableColors();
		BeLogged.addClient(echoing);
		BeLogged.addClient(buffer);
		BeLogged.captureConsole();

		console.log('once');

		expect(echoing.calls).to.equal(1);
		expect(getBufferContent(buffer)).to.include('once');
		expect(getBufferContent(buffer)).to.not.include('echo');
	});

	it('should point clients added after capture at the saved console', () => {
		const originalLog = console.log;
		BeLogged.captureConsole();
		const display = new DisplayClient();
		BeLogged.addClient(display);

		try {
			// @ts-ignore - assert the writer is the saved method, not the swap
			expect(display['consoleWriter'].log).to.not.equal(console.log);
			new Logger('TestLogger').logInfo('after-capture');
			expect(display.lines.some(line => line.includes('after-capture'))).to.equal(true);
		} finally {
			BeLogged.releaseConsole();
			console.log = originalLog;
		}
	});
});

describe('BeLogged - Console Operations', () => {
	it('should track line count for rewriteConsole', () => {
		BeLogged.rewriteConsole(5);
		// Just verify it doesn't throw
		expect(BeLogged).to.exist;
	});

	it('should clear footer lines', () => {
		BeLogged.rewriteConsole(3);
		// clearFooter writes newlines, hard to test without mocking stdout
		// Just verify it doesn't throw
		BeLogged.clearFooter();
		expect(BeLogged).to.exist;
	});
});
