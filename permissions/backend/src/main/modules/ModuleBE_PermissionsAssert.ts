/*
 * Permissions management system, define access level for each of
 * your server apis, and restrict users by giving them access levels
 *
 * Copyright (C) 2020 Adam van der Kruk aka TacB0sS
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {Module} from '@nu-art/ts-common';
import {HttpCodes} from '@nu-art/api-types';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import type {ServerApi_Middleware} from '@nu-art/http-server';
import {CollectSessionData, SessionKey_Account_BE} from '@nu-art/user-account-backend';
import type {DatabaseDef_AccessGroup} from '@nu-art/permissions-shared';
import {AccessScope_Self, attachReadBucket, DatabaseDef_UserPermissions, SessionData_StrictMode} from '@nu-art/permissions-shared';
import {MemKey_UserAccessChangedAt, MemKey_UserAccessIds, MemKey_UserEntityContexts, MemKey_UserScopePermissions} from '../consts.js';
import type {PermissionScope} from '@nu-art/permissions-shared';
import {PermissionScope_Collection, PermissionScope_ServiceAccount} from '@nu-art/permissions-shared';
import {ModuleBE_CollectionActions} from '@nu-art/db-api-backend';
import type {PermissionAssertionContext} from '../assertion-types.js';
import {ModuleBE_UserPermissionsDB} from '../_entity/user-permissions/ModuleBE_UserPermissionsDB.js';

type Config = {
	strictMode?: boolean
}

export class ModuleBE_PermissionsAssert_Class
	extends Module<Config>
	implements CollectSessionData<SessionData_StrictMode> {

	readonly LoadPermissionsMiddleware: ServerApi_Middleware = async () => {
		const account = SessionKey_Account_BE.get();

		const permissionsId = stringToUniqueId<DatabaseDef_UserPermissions['dbKey']>(account._id);
		// Consented unmanipulated read: a caller must load their own permissions to establish
		// the access context (MemKey_UserAccessIds, set below) — the access filter that
		// query.unique would apply depends on exactly that context, so it cannot gate this load.
		const entity = await ModuleBE_UserPermissionsDB.query.uniqueUnmanipulated(permissionsId);
		MemKey_UserScopePermissions.set(entity?.scopeEntries ?? []);
		MemKey_UserAccessChangedAt.set({all: entity?.accessChangedAt, collections: entity?.collectionAccessChangedAt});

		const personalGroupId = stringToUniqueId<DatabaseDef_AccessGroup['dbKey']>(account._id);
		MemKey_UserAccessIds.set(attachReadBucket(entity?.accessIds ?? {[AccessScope_Self]: [personalGroupId]}));
	};

	async __collectSessionData(): Promise<SessionData_StrictMode> {
		return {key: 'strictMode', value: {isStrictMode: !!this.config?.strictMode}};
	}

	assertScopePermission(scope: PermissionScope, requiredValue: string): void {
		const userPerms = MemKey_UserScopePermissions.get();
		const prefix = scope.key + ':';
		const requiredIdx = scope.values.indexOf(requiredValue);
		if (requiredIdx === -1)
			throw HttpCodes._5XX.SERVICE_UNAVAILABLE(`Unknown permission value '${requiredValue}' for scope '${scope.key}'`);

		let bestIdx = -1;
		let bestValue = '';
		for (const entry of userPerms) {
			if (!entry.startsWith(prefix))
				continue;

			const value = entry.substring(prefix.length);
			const idx = scope.values.indexOf(value);
			if (idx > bestIdx) {
				bestIdx = idx;
				bestValue = value;
			}
		}

		if (bestIdx === -1)
			throw HttpCodes._4XX.FORBIDDEN(`No access for scope: ${scope.key}`);

		if (bestIdx < requiredIdx) {
			this.logErrorBold(`scope permission denied: ${scope.key} (has: ${bestValue}, needs: ${requiredValue})`);
			throw HttpCodes._4XX.FORBIDDEN(`Insufficient access for scope: ${scope.key}`);
		}
	}

	protected init() {
		super.init();
		ModuleBE_CollectionActions.setUpgradeGuard(() => this.assertCollectionUpgrade());
	}

	/** A collection upgrade writes outside the document access rules, so the caller needs collection:upgrade and service-account:run. */
	assertCollectionUpgrade(): void {
		this.assertScopePermission(PermissionScope_Collection, 'upgrade');
		this.assertScopePermission(PermissionScope_ServiceAccount, 'run');
	}

	createAssertionContext(): PermissionAssertionContext {
		const userPerms = MemKey_UserScopePermissions.get();
		const entityContexts = MemKey_UserEntityContexts.get();

		return {
			hasScope: (scope: PermissionScope, value: string): boolean => {
				const prefix = scope.key + ':';
				const entry = userPerms.find(p => p.startsWith(prefix));
				if (!entry)
					return false;

				const userValue = entry.substring(prefix.length);
				const requiredIdx = scope.values.indexOf(value);
				if (requiredIdx === -1)
					return false;

				const userIdx = scope.values.indexOf(userValue);
				return userIdx >= requiredIdx;
			},

			ownsEntity: async (pointer) => {
				return entityContexts.some(ctx => ctx.dbKey === pointer.dbKey && ctx.id === pointer.id);
			},

			and: async (...predicates) => {
				const results = await Promise.all(predicates);
				return results.every(r => r);
			},

			or: async (...predicates) => {
				const results = await Promise.all(predicates);
				return results.some(r => r);
			},
		};
	}
}

export const ModuleBE_PermissionsAssert = new ModuleBE_PermissionsAssert_Class();
