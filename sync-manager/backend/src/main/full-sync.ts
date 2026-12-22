/*
 * @nu-art/sync-manager-backend — when a browser re-downloads a whole collection
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {exists} from '@nu-art/ts-common';

/**
 * Full sync when the browser holds nothing yet, when deleted rows it may hold were purged, or when the caller's access to the
 * collection changed after the browser's stamp.
 * Example: Harel's browser holds `mcp-clients` at 900; Adam unshares Work Cursor from Nu-Art at 1000, so Harel gets a full sync.
 */
export const needsFullSync = (
	browserLastUpdated: number,
	remote: {lastUpdated: number; oldestDeleted?: number},
	callerAccessChangedAt?: number,
): boolean =>
	browserLastUpdated === 0 && remote.lastUpdated > 0
	|| exists(remote.oldestDeleted) && remote.oldestDeleted > browserLastUpdated
	|| (callerAccessChangedAt ?? 0) > browserLastUpdated;
