/*
 * @nu-art/http-server - Express HTTP server and typed ServerApi
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {createServer as createHttpServer, Server} from 'http';
import {createServer as createHttpsServer} from 'https';
import type {Socket} from 'net';
import * as fs from 'fs';
import {addItemToArray, LogLevel, merge} from '@nu-art/ts-common';
import type {ApiDef} from '@nu-art/api-types';
import express from 'express';
import type {Express, ExpressRequest, ExpressRequestHandler, ExpressResponse, ExpressRouter, ServerApi_Middleware} from './types.js';
import {ServerApi} from './ServerApi.js';
import compression from 'compression';
import cors from 'cors';
import {Logger} from '@nu-art/logger';

export type ApiDefMiddlewareConfig = {
	filter: (apiDef: ApiDef<any>) => boolean;
	middlewares: ServerApi_Middleware[];
};

const ALL_Methods: string[] = ['GET', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'];
const DefaultHeaders: string[] = ['content-type', 'content-encoding'];

export type HttpServerConfig = {
	tag: string
	port?: number;
	baseUrl: string;
	/**
	 * Portal a person opens, with no path. Tasks, knowledge, and circle invites read this.
	 * Example: `https://beamz.dev`. Set on `ModuleBE_AppModule.httpServer.frontendOrigin`.
	 * Sign-in publishes `apexOrigin` here when this is empty.
	 */
	frontendOrigin?: string;
	/**
	 * API origin, with no path. Auth and file URLs read this.
	 * Example: `https://api.beamz.dev`. Set on `ModuleBE_AppModule.httpServer.apiOrigin`.
	 * `baseUrl` is a path prefix, not either origin.
	 */
	apiOrigin?: string;
	pathPrefix?: string;
	cors: {
		origins?: string[];
		methods?: string[];
		headers: string[];
		responseHeaders: string[];
	};
	ssl?: { key: string; cert: string };
	bodyParserLimit?: number | string;
};

export type CustomOrigin = (origin: string | undefined, callback: (err: Error | null, origin?: string) => void) => (boolean | Promise<boolean>);

const DefaultHttpServerConfig: HttpServerConfig = {
	tag: 'http-server-default',
	baseUrl: '',
	cors: {headers: [], responseHeaders: []}
};

const rawBodyRouteKey = (method: string, path: string) => `${method.toUpperCase()} ${path}`;

/**
 * Prefer the TLS 1.3 hybrid group X25519MLKEM768, then the runtime default groups
 * (including X25519 and secp256r1) so classical clients still connect.
 * OpenSSL's DEFAULT keyword keeps the runtime fallback list after the hybrid group.
 */
const HttpsKeyExchangeGroups = 'X25519MLKEM768:DEFAULT';

