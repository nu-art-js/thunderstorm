/*
 * Firebase is a simpler Typescript wrapper to all of firebase services.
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

export * from './auth/firebase-session.js';
export * from './auth/FirebaseSession_Admin.js';

export * from './database/DatabaseWrapperBE.js';
export * from './storage/types.js';

export * from './mongo/collection-hooks.js';
export * from './mongo/consts.js';
export * from './mongo/MongoCollection.js';
export * from './mongo/MongoInterface.js';
export * from './mongo/MongoWrapperBE.js';
export * from './mongo/mongo-client-options.js';
export * from './mongo/mongo-transient-rejection.js';
export {ENV_TEST_ISOLATION_ID, qualifyTestMongoDbName} from './mongo/test-isolation.js';
export * from './mongo/upgrade-write.js';

export * from './push/PushMessagesWrapperBE.js';
export * from './push/types.js';

export * from './storage/StorageWrapperBE.js';

export * from './functions/ModuleBE_BaseFunction.js';
export * from './functions/ModuleBE_ExpressFunction_Class.js';
export * from './functions/ModuleBE_FirebaseDBListener.js';
export * from './functions/ModuleBE_FirebaseScheduler.js';
export * from './functions/ModuleBE_Scheduler.js';
export * from './functions/ModuleBE_PubSubFunction.js';
export * from './functions/ModuleBE_StorageListener.js';

export * from './ModuleBE_Firebase.js';
export {lockedOperation, OperationLockedException} from './tools/lock-operation.js';
