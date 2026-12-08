/*
 * @nu-art/logger - Flexible logging infrastructure with multiple output targets
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {bindConsoleWriter, ConsoleMethod, ConsoleMethods, ConsoleWriter, LogClient} from './LogClient.js';
import {CapturedConsoleTag, LogLevel, LogParam} from './types.js';


/**
 * Central logging manager that distributes log messages to all registered log clients.
 *
 * BeLogged acts as a dispatcher - when a log message is sent, it forwards it to all
 * registered LogClient instances. This allows multiple output destinations simultaneously
 * (e.g., console + file + remote logging).
 *
 * Log clients are added via `addClient()` and can be removed via `removeClient()`.
 * Each client can have its own filter and prefix composer.
 */
class BeLogged_Class {

	/** Array of registered log clients */
	private clients: LogClient[] = [];
	/** Line count for console rewriting (used by some clients) */
	private lineCount = 0;
	/** Console methods saved by captureConsole. Set only while the swap is installed. */
	private nativeConsole?: ConsoleWriter;
	/** Nesting count of logImpl. The console swap passes through to the saved methods while this is above zero. */
	private dispatchDepth = 0;
	/** Node prints console.trace through console.error. Capture stays held until that print returns. */
	private traceDepth = 0;

	/**
	 * Registers a log client to receive all log messages.
	 *
	 * The client's `init()` method is called immediately. If the client is already
	 * registered, this method does nothing (no duplicate registration).
	 *
	 * @param client - LogClient instance to register
	 */
	public addClient<Client extends LogClient>(client: Client) {
		if (this.clients.indexOf(client) !== -1)
			return;

		if (this.nativeConsole)
			client.setConsoleWriter(this.nativeConsole);

		client.init();
		this.clients.push(client);
	}

	/**
	 * Removes a log client (alias for removeClient for backwards compatibility).
	 *
	 * @param client - LogClient instance to remove
	 */
	public removeConsole<Client extends LogClient>(client: Client) {
		this.removeClient(client);
	}

	/**
	 * Removes a log client from the registry.
	 *
	 * The client's `stop()` method is called for cleanup. If the client is not
	 * registered, this method does nothing.
	 *
	 * @param client - LogClient instance to remove
	 */
	public removeClient<Client extends LogClient>(client: Client) {
		const index = this.clients.indexOf(client);
		if (index === -1)
			return;

		this.clients.splice(index, 1);
		client.stop();
	}

	/**
	 * Logs a message to all registered clients.
	 *
	 * @param tag - Logger tag/identifier
	 * @param level - Log level
	 * @param bold - Whether to apply bold formatting
	 * @param toLog - Values to log (spread arguments)
	 */
	public log(tag: string, level: LogLevel, bold: boolean, ...toLog: LogParam[]): void {
		this.logImpl(tag, level, bold, toLog, false);
	}

	/**
	 * Internal implementation that distributes the log message to all clients.
	 *
	 * Creates a copy of the toLog array for each client to prevent mutation issues.
	 *
	 * @param tag - Logger tag/identifier
	 * @param level - Log level
	 * @param bold - Whether to apply bold formatting
	 * @param toLog - Array of values to log
	 * @param fromConsole - True when the line entered through the swapped console
	 */
	private logImpl(tag: string, level: LogLevel, bold: boolean, toLog: LogParam[], fromConsole: boolean): void {
		this.dispatchDepth++;
		try {
			for (const client of this.clients) {
				if (fromConsole && client.writesToConsole())
					continue;

				try {
					client.log(tag, level, bold, [...toLog], fromConsole);
				} catch (error) {
					console.error('BeLogged client failed to record a log', error);
				}
			}
		} finally {
			this.dispatchDepth--;
		}
	}

	private logCaptured(level: LogLevel, toLog: unknown[]): void {
		this.logImpl(CapturedConsoleTag, level, false, toLog as LogParam[], true);
	}

	/**
	 * Clears footer lines from console output.
	 *
	 * Used by console-based log clients to clear previously written footer content.
	 * Writes newlines to stdout to clear the specified number of lines.
	 */
	public clearFooter() {
		for (let i = 0; i < this.lineCount + 3; i++) {
			process.stdout.write(`\n`);
		}
	}

	/**
	 * Sets the line count for console rewriting operations.
	 *
	 * Used by log clients that rewrite console output (e.g., progress indicators).
	 *
	 * @param lineCount - Number of lines to track for rewriting
	 */
	public rewriteConsole(lineCount: number) {
		this.lineCount = lineCount;
	}

	/**
	 * Removes all registered log clients and stops them.
	 *
	 * Useful for test cleanup to ensure no clients remain active.
	 */
	public removeAllClients() {
		const clients = [...this.clients];
		for (const client of clients) {
			this.removeClient(client);
		}
	}

	/**
	 * Replaces console.log/debug/info/warn/error/trace so those calls enter BeLogged.
	 *
	 * Each call still goes to the saved method first, so DevTools shows the original line.
	 * Clients receive that saved writer and print through it. Lines that came from this
	 * swap are not sent to clients that write to the console.
	 *
	 * A second call does nothing while the swap is installed. releaseConsole() removes it.
	 */
	public captureConsole() {
		if (this.nativeConsole)
			return;

		const native = bindConsoleWriter();
		this.nativeConsole = native;

		const levelByMethod: Record<ConsoleMethod, LogLevel> = {
			log: LogLevel.Verbose,
			debug: LogLevel.Debug,
			info: LogLevel.Info,
			warn: LogLevel.Warning,
			error: LogLevel.Error,
			trace: LogLevel.Debug,
		};

		for (const method of ConsoleMethods) {
			const level = levelByMethod[method];
			(console as ConsoleWriter)[method] = (...args: unknown[]) => {
				const holdTrace = method === 'trace';
				if (holdTrace)
					this.traceDepth++;

				try {
					native[method](...args);
				} finally {
					if (holdTrace)
						this.traceDepth--;
				}

				if (this.dispatchDepth > 0 || this.traceDepth > 0)
					return;

				try {
					this.logCaptured(level, args);
				} catch (error) {
					native.error('BeLogged failed to record a console call', error);
				}
			};
		}

		for (const client of this.clients)
			client.setConsoleWriter(native);
	}

	/**
	 * Puts back the console methods saved by captureConsole and points clients at them.
	 */
	public releaseConsole() {
		const native = this.nativeConsole;
		if (!native)
			return;

		for (const method of ConsoleMethods)
			(console as ConsoleWriter)[method] = native[method];

		this.nativeConsole = undefined;
		const restored = bindConsoleWriter();
		for (const client of this.clients)
			client.setConsoleWriter(restored);
	}
}

/**
 * Singleton instance of the logging manager.
 *
 * This is the central entry point for all logging. Logger instances call
 * `BeLogged.logImpl()` to output messages, which are then distributed to
 * all registered log clients.
 */
export const BeLogged = new BeLogged_Class();

