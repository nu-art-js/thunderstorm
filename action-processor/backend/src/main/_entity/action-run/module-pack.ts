/*
 * @nu-art/action-processor-backend — ActionRun module pack
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {createApisForDBModule} from '@nu-art/db-api-backend';
import {ModuleBE_ActionRunDB} from './ModuleBE_ActionRunDB.js';

// Query stays on the generic API so the screen can read. Writes and deletes are refused in ModuleBE_ActionRunDB unless the processor is saving.
export const ModulePackBE_ActionRun = [ModuleBE_ActionRunDB, createApisForDBModule(ModuleBE_ActionRunDB)];
