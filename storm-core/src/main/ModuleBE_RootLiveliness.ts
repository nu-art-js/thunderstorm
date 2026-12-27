/*
 * Thunderstorm is a full web app framework!
 *
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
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

import {existsSync, readFileSync} from 'fs';
import {resolve} from 'path';
import {ApiDef_Root, type API_Root, type RootLiveliness} from '@nu-art/api-types';
import {ApiHandler} from '@nu-art/http-server';
import {BadImplementationException, Module} from '@nu-art/ts-common';

export const DefaultAppName_RootLiveliness = 'thunderstorm';
export const FileName_VersionApp = 'version-app.json';

function isVersionAppFile(value: unknown): value is { version: string } {
	if (typeof value !== 'object' || value === null)
		return false;

	if (!('version' in value))
		return false;

	return typeof value.version === 'string' && value.version.length > 0;
}

/**
 * Reads the BAI-written app version. Cloud Run copies dist to `/app`, so the
 * file is `version-app.json` at cwd. Local source trees keep it in `src/main`.
 */
export function readAppVersion(root: string): string {
	const candidates = [
		resolve(root, FileName_VersionApp),
		resolve(root, 'src/main', FileName_VersionApp),
	];
	const path = candidates.find(candidate => existsSync(candidate));
	if (!path)
		throw new BadImplementationException(`Missing ${FileName_VersionApp} under ${root}`);

	const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
	if (!isVersionAppFile(parsed))
		throw new BadImplementationException(`${path} has no version`);

	return parsed.version;
}

/**
 * GET / liveliness. Storm constructs this unless the app sets
 * `rootLiveliness: false`. The route is a normal ApiDef: session middleware
 * skips it only when the product filter excludes `ApiDef_Root.liveliness`.
 */
export class ModuleBE_RootLiveliness_Class
	extends Module {

	private readonly appName: string;

	constructor(appName: string = DefaultAppName_RootLiveliness) {
		super();
		this.appName = appName;
	}

	@ApiHandler(ApiDef_Root.liveliness)
	async liveliness(_params: API_Root['liveliness']['Params']): Promise<RootLiveliness> {
		return {
			ok: true,
			app: this.appName,
			version: readAppVersion(process.cwd()),
		};
	}
}
