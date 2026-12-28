/*
 * One page build goes to several environments. Each deployed page must read the config of its own environment.
 */
import {expect} from 'chai';
import {createContext, runInContext} from 'vm';
import {ModuleKind, transpileModule} from 'typescript';
import {
	assertPageReadsEnvConfig,
	hostingConfigSource,
	hostingIndexWithEnvConfig
} from '../../../main/units/implementations/firebase/hosting-env-config.js';

const Staging = {configUrl: 'https://staging.example/config.json'};
const Prod = {configUrl: 'https://prod.example/config.json'};
const Html = '<!DOCTYPE html>\n<html>\n<head>\n\t<script>firstScript = typeof __HOSTING_ENV_CONFIG__;</script>\n</head>\n<body></body>\n</html>';

/** Runs the scripts of the page, then the config.ts of the build, and returns the config the page gets. */
function configOnPage(html: string, builtFor?: object) {
	const page = createContext({exports: {}});
	for (const [, script] of html.matchAll(/<script>(.*?)<\/script>/gs))
		runInContext(script, page);

	const source = transpileModule(hostingConfigSource(builtFor), {compilerOptions: {module: ModuleKind.CommonJS}}).outputText;
	runInContext(source, page);
	return {config: JSON.parse(runInContext('JSON.stringify({value: exports.config})', page)).value, firstScript: page.firstScript};
}

describe('Hosting environment config', () => {
	it('gives a page built for staging the production config when it is deployed to production', () => {
		expect(configOnPage(hostingIndexWithEnvConfig(Html, Prod), Staging).config).to.deep.equal(Prod);
	});

	it('uses the config it was built with when nothing was deployed', () => {
		expect(configOnPage(Html, Staging).config).to.deep.equal(Staging);
	});

	it('does not fall back to the built config when the target environment has none', () => {
		expect(configOnPage(hostingIndexWithEnvConfig(Html, undefined), Staging).config).to.equal(undefined);
	});

	it('is set before the first script of the page', () => {
		expect(configOnPage(hostingIndexWithEnvConfig(Html, Prod), Staging).firstScript).to.equal('object');
	});

	it('keeps values that could break the page or the replacement', () => {
		const odd = {text: '</script><b>$& $1 "quoted"'};
		expect(configOnPage(hostingIndexWithEnvConfig(Html, odd), Staging).config).to.deep.equal(odd);
	});

	it('refuses a page without a head', () => {
		expect(() => hostingIndexWithEnvConfig('<html></html>', Prod)).to.throw('no <head>');
	});

	it('refuses a page that would ignore the config of its environment', () => {
		expect(() => assertPageReadsEnvConfig(['const config = {};'], Prod, 'app:v1')).to.throw('app:v1');
		expect(() => assertPageReadsEnvConfig(['other();', hostingConfigSource(Staging)], Prod, 'app:v2')).not.to.throw();
		expect(() => assertPageReadsEnvConfig(['const config = {};'], undefined, 'app:v3')).not.to.throw();
		expect(() => assertPageReadsEnvConfig(['const config = {};'], {}, 'app:v4')).not.to.throw();
	});
});
