/*
 * @nu-art/api-types - Shared API and error types for HTTP client and server
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {HttpMethod, type ApiDefResolver, type QueryApi} from './api-types.js';

/** Process liveliness. Storm serves this on GET / unless the app opts out. Ungated only when the product filter excludes this ApiDef. */
export type RootLiveliness = {
	ok: true;
	app: string;
	version: string;
};

export type API_Root = {
	liveliness: QueryApi<RootLiveliness>;
};

export const ApiDef_Root: ApiDefResolver<API_Root> = {
	liveliness: {method: HttpMethod.GET, path: '/'},
};