export class HttpServer
	extends Logger {

	static default: HttpServer;

	static getDefault(): HttpServer {
		if (!HttpServer.default)
			HttpServer.default = new HttpServer(DefaultHttpServerConfig);
		return HttpServer.default;
	}

	private static readonly expressMiddleware: ExpressRequestHandler[] = [];
	private readonly instanceMiddleware: ExpressRequestHandler[] = [];
	private readonly apiMiddlewares: ApiDefMiddlewareConfig[] = [];
	/** `METHOD /full/path` of routes registered with rawBody: the global body parsers skip them. */
	private readonly rawBodyRoutes = new Set<string>();
	private readonly routes: ServerApi<any>[] = [];
	private readonly apiRouter: ExpressRouter = express.Router();
	readonly express!: Express;
	private server!: Server;
	private socketId: number = 0;
	// private customCorsOriginValidator: CustomOrigin | undefined;
	private finalized = false;
	private initialized = false;
	private config: HttpServerConfig;

	constructor(config: HttpServerConfig) {
		super(config.tag ?? 'http-server');
		this.config = config;
		this.setMinLevel(LogLevel.Debug);
	}

	getExpress(): Express {
		if (this.express)
			return this.express;
		return (this as { express: Express }).express = express();
	}

	static addMiddleware(middleware: ExpressRequestHandler): typeof HttpServer {
		HttpServer.expressMiddleware.push(middleware);
		return this;
	}

	/** Adds middleware for this server instance only (runs after static middleware, before routes). Call before init(). */
	addMiddleware(middleware: ExpressRequestHandler): this {
		this.instanceMiddleware.push(middleware);
		return this;
	}

	getBaseUrl(): string {
		return this.config.baseUrl ?? '';
	}

	/** Portal origin, with no trailing slash. Empty when none is set. */
	getFrontendOrigin(): string {
		return this.trimmedOrigin(this.config.frontendOrigin);
	}

	/** API origin, with no trailing slash. Empty when none is set. */
	getApiOrigin(): string {
		return this.trimmedOrigin(this.config.apiOrigin);
	}

	private trimmedOrigin(value: string | undefined): string {
		return (value ?? '').trim().replace(/\/$/, '');
	}

	addApiMiddleware(filter: (apiDef: ApiDef<any>) => boolean, ...middlewares: ServerApi_Middleware[]): this {
		this.apiMiddlewares.push({filter, middlewares});
		for (const route of this.routes)
			if (filter(route.apiDef))
				route.addMiddlewares(...middlewares);

		return this;
	}

	addRoute(api: ServerApi<any>, options?: { rawBody?: boolean }): void {
		this.logDebug(`Adding route: ${api.apiDef.method.toUpperCase().padEnd(7)} ${api.apiDef.path}`);
		if (this.routes.some(r => r.apiDef.path === api.apiDef.path && r.apiDef.method === api.apiDef.method))
			throw new Error(`Duplicate API route: ${api.apiDef.method.toUpperCase()} ${api.apiDef.path}`);

		for (const config of this.apiMiddlewares)
			if (config.filter(api.apiDef))
				api.addMiddlewares(...config.middlewares);

		this.routes.push(api);
		const pathPrefix = this.config.pathPrefix ?? '';
		const baseUrl = this.getBaseUrl();
		if (options?.rawBody)
			this.rawBodyRoutes.add(rawBodyRouteKey(api.apiDef.method, `${pathPrefix}${api.apiDef.path.startsWith('/') ? '' : '/'}${api.apiDef.path}`));
		api.route(this.apiRouter, pathPrefix, baseUrl);
	}

	finalize(): void {
		if (this.finalized)
			return;

		this.finalized = true;
		this.getExpress().all('*', (req: ExpressRequest, res: ExpressResponse) => {
			this.logErrorBold(`Received unknown url with path: '${req.path}' - url: '${req.url}'`);
			res.status(404).send(`The requested URL '${req.url}' was not found on this server.`);
		});
	}

	printRoutes(): void {
		for (const api of this.routes)
			this.logInfo(`${api.apiDef.method.toUpperCase().padEnd(7)} ${api.getUrl()}`);
	}

	// setCustomCorsOriginValidator(validator: CustomOrigin): this {
	// 	this.customCorsOriginValidator = validator;
	// 	return this;
	// }

	/** Deep-merge partial config into this instance (port, baseUrl, cors, ssl, bodyParserLimit).
	 * A missing/empty partial is a no-op — an app module that has no http config must never
	 * wipe an already-established config (merge(config, undefined) returns undefined). */
	mergeRuntimeConfig(partial?: Partial<HttpServerConfig>): this {
		if (!partial)
			return this;

		this.config = merge(this.config, partial, true) as HttpServerConfig;
		return this;
	}

	public init() {
		if (this.initialized)
			return this;

		this.logDebug('Initializing');
		this.initialized = true;
		this.setMinLevel(ServerApi.isDebug ? LogLevel.Verbose : LogLevel.Info);
		let baseUrl = this.config.baseUrl ?? '';
		if (baseUrl) {
			if (baseUrl.endsWith('/'))
				baseUrl = baseUrl.substring(0, baseUrl.length - 1);
			baseUrl = baseUrl.replace(/\/\//g, '/');
			(this.config as { baseUrl: string }).baseUrl = baseUrl;
		}

		this.getExpress().use((req, res, next) => {
			if (req)
				(req as { url: string }).url = req.url.replace(/\/\//g, '/');
			this.logDebug(`MW1: ${req.url}`);
			next();
		});

		const _cors = this.config.cors ?? {headers: [], responseHeaders: []};
		_cors.headers = DefaultHeaders.reduce<string[]>((toRet, item) => {
			if (!toRet.includes(item))
				addItemToArray(toRet, item);

			return toRet;
		}, _cors.headers ?? []);

		const resolveCorsOrigin = (origin?: string | string[]): string | undefined => {
			const _origin = typeof origin === 'string' ? origin : origin?.[0];
			if (!_origin)
				return undefined;

			if (!_cors.origins)
				return _origin;

			for (const allowedOrigin of _cors.origins) {
				if (allowedOrigin === _origin.toLowerCase() ||
					(allowedOrigin.includes('*') && new RegExp(`^${allowedOrigin.replace(/\*/g, '.*')}$`).test(_origin.toLowerCase())))
					return _origin;
			}
			return undefined;
		};

		this.getExpress().use(cors((req, callback) => {
			const _cors = this.config.cors ?? {headers: [], responseHeaders: []};
			this.logDebug(`MW2 (CORS): ${req.url}`);
			callback(null, {
				origin: resolveCorsOrigin(req.headers.origin),
				methods: _cors.methods ?? ALL_Methods,
				allowedHeaders: [...DefaultHeaders, ...(_cors.headers ?? [])],
				exposedHeaders: _cors.responseHeaders ?? [],
			});
		}));

		this.getExpress().options('*', (_req: ExpressRequest, res: ExpressResponse) => {
			this.logDebug(`MW3: ${_req.url}`);
			res.end();
		});

		const parserLimit = this.config.bodyParserLimit;
		if (parserLimit) {
			const limit = parserLimit as number;
			const jsonParser = express.json({limit, type: 'application/json'});
			const textParser = express.text({limit, type: 'text/plain'});
			const urlencodedParser = express.urlencoded({extended: false, limit});
			this.getExpress().use((req, res, next) => {
				const alreadyHasBody = (req as { body?: unknown }).body !== undefined;
				const notReadable = !req.readable;
				const rawBodyRoute = this.rawBodyRoutes.has(rawBodyRouteKey(req.method, req.path));
				if (alreadyHasBody || notReadable || rawBodyRoute)
					return next();

				const ct = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
				if (ct === 'application/json')
					return jsonParser(req, res, next);
				if (ct === 'text/plain')
					return textParser(req, res, next);
				if (ct === 'application/x-www-form-urlencoded')
					return urlencodedParser(req, res, next);
				return next();
			});
		}

		this.getExpress().use(compression({
			filter: (req, res) => {
				const header = res.getHeader('Content-Type');
				const type = Array.isArray(header) ? header.join(',') : String(header ?? '');
				if (type.toLowerCase().includes('text/event-stream'))
					return false;
				return compression.filter(req, res);
			},
		}));
		for (const middleware of HttpServer.expressMiddleware)
			this.getExpress().use(middleware);
		for (const middleware of this.instanceMiddleware)
			this.getExpress().use(middleware);

		this.getExpress().use(this.apiRouter);

		return this;
	}

	private createServer(): Server {
		const ssl = this.config.ssl;
		if (!ssl) {
			this.logDebug('starting HTTP server');
			return createHttpServer(this.getExpress());
		}

		this.logDebug('starting HTTPS server');
		let key = ssl.key;
		if (!ssl.key.startsWith('-----BEGIN'))
			key = fs.readFileSync(ssl.key, 'utf8');

		let cert = ssl.cert;
		if (!ssl.cert.startsWith('-----BEGIN'))
			cert = fs.readFileSync(ssl.cert, 'utf8');

		return createHttpsServer({
			key,
			cert,
			rejectUnauthorized: false,
			requestCert: false,
			ecdhCurve: HttpsKeyExchangeGroups,
		}, this.getExpress());
	}

	getPort(): number | undefined {
		return this.config.port;
	}

	public async startServer(): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			this.server = this.createServer();
			// 0 disables the limit. The 60 second header default cuts a long refactoring call.
			this.server.headersTimeout = 0;
			this.server.requestTimeout = 0;
			this.server.listen(this.config.port);
			this.server.on('connection', (socket: Socket) => {
				this.logInfo(`New connection (${this.socketId++}): ${socket}`);
			});

			this.server.on('error', (error: NodeJS.ErrnoException) => {
				switch (error.code) {
					case 'EACCES':
						this.logErrorBold(`requires elevated privileges`);
						process.exit(1);
						break;

					case 'EADDRINUSE':
						this.logErrorBold(`Port already in use`);
						reject(error);
						break;

					default:
						this.logErrorBold(`Server error: ${error.code}`);
						reject(error);
				}

				if (error.syscall !== 'listen')
					reject(error);
			});

			this.server.on('listening', () => {
				const address = this.server.address();
				if (!address) {
					this.logDebug('Exiting');
					return process.exit(1);
				}

			const protocol = this.config.ssl ? 'https' : 'http';
			const servingOn = typeof address === 'string' ? address : `${protocol}://localhost:${address.port}`;
			this.logInfo(`Serving on ${servingOn}`);
			resolve();
			});
		});
	}

	public terminate(): Promise<void> {
		return new Promise<void>(resolve => {
			this.server.close(() => {
				this.logInfo('Server terminated');
				resolve();
			});
		});
	}
}
