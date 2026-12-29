/*
 * Database API infrastructure library for Thunderstorm.
 *
 * Backend modules and services for database API operations.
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

export type {BaseDBDefBE, BaseDBDefBE_Dependency, DBApiBEConfigShape, PostWriteProcessingDataShape, PreWriteInterceptor, PostWriteInterceptor, QueryInterceptor, PreDeleteInterceptor} from './backend-types.js';
export type {CrudJoinHopSpec, CrudJoinQuerySpec, CrudJoinRow} from './join-query-types.js';
export {drainBackground, settleBackground, trackBackground} from './background-work.js';
export {ensureBootIndices} from './ensure-boot-indices.js';
export {ModuleBE_BaseDB, BaseDBApiConfig, DBApiConfig, RuntimeBE_ModulesDB, UpgradeWriteAttempts} from './ModuleBE_BaseDB.js';
export type {CollectionUpgradeReport} from './ModuleBE_BaseDB.js';
export {migrateCollection} from './migrate-collection.js';
export {ModuleBE_BaseApi_Class, createApisForDBModule, RuntimeBE_ModulesAPI} from './ModuleBE_BaseApi.js';
export type {DBApiBEConfig, DBEntityDependencies, DBEntityDependencyError, EntityDependencyCollection, OnCollectionUpgraded} from './storm-stubs.js';
export {getModuleBEConfig, dispatch_CollectEntityDependencies, dispatch_OnCollectionUpgraded} from './storm-stubs.js';
export {isWriteConflict, retryOnConflict} from './retry-on-write-conflict.js';
export {ModuleBE_CollectionActions, ModuleBE_CollectionActions_Class, collectionUpgradeFailures} from './ModuleBE_CollectionActions.js';
export type {CollectionUpgradeGuard, CollectionUpgradeFailure} from './ModuleBE_CollectionActions.js';
