/*
 * @nu-art/backup-backend - Backup scheduler (Firebase scheduled function)
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {ModuleBE_FirebaseScheduler} from '@nu-art/firebase-backend';
import {ModuleBE_BackupDocDB} from './ModuleBE_BackupDocDB.js';
import {asSystem} from '@nu-art/document-access-backend';

class ModuleBE_BackupScheduler_Class
	extends ModuleBE_FirebaseScheduler {

	constructor() {
		super();
		this.setSchedule('every 24 hours');
		this.setDefaultConfig({timeoutSeconds: 540, maxInstances: 1, memory: '2GB'});
	}

	onScheduledEvent = async (): Promise<void> => {
		this.logInfoBold(`Running function ${this.getName()}`);
		await asSystem(() => ModuleBE_BackupDocDB.initiateBackup(true));
	};
}

export const ModuleBE_BackupScheduler = new ModuleBE_BackupScheduler_Class();
