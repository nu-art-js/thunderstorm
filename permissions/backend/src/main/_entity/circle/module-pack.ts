import {Module} from '@nu-art/ts-common';
import {createApisForDBModule} from '@nu-art/db-api-backend';
import {ModuleBE_CircleDB} from './ModuleBE_CircleDB.js';
import {ModuleBE_CircleMemberDB} from './ModuleBE_CircleMemberDB.js';
import {ModuleBE_Circles} from './ModuleBE_Circles.js';

export const ModulePackBE_Circles: Module[] = [
	ModuleBE_CircleDB,
	createApisForDBModule(ModuleBE_CircleDB),
	ModuleBE_CircleMemberDB,
	createApisForDBModule(ModuleBE_CircleMemberDB),
	ModuleBE_Circles,
];
