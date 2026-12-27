/*
 * @nu-art/document-access-backend - Connects every collection to its access rule
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {Module} from '@nu-art/ts-common';
import type {DB_Prototype} from '@nu-art/db-api-shared';
import {type ModuleBE_BaseDB, RuntimeBE_ModulesDB} from '@nu-art/db-api-backend';
import {type AccessContextResolver, wireDocumentAccess} from './enforcement.js';

/**
 * Stamps and checks the documents of every collection in the app.
 * An app without the permissions module adds this module, gives each collection a rule and sets `MemKey_UserAccessIds` per request.
 */
export class ModuleBE_DocumentAccess_Class
	extends Module {

	private readonly accessResolvers = new Map<string, AccessContextResolver<any>>();
	private readonly moduleScopeKeys = new Map<string, string[]>();
	private readonly wired = new WeakSet<ModuleBE_BaseDB<any>>();

	protected init(): void {
		super.init();
		this.wireAllModules();
	}

	/** The rule of one collection: which groups get access to a new document. */
	setAccessContextResolver<Database extends DB_Prototype>(
		dbModule: ModuleBE_BaseDB<Database>,
		resolver: AccessContextResolver<Database>,
		scopeKeys?: string[]
	): void {
		this.accessResolvers.set(dbModule.dbDef.dbKey, resolver);
		if (scopeKeys)
			this.moduleScopeKeys.set(dbModule.dbDef.dbKey, scopeKeys);
	}

	/** A collection is connected once, also when more than one module asks for it. */
	wireAllModules(): void {
		for (const dbModule of RuntimeBE_ModulesDB()) {
			if (this.wired.has(dbModule))
				continue;

			this.wired.add(dbModule);
			const dbKey = dbModule.dbDef.dbKey;
			wireDocumentAccess(
				dbModule,
				() => this.accessResolvers.get(dbKey),
				() => this.moduleScopeKeys.get(dbKey)
			);
		}
	}
}

export const ModuleBE_DocumentAccess = new ModuleBE_DocumentAccess_Class();
