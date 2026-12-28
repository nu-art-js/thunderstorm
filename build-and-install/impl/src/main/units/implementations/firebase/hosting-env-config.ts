/**
 * One page build is deployed to several environments, so the environment's config cannot live only inside the build.
 * The deploy writes the target environment's config into index.html, and the page's config.ts reads it from there.
 * Without a deploy (a local launch, a direct build) config.ts uses the config of the environment it was built for.
 */
import {BadImplementationException, TS_Object} from '@nu-art/ts-common';

/** The global that index.html sets and config.ts reads. */
export const CONST_HostingEnvConfigGlobal = '__HOSTING_ENV_CONFIG__';

/**
 * The content of the generated `src/main/config.ts`.
 *
 * @example
 * hostingConfigSource({configUrl: 'https://staging.example/config.json'});
 */
export function hostingConfigSource(envConfig?: TS_Object): string {
	return [
		`const builtConfig = ${JSON.stringify(envConfig, null, 2)};`,
		`const deployed = globalThis as unknown as { ${CONST_HostingEnvConfigGlobal}?: { config: typeof builtConfig } };`,
		`export const config = deployed.${CONST_HostingEnvConfigGlobal} ? deployed.${CONST_HostingEnvConfigGlobal}.config : builtConfig;`,
		'',
	].join('\n');
}

/**
 * Adds the target environment's config to a built index.html, ahead of every other script.
 *
 * @example
 * hostingIndexWithEnvConfig('<html><head></head></html>', {configUrl: 'https://prod.example/config.json'});
 */
export function hostingIndexWithEnvConfig(html: string, envConfig?: TS_Object): string {
	// A "<" in a value could otherwise close the script tag.
	const value = JSON.stringify({config: envConfig}).replace(/</g, '\\u003c');
	const script = `<script>globalThis.${CONST_HostingEnvConfigGlobal} = ${value};</script>`;
	const head = /<head(\s[^>]*)?>/i;
	if (!head.test(html))
		throw new BadImplementationException('The built index.html has no <head>, so the environment config cannot be added to it.');

	return html.replace(head, tag => `${tag}\n\t${script}`);
}

/**
 * Refuses a page that would ignore the config of the environment it is deployed to.
 * That is a page built before config.ts could read index.html, or by an older copy of BAI.
 *
 * @param scripts The content of the built script files.
 */
export function assertPageReadsEnvConfig(scripts: string[], envConfig: TS_Object | undefined, packageLabel: string) {
	if (!Object.keys(envConfig ?? {}).length || scripts.some(script => script.includes(CONST_HostingEnvConfigGlobal)))
		return;

	throw new BadImplementationException(`The page in ${packageLabel} still carries the config of the environment it was built for. Build a new version and deploy that one.`);
}
