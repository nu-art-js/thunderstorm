import {OnStorageKeyChangedListener, StorageKey, ThunderDispatcher} from '@nu-art/thunder-core';
import {
	BadImplementationException,
	currentTimeMillis,
	exists,
	JwtTools,
	Module,
	ResolvableContent,
	resolveContent,
	TS_Object,
	TypedKeyValue
} from '@nu-art/ts-common';
import {QueryParam_SessionId} from '@nu-art/user-account-shared';
import {OnAuthRequiredListener} from './no-auth-listener.js';
import {HttpClient} from '@nu-art/http-client';
import {HeaderKey_Authorization, QueryParam_FirebaseToken, ResponseHeaderKey_FirebaseToken, ResponseHeaderKey_JWTToken} from '@nu-art/api-types';
import {ModuleFE_Routing} from '@nu-art/thunder-routing';

export interface OnSessionUpdated {
	__onSessionUpdated: VoidFunction;
}


export const dispatch_onSessionUpdated = new ThunderDispatcher<OnSessionUpdated, '__onSessionUpdated'>('__onSessionUpdated');

/** The login response carried a Firebase custom token. Example: __onFirebaseListenerToken(token) signs the RTDB listener in. */
export interface OnFirebaseListenerToken {
	__onFirebaseListenerToken(token: string): void;
}

/** The app session is gone. Example: __onFirebaseListenerSignOut() signs the RTDB listener out. */
export interface OnFirebaseListenerSignOut {
	__onFirebaseListenerSignOut(): void;
}

export const dispatch_onFirebaseListenerToken = new ThunderDispatcher<OnFirebaseListenerToken, '__onFirebaseListenerToken'>('__onFirebaseListenerToken');
export const dispatch_onFirebaseListenerSignOut = new ThunderDispatcher<OnFirebaseListenerSignOut, '__onFirebaseListenerSignOut'>('__onFirebaseListenerSignOut');
export const StorageKey_SessionTimeoutTimestamp = new StorageKey<number>(`storage-accounts__session-timeout`);

export class SessionKey_FE<Binder extends TypedKeyValue<string | number | 'account', any>> {
	private readonly key: Binder['key'];

	constructor(key: Binder['key']) {
		this.key = key;
	}

	get(): Binder['value'];
	get(defaultValue: Binder['value']): Binder['value'];
	get(defaultValue?: Binder['value']): Binder['value'] {
		// @ts-ignore
		const sessionData = ModuleFE_Session.sessionData;

		// No token yet, or logged out. An empty object is truthy — do not treat it as a decoded session.
		if (!sessionData || Object.keys(sessionData).length === 0)
			return defaultValue;

		if (!(this.key in sessionData) && !exists(defaultValue))
			throw new BadImplementationException(`Couldn't find key "${this.key}" in session data`);

		return sessionData[this.key] as Binder['value'] ?? defaultValue;
	}
}

type SessionDecoder = (sessionAsString: string) => Promise<TS_Object>;

export const sessionContentJWT: SessionDecoder = async (sessionAsString: string) => {
	return JwtTools.decode(sessionAsString);
};

