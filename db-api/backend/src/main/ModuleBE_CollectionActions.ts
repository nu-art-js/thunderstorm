/*
 * @nu-art/db-api-backend - Collection-level actions (upgrade, dependency checks)
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {_keys, ApiException, filterInstances, LogLevel, merge, Module, RuntimeModules} from '@nu-art/ts-common';
import {ApiHandler} from '@nu-art/http-server';
import {ApiDef_CollectionActions, CollectionActions_Check, CollectionActions_Upgrade} from '@nu-art/db-api-shared';
import {type CollectionUpgradeReport, ModuleBE_BaseDB} from './ModuleBE_BaseDB.js';
import {dispatch_CollectEntityDependencies} from './storm-stubs.js';

/** Throws when the caller may not upgrade collections. */
export type CollectionUpgradeGuard = () => void | Promise<void>;

/** A collection the upgrade did not finish, and why. */
export type CollectionUpgradeFailure = {dbKey: string; error?: string; invalid: number; changed: number};

/** Collections that threw, or that left invalid or changing rows on their old version. */
export function collectionUpgradeFailures(reports: readonly CollectionUpgradeReport[], errors: readonly {dbKey: string; error: string}[]): CollectionUpgradeFailure[] {
	return [
		...errors.map(({dbKey, error}) => ({dbKey, error, invalid: 0, changed: 0})),
		...reports
			.filter(report => report.invalid.length > 0 || report.changed.length > 0)
			.map(report => ({dbKey: report.dbKey, invalid: report.invalid.length, changed: report.changed.length})),
	];
}

const noUpgradeGuard: CollectionUpgradeGuard = () => {
	throw new ApiException(403, 'Collection upgrade is closed: no upgrade guard is registered');
};

export class ModuleBE_CollectionActions_Class
	extends Module {

	private upgradeGuard: CollectionUpgradeGuard = noUpgradeGuard;

	constructor() {
		super();
		this.setMinLevel(LogLevel.Verbose);
	}

	/**
	 * The upgrade writes outside the document access rules, so it runs only past this guard.
	 * Without a registered guard every upgrade call is refused. The permissions package registers one.
	 */
	setUpgradeGuard(guard: CollectionUpgradeGuard) {
		this.upgradeGuard = guard;
	}

	private async getUpgradableModules(limitKeys: string[], forceUpgrade?: boolean): Promise<ModuleBE_BaseDB<any>[]> {
		const filterModule = async (_module: Module) => {
			const module = _module as ModuleBE_BaseDB<any>;
			const dbKey = module?.dbDef?.dbKey;
			if (!dbKey)
				return undefined;

			if ((module as ModuleBE_BaseDB<any> & { advisorCollectionModule: boolean }).advisorCollectionModule)
				return undefined;

			if (limitKeys.length > 0 && !limitKeys.includes(dbKey))
				return undefined;

			const isUpToDate = await module.isCollectionUpToDate();
			return (!isUpToDate || forceUpgrade) ? module : undefined;
		};
		const allModules = RuntimeModules().all;
		return filterInstances(await Promise.all(allModules.map(filterModule)));
	}

	@ApiHandler(ApiDef_CollectionActions.upgrade.collections)
	async upgradeCollections(req: CollectionActions_Upgrade['collections']['request']): Promise<CollectionActions_Upgrade['collections']['response']> {
		await this.upgradeGuard();
		this.logInfo(`Upgrade - Collections${req.force ? ', Forcefully' : ''}`);
		if (req.dbKeys.length)
			this.logInfo(`Limited to ${req.dbKeys.length} collections:`, req.dbKeys.join(', '));
		else
			this.logInfo('No collection limit');

		const modules = await this.getUpgradableModules(req.dbKeys, req.force);
		this.logInfo(`Will upgrade ${modules.length} modules`);

		// One collection that fails does not stop the rest. The call fails at the end and names each one.
		const reports: CollectionUpgradeReport[] = [];
		const errors: {dbKey: string; error: string}[] = [];
		for (const module of modules) {
			try {
				reports.push(await module.upgradeCollection(req.force));
			} catch (e: any) {
				this.logError(`Upgrade of '${module.dbDef.dbKey}' failed`, e);
				errors.push({dbKey: module.dbDef.dbKey, error: e instanceof Error ? e.message : String(e)});
			}
		}

		const failures = collectionUpgradeFailures(reports, errors);
		if (failures.length)
			throw new ApiException(500, `Collection upgrade did not finish: ${JSON.stringify(failures)}`);
	}

	@ApiHandler(ApiDef_CollectionActions.upgrade.all)
	async upgradeAll(req: CollectionActions_Upgrade['all']['request']): Promise<CollectionActions_Upgrade['all']['response']> {
		this.logInfo('Upgrade - All');
		await this.upgradeCollections({dbKeys: [], force: req.force});
	}

	@ApiHandler(ApiDef_CollectionActions.check.usage)
	async checkUsage(req: CollectionActions_Check['usage']['request']): Promise<CollectionActions_Check['usage']['response']> {
		this.logInfo(`Checking usage for ${req.itemIds.length} items under the "${req.dbKey}" collection`);
		const dependencies = await dispatch_CollectEntityDependencies.dispatchModuleAsync(req.dbKey, req.itemIds);
		const filtered = filterInstances(dependencies);
		if (!filtered.length)
			return {dependencies: undefined};

		const merged = filtered.reduce((acc, dependency) => merge(acc, dependency));
		const dependenciesAmount = _keys(merged.dependencyMap).length;
		return {dependencies: dependenciesAmount ? merged : undefined};
	}
}

export const ModuleBE_CollectionActions = new ModuleBE_CollectionActions_Class();
