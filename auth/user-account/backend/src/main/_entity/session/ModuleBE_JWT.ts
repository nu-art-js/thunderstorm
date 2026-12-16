import {SecretKey} from '@nu-art/google-services-backend/modules/ModuleBE_SecretManager';
import {
	currentTimeMillis,
	Day,
	filterDuplicates,
	generateHex,
	Hour,
	JWT_BaseClaims,
	JwtTools,
	Logger,
	merge,
	Minute,
	Module,
	MUSTNeverHappenException,
	RecursiveObjectOfPrimitives
} from '@nu-art/ts-common';


type HandlerConfig = {
	ttlInMs: number
	rotationIntervalInMs: number
	maxSecrets: number
}

/** The shortest time between two re-reads caused by a token no cached secret verifies. */
export const SecretRereadIntervalMs = Minute;

type Config = {
	rotationCheckInterval: number
	default: HandlerConfig
}

export class JWT_Handler<T extends RecursiveObjectOfPrimitives>
	extends Logger {
	private config: HandlerConfig;
	readonly secret;
	private cache?: string[];
	private lastReread = 0;

	constructor(config: HandlerConfig & { label: string, secretKey: string, projectId?: string }) {
		super(config.label);
		this.config = config;
		this.secret = new SecretKey<string[]>(config.secretKey, config.projectId);
	}

	async create(claims: T, ttlInMs = this.config.ttlInMs): Promise<string> {
		const secret = await this.getSecret();
		return await JwtTools.encode<T>(claims, secret[0], {expiresIn: Math.floor((currentTimeMillis() + ttlInMs) / 1000)});
	}

	private async getSecret() {
		if (this.cache)
			return this.cache;

		return this.cache = await this.secret.get([generateHex(32)]);
	}

	/**
	 * Re-reads the secrets, and adds a new one when the newest is older than the rotation interval.
	 * The cached secrets keep verifying requests until the new value is read. A failed read leaves them in place.
	 */
	async rotateSecret(): Promise<string[]> {
		let secret = await this.secret.get([generateHex(32)]);
		this.cache = secret;
		if (currentTimeMillis() < (await this.secret.modifiedTimestamp()) + this.config.rotationIntervalInMs)
			return secret;

		secret = [generateHex(32), ...secret];
		if (secret.length > this.config.maxSecrets)
			secret.length = this.config.maxSecrets;

		await this.secret.set(secret);
		this.cache = secret;
		return secret;
	}

	async isActive(jwt: string) {
		return await JwtTools.isJwtActive(jwt);
	}

	async isExpired(jwt: string) {
		return await JwtTools.isJwtExpired(jwt);
	}

	async verifySignature(jwt: string): Promise<{ validated: true, claims: T & JWT_BaseClaims } | { validated: false }> {
		return this.verifyWith(jwt, 'JWT signature', (token, secret) => JwtTools.verifySignature<T>(token, secret));
	}

	async verifySignatureAllowExpired(jwt: string): Promise<{ validated: true, claims: T & JWT_BaseClaims } | { validated: false }> {
		return this.verifyWith(jwt, 'JWT signature (allow expired)', (token, secret) => JwtTools.verifySignatureAllowExpired<T>(token, secret));
	}

	/**
	 * Tries the cached secrets, then, when none matches, re-reads the secrets once and tries the ones it did not know.
	 * Another instance may have added a secret and signed with it; this instance learns of it on its first miss.
	 * The re-read happens at most once per {@link SecretRereadIntervalMs}, so invalid tokens cannot flood Secret Manager.
	 */
	private async verifyWith(jwt: string, label: string, verify: (jwt: string, secret: string) => Promise<T & JWT_BaseClaims>)
		: Promise<{ validated: true, claims: T & JWT_BaseClaims } | { validated: false }> {
		jwt = jwt.replace(/^Bearer\s/, '');
		const tried = await this.getSecret();
		this.logVerbose(`Verifying ${label} with secrets:`, tried, jwt);
		const validated = await this.firstMatch(jwt, tried, label, verify);
		if (validated)
			return validated;

		const unknown = (await this.rereadSecrets()).filter(secret => !tried.includes(secret));
		return await this.firstMatch(jwt, unknown, label, verify) ?? {validated: false};
	}

	private async firstMatch(jwt: string, secrets: string[], label: string, verify: (jwt: string, secret: string) => Promise<T & JWT_BaseClaims>) {
		for (const secret of secrets) {
			try {
				return {validated: true as const, claims: await verify(jwt, secret)};
			} catch (ignore: any) {
				this.logError(`Error verifying ${label}`, ignore);
			}
		}
	}

	private async rereadSecrets(): Promise<string[]> {
		const now = currentTimeMillis();
		if (now - this.lastReread < SecretRereadIntervalMs)
			return this.cache ?? [];

		this.lastReread = now;
		try {
			const secret = await this.secret.get();
			if (secret)
				this.cache = secret;
		} catch (err: any) {
			this.logError('Failed to re-read JWT secrets; the cached secrets stay in use', err);
		}

		return this.cache ?? [];
	}

	async assert(jwt: string): Promise<T & JWT_BaseClaims> {
		if (await this.isExpired(jwt))
			throw new MUSTNeverHappenException(`JWT is expired: ${jwt}`);

		const result = await this.verifySignature(jwt);
		if (!result.validated)
			throw new MUSTNeverHappenException(`JWT signature is invalid: ${jwt}`);

		return result.claims;
	}
}

export class ModuleBE_JWT_Class
	extends Module<Config> {

	private readonly handlers: JWT_Handler<any>[] = [];
	private rotationTimer?: ReturnType<typeof setInterval>;

	constructor() {
		super();
		this.setDefaultConfig({
			rotationCheckInterval: Hour,
			default: {
				ttlInMs: Hour,
				rotationIntervalInMs: Day,
				maxSecrets: 2,
			}
		});
	}

	/**
	 * Checks every {@link Config.rotationCheckInterval} whether a secret is due for rotation.
	 * The timer does not keep the process alive, so scripts and tests still exit.
	 */
	init() {
		this.stopRotation();
		this.rotationTimer = setInterval(this.rotateSecrets, this.config.rotationCheckInterval);
		this.rotationTimer.unref();
	}

	stopRotation() {
		clearInterval(this.rotationTimer);
		this.rotationTimer = undefined;
	}

	jwtHandler<T extends RecursiveObjectOfPrimitives>(jwtConfig: Partial<HandlerConfig> & { label: string, secretKey: string, projectId?: string }) {
		const jwtHandler = new JWT_Handler<T>(merge(this.config.default, jwtConfig));
		this.handlers.push(jwtHandler);
		return jwtHandler;
	}

	/** Runs on a timer that nobody awaits, so a failure is logged here and never rejects. */
	rotateSecrets = async () => {
		const handlers = filterDuplicates(this.handlers, handler => `${handler.secret.secret.projectId}/${handler.secret.secret.key}`);
		await Promise.all(handlers.map(async handler => {
			try {
				await handler.rotateSecret();
			} catch (err: any) {
				this.logError(`Failed to rotate JWT secret ${handler.secret.secret.key}; the current secrets stay in use`, err);
			}
		}));
	};
}


export const ModuleBE_JWT = new ModuleBE_JWT_Class();