class ModuleFE_Session_Class
	extends Module
	implements OnStorageKeyChangedListener, OnAuthRequiredListener {

	private sessionData?: TS_Object;
	sessionDecoder: SessionDecoder = sessionContentJWT;
	private sessionKey: ResolvableContent<string> = 'session-jwt';
	private StorageKey_SessionId!: StorageKey<string | undefined>;

	init() {
		this.StorageKey_SessionId = new StorageKey<string | undefined>(resolveContent(this.sessionKey));
		this.StorageKey_SessionId.onChange(async (sessionAsString) => {
			await this.onSessionUpdated(sessionAsString);
		});

		HttpClient.default.addDefaultHeader(HeaderKey_Authorization, () => {
			const sessionJWT = this.StorageKey_SessionId.get();
			if (!sessionJWT)
				return '';

			return `Bearer ${sessionJWT}`;
		});
		HttpClient.default.setDefaultOnError(async (httpException) => {
			if (httpException.responseCode === 401) {
				this.logWarning('Received 401 — clearing session');
				this.StorageKey_SessionId.delete();
				StorageKey_SessionTimeoutTimestamp.set(currentTimeMillis());
			}
		});
		HttpClient.default.setDefaultOnComplete(async (__, _, request) => {
			if (!request.getUrl().startsWith(HttpClient.default.getOrigin()!))
				return;

			const responseHeader = request.getResponseHeader(ResponseHeaderKey_JWTToken);
			if (responseHeader) {
				const sessionId = typeof responseHeader === 'string' ? responseHeader : responseHeader[0];
				this.logInfo(`[session-auth] auto-captured JWT from ${ResponseHeaderKey_JWTToken} header — url=${request.getUrl()}, jwt=${sessionId.slice(0, 8)}…`);
				this.StorageKey_SessionId.set(sessionId);
			}

			const firebaseHeader = request.getResponseHeader(ResponseHeaderKey_FirebaseToken);
			const firebaseToken = typeof firebaseHeader === 'string' ? firebaseHeader : firebaseHeader?.[0];
			if (firebaseToken)
				dispatch_onFirebaseListenerToken.dispatchAll(firebaseToken);
		});

		const firebaseToken = ModuleFE_Routing.getQueryParameter(QueryParam_FirebaseToken);
		if (firebaseToken) {
			setTimeout(() => ModuleFE_Routing.removeQueryParam(QueryParam_FirebaseToken), 5000);
			dispatch_onFirebaseListenerToken.dispatchAll(firebaseToken);
		}

		const prevSessionId = this.StorageKey_SessionId.get();
		let sessionId = ModuleFE_Routing.getQueryParameter(QueryParam_SessionId);
		if (sessionId) {
			setTimeout(() => ModuleFE_Routing.removeQueryParam(QueryParam_SessionId), 5000);
			this.StorageKey_SessionId.set(sessionId);
			if (sessionId === prevSessionId)
				this.onSessionUpdated(sessionId)
					.then(() => console.log('on session updated'))
					.catch(err => console.error('Error on session updated', err));

			return;
		}

		if (!prevSessionId) {
			queueMicrotask(() => void this.onSessionUpdated(undefined));
			return;
		}

		this.isSessionValid().then((sessionValid) => {
			// A new session can be stored during the check. Example: the page opens with the token of a fresh sign-in.
			if (this.StorageKey_SessionId.get() !== prevSessionId)
				return;

			if (!sessionValid)
				return this.StorageKey_SessionId.delete();

			this.onSessionUpdated(prevSessionId)
				.then(() => console.log('on session updated'))
				.catch(err => console.error('Error on session updated', err));
		});
	}

	setSessionKey(sessionKey: ResolvableContent<string>) {
		this.sessionKey = sessionKey;
	}

	async __onStorageKeyEvent(event: StorageEvent) {
		if (event.key !== this.StorageKey_SessionId.key)
			return;

		await this.onSessionUpdated(this.StorageKey_SessionId.get());
	}

	__onAuthRequiredListener() {
		this.StorageKey_SessionId.delete();
		StorageKey_SessionTimeoutTimestamp.set(currentTimeMillis());
	}

	private async onSessionUpdated(sessionAsString?: string) {
		// StorageKey.set fires onChange without await — a slower decode of an older JWT
		// must not clobber sessionData after a newer token was already stored.
		if (sessionAsString !== this.StorageKey_SessionId.get())
			return;

		if (sessionAsString)
			try {
				const decoded = await this.sessionDecoder(sessionAsString);
				if (sessionAsString !== this.StorageKey_SessionId.get())
					return;

				this.sessionData = decoded;
			} catch (e: any) {
				this.logError('Error decoding session data', e);
			}
		else {
			this.sessionData = undefined;
			dispatch_onFirebaseListenerSignOut.dispatchAll();
		}

		dispatch_onSessionUpdated.dispatchAll();
	}

	public hasSession() {
		return !!this.StorageKey_SessionId?.get();
	}

	/** Drop this origin's stored JWT without calling logout. */
	public clearLocalSession() {
		this.StorageKey_SessionId.delete();
	}

	public async isSessionValid() {
		const sessionToken = this.StorageKey_SessionId.get();
		if (!sessionToken)
			return false;

		return JwtTools.isJwtActive(sessionToken);
	}

	public getJWT = () => this.StorageKey_SessionId.get();

	/**
	 * Persist + decode a session JWT and wait until {@link sessionData} matches.
	 * Use after APIs that rotate the session in the response body (`jwtToken`) — the
	 * `X-Auth-Token` header path is fire-and-forget via StorageKey.onChange.
	 */
	public applySessionJwt = async (jwt: string) => {
		this.StorageKey_SessionId.set(jwt);
		await this.onSessionUpdated(jwt);
	};
}

export const ModuleFE_Session = new ModuleFE_Session_Class();