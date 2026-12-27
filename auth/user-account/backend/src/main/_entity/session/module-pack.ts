import {Module} from '@nu-art/ts-common';
import {ModuleBE_SessionDB} from './ModuleBE_SessionDB.js';
import {ModuleBE_JWT} from './ModuleBE_JWT.js';

/** ModuleBE_JWT is listed so a session handler can register before SessionDB.init. init subscribes rotateSecrets. */
export const ModulePackBE_SessionDB: Module[] = [ModuleBE_JWT, ModuleBE_SessionDB];