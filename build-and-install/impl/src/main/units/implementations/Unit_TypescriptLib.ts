import * as fs from 'fs';
import {copyFileSync, existsSync, promises as _fs, readdirSync, statSync} from 'fs';
import {
	__stringify,
	arrayToMap,
	BadImplementationException,
	ImplementationMissingException,
	LogLevel,
	merge,
	NotImplementedYetException,
	RecursivePartial,
	TypedMap
} from '@nu-art/ts-common';
import {UnitPhaseImplementor} from '../../core/types.js';
import {preparePackageJsonForPublish} from './publish-package-json.js';
import {CONST_BaiConfig, CONST_FirebaseJSON, CONST_FirebaseRC, CONST_PackageJSON, CONST_PackageJSONTemplate, CONST_TS_CONFIG} from '../../config/consts.js';
import {Commando_Basic, Commando_NVM, CommandoException} from '@nu-art/commando';
import {resolve, resolve as pathResolve} from 'path';
import {Unit_PackageJson, Unit_PackageJson_Config} from './Unit_PackageJson.js';
import {
	Phase_CheckCyclicImports,
	Phase_Compile,
	Phase_ExtractDynamicDeps,
	Phase_Lint,
	Phase_MapExports,
	Phase_PreCompile,
	Phase_PrintDependencyTree,
	Phase_Publish,
	Phase_Test,
	Phase_ToESM
} from '../../phases/definitions/consts.js';
import {ProjectUnit_RuntimeContext} from '../base/ProjectUnit.js';
import {glob} from 'node:fs/promises';
import {TestType, TestTypes} from '../../core/params.js';
import {DEFAULT_TEMPLATE_PATTERN, FileSystemUtils} from '@nu-art/ts-common/utils/FileSystemUtils';
import path from 'node:path';
import {ExportMapper} from '../../exports/ExportMapper.js';
import {TsConfig} from '../base/types.js';
import {mongoTestContainerRunCommand, mongoTestReplicaSetCommand} from './firebase/mongo-emulator.js';

const viteTestPortPoolStart = 5173;
const viteTestPortPoolSpan = 200;
const sharedPlaywrightViteConfig = '_thunderstorm/ui-test-harness/vite.config.ts';
const sharedPlaywrightConfig = '_thunderstorm/ui-test-harness/playwright.config.ts';

const quoteShell = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;


export type Unit_TypescriptLib_Config = Unit_PackageJson_Config & {
	customESLintConfig: boolean;
	customTSConfig: boolean;
	hasSelfHotReload: boolean
	output: string;
};

const assets = [
	'*.json',
	'*.scss',
	'*.svg',
	'*.png',
	'*.jpg',
	'*.jpeg',
	'*.rules',
	'*._ts',
	'*.gif',
	'*.csv',
	'*.yaml',
	'dockerfile',
	'dockerfile-*',
];


const defaultTestPatterns: Record<TestType, string> = {
	pure: '**/*.test.ts',
	firebase: '**/*.test.firebase.ts',
	ui: '**/*.test.ui.ts',
	mobile: '**/*.test.mobile.ts',
	playwright: '**/*.test.playwright.ts'
};
/** Node process isolation — opt-in by filename, not a -tt type. Mocha stays the default. */
const nodeTestPatterns: Partial<Record<TestType, string>> = {
	pure: '**/*.test.node.ts',
	firebase: '**/*.test.firebase.node.ts',
};

function isNodeTestFile(file: string): boolean {
	const base = file.replace(/^['"]|['"]$/g, '');
	return base.endsWith('.test.node.ts') || base.endsWith('.test.firebase.node.ts');
}

async function globQuotedTestFiles(config: Unit_TypescriptLib_Config, pattern: string): Promise<string[]> {
	const files: string[] = [];
	for await (const file of glob(resolve(config.fullPath, 'src/test', pattern), {}))
		files.push(`'${path.relative(config.fullPath, file)}'`);
	return files;
}
const CONST_ESM_PREFIX = 'export NODE_OPTIONS=\'--import data:text/javascript,import%20%7B%20register%20%7D%20from%20%22node%3Amodule%22%3B%20import%20%7B%20pathToFileURL%20%7D%20from%20%22node%3Aurl%22%3B%20register%28%22ts-node%2Fesm%22%2C%20pathToFileURL%28%22.%2F%22%29%29%3B\'';
const NodeTestGlobals = 'data:text/javascript,' + encodeURIComponent([
	'import {after, afterEach, before, beforeEach, describe, it} from "node:test";',
	'function isolationId() {',
	'  const file = process.argv.find((a) => a.includes(".test.")) || ("pid" + process.pid);',
	'  let h = 2166136261;',
	'  for (let i = 0; i < file.length; i++) h = Math.imul(h ^ file.charCodeAt(i), 16777619);',
	'  return "t" + (h >>> 0).toString(16);',
	'}',
	'const iso = isolationId();',
	'process.env.TS_TEST_ISOLATION_ID = iso;',
	'process.env.GCLOUD_PROJECT = iso;',
	'process.env.GOOGLE_CLOUD_PROJECT = iso;',
	'if (process.env.FIREBASE_CONFIG) {',
	'  try {',
	'    const cfg = JSON.parse(process.env.FIREBASE_CONFIG);',
	'    cfg.projectId = iso;',
	'    process.env.FIREBASE_CONFIG = JSON.stringify(cfg);',
	'  } catch (e) {}',
	'}',
	'const suiteBoxes = [{ms: 0}];',
	'function currentBox() { return suiteBoxes[suiteBoxes.length - 1]; }',
	'function limitOf(own, suite) { return own.ms == null ? suite.ms : own.ms; }',
	'function arm(ms, fail) {',
	'  if (!(ms > 0)) return undefined;',
	'  return setTimeout(() => fail(new Error("Timeout of " + ms + "ms exceeded")), ms);',
	'}',
	'function bindTest(fn, own, suite) {',
	'  if (fn.length > 0) {',
	'    return function(t) {',
	'      return new Promise((resolve, reject) => {',
	'        let timer;',
	'        let settled = false;',
	'        const clear = () => { if (timer) clearTimeout(timer); };',
	'        function done(err) {',
	'          if (settled) return;',
	'          settled = true;',
	'          clear();',
	'          if (err) reject(err instanceof Error ? err : new Error(String(err)));',
	'          else resolve();',
	'        }',
	'        const ctx = {',
	'          timeout(ms) { own.ms = ms; clear(); timer = arm(ms, done); },',
	'          skip() { clear(); t.skip(); }',
	'        };',
	'        timer = arm(limitOf(own, suite), done);',
	'        try { fn.call(ctx, done); } catch (e) { done(e); }',
	'      });',
	'    };',
	'  }',
	'  return function(t) {',
	'    let timer;',
	'    let fail;',
	'    const timed = new Promise((_, reject) => { fail = reject; });',
	'    const clear = () => { if (timer) clearTimeout(timer); };',
	'    const ctx = {',
	'      timeout(ms) { own.ms = ms; clear(); timer = arm(ms, fail); },',
	'      skip() { clear(); t.skip(); }',
	'    };',
	'    timer = arm(limitOf(own, suite), fail);',
	'    let result;',
	'    try { result = fn.call(ctx, t); }',
	'    catch (e) { clear(); throw e; }',
	'    if (result && typeof result.then === "function") return Promise.race([result, timed]).finally(clear);',
	'    clear();',
	'    return result;',
	'  };',
	'}',
	'function chain(register, kind, name, options, fn) {',
	'  let title = name;',
	'  let opts = options;',
	'  let body = fn;',
	'  if (typeof name === "function") { body = name; title = undefined; opts = undefined; }',
	'  else if (typeof options === "function") { body = options; opts = undefined; }',
	'  const suite = currentBox();',
	'  const own = {ms: null};',
	'  if (kind === "suite") {',
	'    const user = body;',
	'    const nested = {ms: suite.ms};',
	'    body = function(t) {',
	'      suiteBoxes.push(nested);',
	'      try {',
	'        return user.call({ timeout(ms) { nested.ms = ms; }, skip() { t.skip(); } }, t);',
	'      } finally { suiteBoxes.pop(); }',
	'    };',
	'    if (title === undefined) register(body);',
	'    else if (opts === undefined) register(title, body);',
	'    else register(title, opts, body);',
	'    return { timeout(ms) { nested.ms = ms; return this; } };',
	'  } else {',
	'    const bound = bindTest(body, own, suite);',
	'    if (title === undefined) register(bound);',
	'    else if (opts === undefined) register(title, bound);',
	'    else register(title, opts, bound);',
	'    return { timeout(ms) { own.ms = ms; return this; } };',
	'  }',
	'}',
	'function wrap(register, kind) {',
	'  const wrapped = (name, options, fn) => chain(register, kind, name, options, fn);',
	'  for (const key of ["skip", "todo", "only"]) {',
	'    if (typeof register[key] === "function") {',
	'      const child = register[key];',
	'      wrapped[key] = (name, options, fn) => chain(child, kind, name, options, fn);',
	'    }',
	'  }',
	'  return wrapped;',
	'}',
	'Object.assign(globalThis, {',
	'  describe: wrap(describe, "suite"),',
	'  it: wrap(it, "test"),',
	'  before: wrap(before, "test"),',
	'  after: wrap(after, "test"),',
	'  beforeEach: wrap(beforeEach, "test"),',
	'  afterEach: wrap(afterEach, "test")',
	'});',
].join('\n')).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** One Node test process per file. Each child hashes the file into GCLOUD_PROJECT and Mongo db names so files can share one emulator. */
function nodeTestCommand(files: string[], runtimeContext: ProjectUnit_RuntimeContext, embedInDoubleQuotes = false): string {
	const testCases = runtimeContext.runtimeParams.testCases;
	const namePattern = testCases?.length ? ` --test-name-pattern '${testCases.join('|')}'` : '';
	const debugPort = runtimeContext.runtimeParams.testDebugPort;
	const inspect = debugPort ? ` --inspect=${debugPort}` : '';
	const project = `src/test/${CONST_TS_CONFIG}`;
	// Debugger pins one inspect port; firebase files share one emulator so cap them at 4.
	const concurrency = debugPort ? 1 : embedInDoubleQuotes ? 4 : undefined;
	const concFlag = concurrency ? ` --test-concurrency=${concurrency}` : '';
	// ts-mocha skips the typecheck unless TS_TYPE_CHECK is set. noCheck keeps the compiler emit
	// (CJS named imports still resolve) and does not fail the file on type errors.
	// Firebase wraps this command in double quotes, so the JSON quotes have to be escaped there.
	const compilerOptions = embedInDoubleQuotes ? `'{\\"noCheck\\":true}'` : `'{"noCheck":true}'`;
	const skipCheck = process.env.TS_TYPE_CHECK ? '' : `export TS_NODE_COMPILER_OPTIONS=${compilerOptions} && `;
	return `export TS_NODE_PROJECT='${project}' && ${skipCheck}${CONST_ESM_PREFIX} && node --import ${NodeTestGlobals} --test --test-isolation=process --test-force-exit${concFlag}${inspect}${namePattern} ${files.join(' ')}`;
}

function mochaTestCommand(files: string[], runtimeContext: ProjectUnit_RuntimeContext): string {
	const root = runtimeContext.parentUnit.config.fullPath;
	const command = resolve(root, 'node_modules/.bin/ts-mocha');
	const tsc = resolve(root, 'node_modules/.bin/tsc');
	const testCases = runtimeContext.runtimeParams.testCases;
	const cli_testFiles = ` ${files.join(' ')}`;
	const cli_testCases = testCases ? ` --grep '${testCases.join('|')}'` : '';
	const cli_watchFiles = files.map(file => `-watch-files ${file}`).join(' ');
	const debugPort = runtimeContext.runtimeParams.testDebugPort;
	const cli_debug = debugPort ? ` --inspect=${debugPort} -w ${cli_watchFiles}` : '';
	// Compile typechecks src/main only. Check the test project once, then let Mocha
	// load with transpile-only. ts-node/esm otherwise typechecks on every import.
	const typecheck = `${tsc} --pretty false --noEmit -p src/test/${CONST_TS_CONFIG}`;
	return `${typecheck} && export TS_NODE_TRANSPILE_ONLY=1 && ${CONST_ESM_PREFIX} && ${command} -p src/test/${CONST_TS_CONFIG} --timeout 0 ${cli_debug}${cli_testFiles}${cli_testCases}`;
}

async function splitTestFiles(config: Unit_TypescriptLib_Config, runtimeContext: ProjectUnit_RuntimeContext, testType: TestType): Promise<{
	mochaFiles: string[];
	nodeFiles: string[];
}> {
	const explicit = runtimeContext.runtimeParams.testFiles?.map(file => file.startsWith('\'') ? file : `'${file}'`);
	if (explicit?.length)
		return {
			mochaFiles: explicit.filter(file => !isNodeTestFile(file)),
			nodeFiles: explicit.filter(isNodeTestFile),
		};

	const mochaFiles = await globQuotedTestFiles(config, defaultTestPatterns[testType]);
	const nodePattern = nodeTestPatterns[testType];
	const nodeFiles = nodePattern ? await globQuotedTestFiles(config, nodePattern) : [];
	return {mochaFiles, nodeFiles};
}

function joinTestCommands(parts: string[]): string {
	if (!parts.length)
		throw new BadImplementationException('No mocha or Node test files to run');
	return parts.join(' && ');
}

const TestsCommandComposer: Record<TestType, (config: Unit_TypescriptLib_Config, runtimeContext: ProjectUnit_RuntimeContext) => Promise<string>> = {
	pure: async (config, runtimeContext) => {
		const {mochaFiles, nodeFiles} = await splitTestFiles(config, runtimeContext, 'pure');
		const parts: string[] = [];
		if (mochaFiles.length)
			parts.push(mochaTestCommand(mochaFiles, runtimeContext));
		if (nodeFiles.length)
			parts.push(nodeTestCommand(nodeFiles, runtimeContext));
		return joinTestCommands(parts);
	},
	firebase: async (config, runtimeContext) => {
		const {mochaFiles, nodeFiles} = await splitTestFiles(config, runtimeContext, 'firebase');
		const parts: string[] = [];
		if (mochaFiles.length)
			parts.push(mochaTestCommand(mochaFiles, runtimeContext));
		if (nodeFiles.length)
			parts.push(nodeTestCommand(nodeFiles, runtimeContext, true));
		const inner = joinTestCommands(parts);
		const packageFirebase = resolve(config.fullPath, 'node_modules/.bin/firebase');
		const firebase = existsSync(packageFirebase) ? packageFirebase : resolve(runtimeContext.parentUnit.config.fullPath, 'node_modules/.bin/firebase');
		return `${firebase} emulators:exec "${inner}"`;
	},
	ui: async () => {
		throw new NotImplementedYetException('UI tests not implemented yet');
	},
	mobile: async () => {
		throw new NotImplementedYetException('Mobile tests not implemented yet');
	},
	playwright: async (config, runtimeContext) => {
		const command = resolve(runtimeContext.parentUnit.config.fullPath, 'node_modules/.bin/playwright');

		// Playwright accepts file paths as arguments (not glob patterns)
		// If testFiles not explicitly provided, discover them via glob and convert to relative paths
		let testFiles = runtimeContext.runtimeParams.testFiles;
		if (!testFiles) {
			const pattern = resolve(config.fullPath, 'src/test', defaultTestPatterns.playwright);
			const fileIterator = glob(pattern, {});
			const absoluteFiles = [];
			for await (const file of fileIterator)
				absoluteFiles.push(file);

			testFiles = absoluteFiles.map(file => path.relative(config.fullPath, file));
		}

		const cli_testFiles = testFiles.length > 0 ? ` ${testFiles.join(' ')}` : '';

		// Map test cases to Playwright's --grep option
		const testCases = runtimeContext.runtimeParams.testCases;
		const cli_testCases = testCases ? ` --grep '${testCases.join('|')}'` : '';

		// Map debug port to Playwright's --debug option
		const debugPort = runtimeContext.runtimeParams.testDebugPort;
		const cli_debug = debugPort ? ` --debug=${debugPort}` : '';

		return `${command} test${cli_testFiles}${cli_testCases}${cli_debug}`;
	},
};

/**
 * TypeScript library unit for building TypeScript packages.
 *
 * **Key Responsibilities**:
 * - Compiles TypeScript to JavaScript
 * - Runs tests (pure, firebase, ui, mobile, playwright)
 * - Lints code
 * - Publishes packages
 * - Manages assets (JSON, SCSS, SVG, images)
 * - Handles ESM conversion
 *
 * **Phases Implemented**:
 * - `preCompile()`: Prepares compilation (creates output dir, clears if needed)
 * - `compile()`: Compiles TypeScript using tsc
 * - `watchCompile()`: Incremental compilation for watch mode
 * - `runTests()`: Runs tests based on test type
 * - `lint()`: Lints code using ESLint
 * - `publish()`: Publishes package to registry
 * - `convertToESM()`: Converts package to ESM format
 * - `printDependencyTree()`: Prints dependency tree
 * - `checkCyclicImports()`: Checks for circular imports
 *
 * **Test Types**:
 * - **pure**: Standard TypeScript tests (ts-mocha)
 * - **firebase**: Tests with Firebase emulators
 * - **ui**: UI tests (not implemented)
 * - **mobile**: Mobile tests (not implemented)
 * - **playwright**: Playwright test runner (@playwright/test)
 *   - Automatic browser instance management (one per worker)
 *   - Better performance with shared browser instances across test files
 *   - Built-in fixtures and test isolation
 *   - Pattern: **\/*.test.playwright.ts
 *
 * **Asset Management**: Automatically copies non-TypeScript files (JSON, SCSS, SVG, images)
 * to output directory during compilation.
 *
 * **Dependency Resolution**: Resolves transitive dependencies for compilation order.
 */
export class Unit_TypescriptLib<C extends Unit_TypescriptLib_Config = Unit_TypescriptLib_Config>
	extends Unit_PackageJson<C>
	implements UnitPhaseImplementor<[Phase_PreCompile, Phase_Compile, Phase_PrintDependencyTree, Phase_CheckCyclicImports, Phase_Lint, Phase_Test, Phase_Publish, Phase_ToESM, Phase_ExtractDynamicDeps, Phase_MapExports]> {

	private firebaseTestMongoHost?: string;
	private firebaseTestMongoContainer?: string;
	private firebaseTestEmulatorPorts?: number[];
	private playwrightVite?: {
		port: number;
		playwrightConfig: string;
		stop: () => Promise<void>;
	};

	/**
	 * Tears down resources owned by the firebase test harness for this unit.
	 * Idempotent — safe from both runTests finally and SIGINT terminatable.
	 *
	 * Setup never kills ports already in use (scan-for-free instead). Cleanup
	 * only releases the ports / container this setup allocated.
	 */
	private stopFirebaseTestResources = async () => {
		const containerName = this.firebaseTestMongoContainer;
		const ports = this.firebaseTestEmulatorPorts;
		const mongoPort = Number(this.firebaseTestMongoHost?.split(':').pop());
		this.firebaseTestMongoContainer = undefined;
		this.firebaseTestMongoHost = undefined;
		this.firebaseTestEmulatorPorts = undefined;
		this.releaseReservedHostPorts([...(ports ?? []), ...(Number.isFinite(mongoPort) ? [mongoPort] : [])]);

		if (containerName) {
			this.logInfo(`Stopping MongoDB test container (container: ${containerName})`);
			try {
				const stopCommando = this.allocateCommando();
				await this.executeAsyncCommando(stopCommando, `docker rm -f ${containerName}`, () => {
				});
			} catch (e: any) {
				this.logWarning(`Failed to stop MongoDB test container: ${e.message}`);
			}
		}

		// releasePorts skips com.docker* — safe for java emulator leftovers after
		// emulators:exec / hard interrupt. Never call this on the mongo host port.
		if (ports?.length)
			await this.releasePorts(ports.map(String));
	};

	private TestTypeWorkspaceSetup: Record<TestType, (config: Unit_TypescriptLib_Config, runtimeContext: ProjectUnit_RuntimeContext) => Promise<void>> = {
		pure: async (config, runtimeContext) => {
		},
		firebase: async (config, runtimeContext) => {
			const pathToTestsFirebaseJson = runtimeContext.baiConfig.files?.tests?.firebase?.[CONST_FirebaseJSON];
			if (!pathToTestsFirebaseJson)
				throw new ImplementationMissingException('Missing default firebase.json file in tests.firebase');

			const pathToTestsFirebaseRC = runtimeContext.baiConfig.files?.tests?.firebase?.[CONST_FirebaseRC];
			if (!pathToTestsFirebaseRC)
				throw new ImplementationMissingException('Missing default .firebaserc file in tests.firebase');

			const pathToProjectRoot = runtimeContext.parentUnit.config.fullPath;
			await FileSystemUtils.file.copy(resolve(pathToProjectRoot, pathToTestsFirebaseRC), resolve(config.fullPath, CONST_FirebaseRC));
			const baseEmulationPort = runtimeContext.baiConfig.files?.tests?.firebase?.baseEmulationPort ?? 8000;
			const [rtdbPort, firestorePort, websocketPort, storagePort, loggingPort] = await this.resolveConsecutiveAvailableHostPorts(baseEmulationPort + 1, 5);
			this.firebaseTestEmulatorPorts = [rtdbPort, firestorePort, websocketPort, storagePort, loggingPort];

			const firebaseConfigFiles = runtimeContext.baiConfig.files?.firebase;
			if (!firebaseConfigFiles)
				throw new ImplementationMissingException(`Missing firebase config files in ${CONST_BaiConfig}`);

			await FileSystemUtils.file.template.copy(resolve(pathToProjectRoot, pathToTestsFirebaseJson), resolve(config.fullPath, CONST_FirebaseJSON), {
				FIREBASE_RTDB_PORT: `${rtdbPort}`,
				FIRESTORE_PORT: `${firestorePort}`,
				FIRESTORE_WEBSOCKET_PORT: `${websocketPort}`,
				FIREBASE_DATABASE_RULES: resolve(pathToProjectRoot, firebaseConfigFiles.databaseRules!),
				FIREBASE_FIRESTORE_RULES: resolve(pathToProjectRoot, firebaseConfigFiles.firestoreRules!),
				FIREBASE_FIRESTORE_INDICES: resolve(pathToProjectRoot, firebaseConfigFiles.firestoreIndexesRules!),
				FIREBASE_STORAGE_RULES: resolve(pathToProjectRoot, firebaseConfigFiles.storageRules!),
				FIREBASE_STORAGE_PORT: `${storagePort}`,
				FIREBASE_LOGGING_PORT: `${loggingPort}`,
			}, DEFAULT_TEMPLATE_PATTERN);

			// Emulator ports are resolved above — never releasePorts on them during setup
			// (would kill whatever currently owns them: leftover test java or concurrent runs).
			if (runtimeContext.runtimeParams.testDebugPort)
				await this.releasePorts([`${runtimeContext.runtimeParams.testDebugPort}`]);

			const baseMongoPort = runtimeContext.baiConfig.files?.tests?.firebase?.mongoPort;
			if (baseMongoPort) {
				const mongoPort = await this.resolveAvailableHostPort(baseMongoPort);
				this.firebaseTestMongoHost = `localhost:${mongoPort}`;
				const containerName = `mongo-test-${config.key.replace(/[^a-z0-9-]/gi, '-')}`;
				this.firebaseTestMongoContainer = containerName;
				this.logInfo(`Starting MongoDB test container on port ${mongoPort} (container: ${containerName})`);

				// SIGINT mid-run: PhaseManager.break() → unit.kill() → this terminatable.
				// Normal success/failure: runTests finally (terminatable alone never fires on exit).
				this.unregisterTerminatable(this.stopFirebaseTestResources);
				this.registerTerminatable(this.stopFirebaseTestResources);

				const rmCommando = this.allocateCommando();
				await this.executeAsyncCommando(rmCommando, `docker rm -f ${containerName} 2>/dev/null || true`, () => {});
				const commando = this.allocateCommando();
				await this.executeAsyncCommando(commando, mongoTestContainerRunCommand(containerName, mongoPort), (stdout, stderr, exitCode) => {
					if (exitCode !== 0)
						throw new CommandoException('Failed to start MongoDB test container', stdout, stderr, exitCode);
				});

				const initCommando = this.allocateCommando();
				await this.executeAsyncCommando(initCommando, mongoTestReplicaSetCommand(containerName, mongoPort), (stdout, stderr, exitCode) => {
					if (exitCode !== 0)
						throw new CommandoException('Failed to initiate MongoDB test replica set', stdout, stderr, exitCode);
				});

				this.logInfo(`MongoDB test container started as replica set on port ${mongoPort}`);
			} else {
				this.unregisterTerminatable(this.stopFirebaseTestResources);
				this.registerTerminatable(this.stopFirebaseTestResources);
			}
		},
		ui: async () => {
			throw new NotImplementedYetException('UI tests not implemented yet');
		},
		mobile: async () => {
			throw new NotImplementedYetException('Mobile tests not implemented yet');
		},
		playwright: async (config, runtimeContext) => {
			const playwrightConfigPath = resolve(config.fullPath, 'playwright.config.ts');
			const hasPage = await this.hasComponentTestPage(config.fullPath);
			if (hasPage)
				await this.startPlaywrightVite(config, runtimeContext);
			else if (!await FileSystemUtils.file.exists(playwrightConfigPath)) {
				const playwrightConfig = runtimeContext.baiConfig.files?.tests?.playwright;
				const configContent = this.generatePlaywrightConfig({
					browsers: playwrightConfig?.browsers ?? ['chromium'],
					headless: playwrightConfig?.headless ?? true,
					baseURL: playwrightConfig?.baseURL,
					viewport: playwrightConfig?.viewport ?? {width: 1280, height: 720},
				});
				await FileSystemUtils.file.write(playwrightConfigPath, configContent);
				this.logInfo(`Generated playwright.config.ts for ${config.key}`);
			}

			const commando = this.allocateCommando(Commando_NVM)
				.cd(config.fullPath);
			const browsersToInstall = runtimeContext.baiConfig.files?.tests?.playwright?.browsers ?? ['chromium'];
			for (const browser of browsersToInstall) {
				await this.executeAsyncCommando(
					commando,
					`${quoteShell(this.npmCommand('playwright'))} install ${browser}`,
					(stdout, stderr, exitCode) => {
						if (exitCode !== 0)
							this.logWarning(`Failed to install ${browser} browser, tests may fail`);
					}
				);
			}
		},
	};

	async runTests() {
		const testsFolder = resolve(this.config.fullPath, 'src/test');
		if (!await FileSystemUtils.file.exists(testsFolder))
			return this.logWarning('NO TESTS FOR PACKAGE!');

		const testTypes = this.runtimeContext.runtimeParams.testType;

		for (const testType of TestTypes) {
			if (testTypes?.length && !testTypes.includes(testType)) {
				this.logVerbose(`Test type (${testType}) not selected, skipping`);
				continue;
			}

			const pattern = `${resolve(testsFolder, defaultTestPatterns[testType])}`;
			const files = [];
			for await (const file of glob(pattern, {}))
				files.push(file);
			const nodePatternRel = nodeTestPatterns[testType];
			if (nodePatternRel)
				for await (const file of glob(`${resolve(testsFolder, nodePatternRel)}`, {}))
					files.push(file);

			if (files.length === 0) {
				this.logDebug(`No tests found for test type: ${testType} using pattern: ${pattern}`);
				continue;
			}

			try {
				await this.TestTypeWorkspaceSetup[testType](this.config, this.runtimeContext);
				const commando = this.allocateCommando(Commando_NVM)
					.cd(this.config.fullPath);

				if (testType === 'firebase' && this.firebaseTestMongoHost)
					commando.custom(`export MONGODB_EMULATOR_HOST=${this.firebaseTestMongoHost}`);

				let testCommand = await TestsCommandComposer[testType](this.config, this.runtimeContext);
				if (testType === 'playwright' && this.playwrightVite)
					testCommand = `VITE_PORT=${this.playwrightVite.port} ${testCommand} --config ${quoteShell(this.playwrightVite.playwrightConfig)}`;

				await this.executeAsyncCommando(commando, testCommand, (stdout, stderr, exitCode) => {
					if (exitCode !== 0)
						throw new CommandoException(`Error running tests`, stdout, stderr, exitCode);
				});
			} finally {
				if (testType === 'firebase') {
					// Terminatables only run on SIGINT via PhaseManager.break() — always
					// reclaim our mongo container + emulator ports on normal exit too.
					this.unregisterTerminatable(this.stopFirebaseTestResources);
					await this.stopFirebaseTestResources();
				}
				if (testType === 'playwright')
					await this.stopPlaywrightVite();
			}
		}
	}

	private async hasComponentTestPage(packagePath: string) {
		if (await FileSystemUtils.file.exists(resolve(packagePath, 'src/test/index.html')))
			return true;

		for await (const _file of glob(resolve(packagePath, 'src/test/**/index.html'), {}))
			return true;

		return false;
	}

	private async claimViteTestPort(preferred: number) {
		if (!await this.isHostPortInUse(preferred)) {
			try {
				return await this.resolveAvailableHostPort(preferred, 0);
			} catch {
				// Another unit took it between the check and the reservation.
			}
		}

		return this.resolveAvailableHostPort(viteTestPortPoolStart, viteTestPortPoolSpan - 1);
	}

	private async startPlaywrightVite(config: Unit_TypescriptLib['config'], runtimeContext: ProjectUnit_RuntimeContext) {
		const projectRoot = runtimeContext.parentUnit.config.fullPath;
		const playwrightSettings = runtimeContext.baiConfig.files?.tests?.playwright;
		const viteConfig = resolve(projectRoot, playwrightSettings?.vite?.configPath ?? sharedPlaywrightViteConfig);
		const playwrightConfig = resolve(projectRoot, sharedPlaywrightConfig);
		const port = await this.claimViteTestPort(playwrightSettings?.vite?.port ?? viteTestPortPoolStart);
		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.setUID(`${config.key}-vite`)
			.cd(config.fullPath);

		const server: {pid: number; exited?: {code: number; output: string}} = {pid: 0};
		const terminated = this.executeAsyncCommando(
			commando,
			`${quoteShell(this.npmCommand('vite'))} --config ${quoteShell(viteConfig)} --port ${port} --host 127.0.0.1 --strictPort`,
			(stdout, stderr, exitCode) => {
				server.exited = {code: exitCode, output: `${stdout}\n${stderr}`};
			},
			found => {
				server.pid = found;
			},
		);

		const viteExit = () => {
			const failure = server.exited;
			if (!failure)
				return;
			throw new BadImplementationException(`Vite test server on port ${port} exited ${failure.code} before it was ready\n${failure.output}`);
		};

		let stopped = false;
		const stop = async () => {
			if (stopped)
				return;
			stopped = true;
			this.playwrightVite = undefined;
			this.unregisterTerminatable(stop);
			this.releaseReservedHostPorts([port]);
			if (server.pid)
				await commando.killSubprocess(server.pid).catch(() => undefined);
			await terminated.catch(() => undefined);
		};
		this.registerTerminatable(stop);

		const deadline = Date.now() + 60_000;
		try {
			while (!server.pid && !server.exited && Date.now() < deadline)
				await this.interruptibleSleep(50);

			while (Date.now() < deadline) {
				viteExit();

				try {
					const response = await fetch(`http://127.0.0.1:${port}/`);
					if (response.status < 500) {
						await fetch(`http://127.0.0.1:${port}/src/test/index.html`).catch(() => undefined);
						await this.interruptibleSleep(1000);
						viteExit();
						this.playwrightVite = {port, playwrightConfig, stop};
						this.logInfo(`Vite test server for ${config.key} on port ${port}`);
						return;
					}
				} catch (err) {
					if (err instanceof BadImplementationException)
						throw err;
					// The process is up and the port is not accepting connections yet.
				}
				await this.interruptibleSleep(200);
			}

			throw new BadImplementationException(`Vite test server on port ${port} did not become ready`);
		} catch (err) {
			await stop();
			throw err;
		}
	}

	private stopPlaywrightVite = async () => {
		await this.playwrightVite?.stop();
	};

	private generatePlaywrightConfig(options: {
		browsers: string[];
		headless: boolean;
		baseURL?: string;
		viewport: {width: number; height: number};
	}): string {
		const browserNames = options.browsers.map(browser => {
			const deviceName = browser === 'webkit' ? 'Safari' : browser.charAt(0).toUpperCase() + browser.slice(1);
			return `    {
      name: '${browser}',
      use: { ...devices['Desktop ${deviceName}'] },
    }`;
		}).join(',\n');
		const baseURLConfig = options.baseURL ? `    baseURL: '${options.baseURL}',\n` : '';

		return `import {defineConfig, devices} from '@playwright/test';

export default defineConfig({
  testDir: './src/test',
  testMatch: '**/*.test.playwright.ts',
  use: {
    headless: ${options.headless},
${baseURLConfig}    viewport: { width: ${options.viewport.width}, height: ${options.viewport.height} },
  },

  projects: [
${browserNames}
  ],

  timeout: 30000,
});
`;
	}

	protected dependencyUnits!: Unit_TypescriptLib[];

	constructor(config: Unit_TypescriptLib<C>['config']) {
		super(config);
		this.addToClassStack(Unit_TypescriptLib);
	}

	//######################### Internal Logic #########################

	protected async clearOutputDir() {
		if (!this.runtimeContext.runtimeParams.clean)
			return;

		await this.clearOutputDirImpl();
	}

	protected async clearOutputDirImpl() {
		await FileSystemUtils.folder.empty(this.config.output, false);
		await FileSystemUtils.folder.create(this.config.output);
	}

	public async prepare(): Promise<void> {
		await super.prepare();
		await this.sharedPrepare();
	}

	public async watchPrepare(): Promise<void> {
		await super.watchPrepare();
		await this.sharedPrepare();
	}

	private async sharedPrepare() {
		await FileSystemUtils.folder.create(this.config.output);
		if (this.config.packageJson.private) {
			// @ts-ignore
			this.publish = undefined;
		}
		const unitKeys = this.runtimeContext.unitsMapper.getTransitiveDependencies([this.config.key]);
		this.dependencyUnits = this.runtimeContext.unitsResolver<Unit_TypescriptLib>(unitKeys, Unit_TypescriptLib);
	}

	protected async compileImpl() {
		const pathToCompile = `${this.config.fullPath}/src/main`;
		const pathToTSConfig = `${pathToCompile}/${CONST_TS_CONFIG}`;

		const commando = this.allocateCommando(Commando_NVM, Commando_Basic)
			.cd(this.config.fullPath)
			.setLogLevelFilter((log, std) => {
				return LogLevel.Error;
			})
			.addLogProcessor((log) => !log.includes('Now using node') && !log.includes('.nvmrc\' with version'));

		try {
			await this.executeAsyncCommando(commando, `${this.npmCommand('tsc')} -p "${pathToTSConfig}" --rootDir "${pathToCompile}" --outDir "${this.config.output}"`,
				(stdout, stderr, exitCode) => {
					if (stderr.length)
						this.logError(stderr);

					if (exitCode > 0)
						throw new CommandoException(`Error compiling`, stdout, stderr, exitCode);
				});
		} finally {
			await this.releaseCommando(commando);
		}
	}

	protected async copyAssetsToOutput() {
		const command = `find . \\( -name ${assets.map(pattern => `'${pattern}'`)
			.join(' -o -name ')} \\) | cpio -pdmuv "${this.config.output}" > /dev/null 2>&1`;
		const commando = this.allocateCommando(Commando_Basic)
			.cd(`${this.config.fullPath}/src/main`);
		try {
			await commando
				// .setStdErrorValidator(stderr => {
				// 	return !stderr.match(/\d+\sblock/);
				// })
				.append(command)
				.execute();
		} finally {
			await this.releaseCommando(commando);
		}

		await FileSystemUtils.file.delete(resolve(this.config.output, CONST_TS_CONFIG));
	}


	public ignoreWatchFiles() {
		return [`${this.config.fullPath}/.*?/${CONST_TS_CONFIG}`];
	}

	/**
	 * Watch compile actions, use this to perform all necessary compile actions for watch.
	 * watch compile is a subset of the general watch action
	 */
	public async watchCompile() {
		await this.compileImpl();
		await this.copyAssetsToOutput();
		await this.copyPackageJSONToOutput();
	}

	/**
	 * Remove the deleted file/folder from the dist folder on watch remove file event
	 * @param path The path of the currently removed file/folder
	 * @private
	 */
	public async removeSpecificFileFromDist(path: string) {
		this.setStatus('Removing files from dist', 'start');
		const distPathBase = path.replace('src/main', 'dist').replace(/\.ts$/, '');
		const pathsToDelete = [
			`${distPathBase}.js`,
			`${distPathBase}.d.ts`,
			`${distPathBase}.js.map`,
			distPathBase // in case it's a directory
		];

		// try to remove all path options from dist
		for (const path of pathsToDelete) {
			if (!fs.existsSync(path)) {
				this.logDebug(`no file in path ${path}`);
				continue;
			}

			await _fs.rm(path, {recursive: true, force: true});
		}
		this.setStatus('Files Removed and watching', 'end');
	}

	//######################### Phase Implementations #########################

	public async preCompile() {
		const srcFolder = pathResolve(this.config.fullPath, 'src');
		const entries = readdirSync(srcFolder);
		for (const entry of entries) {
			await this.resolveTSConfig(srcFolder, entry);
		}

		if (!fs.existsSync(`${this.config.fullPath}/prebuild.sh`))
			return;

		await this.allocateCommando(Commando_Basic)
			.cd(this.config.fullPath)
			.append('bash prebuild.sh')
			.execute();
	}

	public async extractDynamicDeps() {
		this.setStatus('Extracting dynamic dependencies', 'start');

		// Get all workspace package names from parent unit's child units
		const workspacePackageNames = new Set<string>();
		for (const unit of this.runtimeContext.childUnits) {
			workspacePackageNames.add(unit.config.key);
		}

		// Find all TypeScript files in src/main and src/test
		const srcMainTs = `${this.config.fullPath}/src/main/**/*.ts`;
		const srcMainTsx = `${this.config.fullPath}/src/main/**/*.tsx`;

		const allFiles: string[] = [];
		for await (const file of glob(srcMainTs, {}))
			allFiles.push(file);
		for await (const file of glob(srcMainTsx, {}))
			allFiles.push(file);

		// Regex patterns for ESM imports
		const importFromRegex = /from\s+["']([^"']+)["']/g;
		const dynamicImportRegex = /import\(["']([^"']+)["']\)/g;

		const workspacePackages = new Set<string>();
		const externalPackages = new Set<string>();

		// Helper function to process import matches
		const processImportMatches = (regex: RegExp, content: string) => {
			let match;
			while ((match = regex.exec(content)) !== null) {
				const importPath = match[1];
				const packageName = this.extractPackageName(importPath);
				if (packageName) {
					if (workspacePackageNames.has(packageName)) {
						workspacePackages.add(packageName);
					} else {
						externalPackages.add(packageName);
					}
				}
			}
			regex.lastIndex = 0;
		};

		// Process each file
		for (const filePath of allFiles) {
			const content = await FileSystemUtils.file.read(filePath);

			// Extract imports from "import ... from 'package'" and dynamic import('package')
			processImportMatches(importFromRegex, content);
			processImportMatches(dynamicImportRegex, content);
		}

		// Sort and convert to arrays
		const workspaceArray = Array.from(workspacePackages).sort();
		const externalArray = Array.from(externalPackages).sort();

		// Write to _dynamic-deps.json
		const outputPath = pathResolve(this.config.fullPath, '_dynamic-deps.json');
		const output = {
			workspace: workspaceArray,
			external: externalArray
		};

		await FileSystemUtils.file.write(outputPath, __stringify(output, true));
		this.logInfo(`Extracted ${workspaceArray.length} workspace and ${externalArray.length} external dependencies`);
		this.setStatus('Dynamic dependencies extracted', 'end');
	}

	private extractPackageName(importPath: string): string | null {
		// Skip relative imports
		if (importPath.startsWith('.') || importPath.startsWith('/')) {
			return null;
		}

		// Handle scoped packages: @scope/package or @scope/package/path
		if (importPath.startsWith('@')) {
			const parts = importPath.split('/');
			if (parts.length >= 2) {
				return `${parts[0]}/${parts[1]}`;
			}
			return null;
		}

		// Handle unscoped packages: package or package/path
		const firstSlash = importPath.indexOf('/');
		if (firstSlash === -1) {
			return importPath;
		}
		return importPath.substring(0, firstSlash);
	}

	public async mapExports() {
		this.setStatus('Mapping exports', 'start');

		// Get project root
		const projectRoot = this.runtimeContext.parentUnit.config.fullPath;

		// Find all TypeScript files in src/main
		const srcMainTs = `${this.config.fullPath}/src/main/**/*.ts`;
		const srcMainTsx = `${this.config.fullPath}/src/main/**/*.tsx`;

		const allFiles: string[] = [];
		for await (const file of glob(srcMainTs, {}))
			allFiles.push(file);
		for await (const file of glob(srcMainTsx, {}))
			allFiles.push(file);

		// Load previous errors if they exist (for retry capability)
		const previousErrors = await ExportMapper.loadPreviousErrors(projectRoot, this.config.key);

		// Map exports
		const {exports, errors} = await ExportMapper.mapExports(projectRoot, this.config.fullPath, this.config.key, allFiles, previousErrors || undefined);

		// Write exports to centralized location
		const indexPath = ExportMapper.getIndexPath(projectRoot, this.config.key);
		await FileSystemUtils.folder.create(indexPath);
		const outputPath = pathResolve(indexPath, '_export-for-import.json');
		await FileSystemUtils.file.write(outputPath, __stringify(exports, true));

		// Generate optimized index files
		await ExportMapper.generateIndexFiles(projectRoot, this.config.key, exports);

		// Write errors to centralized location (if any)
		await ExportMapper.writeErrors(projectRoot, this.config.key, errors);

		// Log summary
		this.logInfo(`Mapped ${exports.length} exports`);
		if (errors.length > 0) {
			this.logWarning(`Encountered ${errors.length} errors during export mapping. See ${indexPath}/_export-errors.json for details.`);
		}

		this.setStatus('Exports mapped', 'end');
	}

	async compile() {
		if (!this.dependencyUnits)
			await this.prepare();

		await this.clearOutputDirImpl();
		await this.compileImpl();
		await this.copyAssetsToOutput();
		await this.copyPackageJSONToOutput();

		await this.postCompile();
	}

	protected async postCompile() {
	}

	protected async copyPackageJSONToOutput() {
		const targetPath = resolve(this.config.output, CONST_PackageJSON);
		const params = this.deriveDistDependencies();
		const packageJson = FileSystemUtils.file.template.transform(__stringify(this.config.packageJson, true), params);
		this.logVerbose(`Compiling package.json with ${Object.keys(params).length} params`);
		await FileSystemUtils.file.template.write(targetPath, packageJson, params, DEFAULT_TEMPLATE_PATTERN);
	}

	async purge() {
		await FileSystemUtils.folder.delete(this.config.output);
		return super.purge();
	}

	async printDependencyTree() {
		const CONST_RunningRoot = process.cwd();
		this.logDebug(`Generating Dependency Tree - ${this.config.label}`);
		await this.allocateCommando(Commando_Basic)
			.cd(this.config.fullPath)
			.append(`mkdir -p ${CONST_RunningRoot}/.trash/dependencies`)
			.append(`pnpm list --depth 1000 > "${CONST_RunningRoot}/.trash/dependencies/${this.config.key}.txt"`)
			.execute();
	}

	async checkCyclicImports() {
		this.logDebug(`Checking Cyclic Imports - ${this.config.label}`);
		const pathToMain = pathResolve(this.config.fullPath, './src/main');
		const pathToTsConfig = pathResolve(pathToMain, './tsconfig.json');
		await this.allocateCommando(Commando_Basic)
			.cd(this.config.fullPath)
			// .setStdErrorValidator(stderr => {
			// 	return !stderr.includes('Finding files') && !stderr.includes('Image created');
			// })
			.append(`npx madge --no-spinner --ts-config ${pathToTsConfig} --image "./imports-${this.config.key}.svg" --extensions ts,tsx,mts,js,mjs --circular ${pathToMain} `)
			.append('echo $?')
			.execute();
	}

	// npx madge --circular --ts-config ./tsconfig.json --extensions ts,tsx,mts,js,mjs ./src/main

	async lint() {
		// need to move the copy of the default eslint rules to here

		const pathToLint = pathResolve(this.config.fullPath, `src/main`);
		// const extensions = extensionsToLint.map(ext => `--ext ${ext}`).join(' ');

		this.resolveESLintConfig();
		return new Promise<void>(async (resolve, reject) => {
			return this.allocateCommando(Commando_NVM)
				.cd(this.runtimeContext.parentUnit.config.fullPath)
				.pwd()
				.append(`./node_modules/.bin/eslint ${pathToLint}`)
				.execute((stdout, stderr, exitCode) => {
					if (exitCode > 0)
						return reject(new CommandoException(`Linting failed`, stdout, stderr, exitCode));

					resolve();
				});
		});
	}

	private resolveESLintConfig() {
		// Handle ESLint config setup
		const eslintConfigPath = pathResolve(this.config.fullPath, '.eslintrc.json');
		if (this.config.customESLintConfig) {
			if (!existsSync(eslintConfigPath))
				throw new BadImplementationException(`Expected custom eslint.rc\n${__stringify({
					unit: this.config.key,
				})}`);

			this.logVerbose(`eslintrc.json is defined custom`);
			return;
		}

		// const defaultEslint = pathResolve(baiDefaultsPath, '.eslintrc.json');
		// if (!existsSync(defaultEslint)) {
		// 	this.logError(`Missing default eslint configuration at path: ${defaultEslint}`);
		// 	throw new BadImplementationException(`Missing default eslint configuration at ${defaultEslint}\n${__stringify({
		// 		unit: this.config.key,
		// 		defaultPath: defaultEslint
		// 	})}`,);
		// }
		const projectDefaultEslint = pathResolve(this.runtimeContext.parentUnit.config.fullPath, this.runtimeContext.baiConfig.files?.typescript?.eslintConfig ?? `eslint.config.mjs`);

		if (existsSync(projectDefaultEslint)) {
			this.logDebug(`Copying project-level default eslint config..`);
			copyFileSync(projectDefaultEslint, eslintConfigPath);
			return;
		}


		// this.logDebug(`Copying default eslint configuration for unit: ${this.config.key}`);
		// copyFileSync(defaultEslint, eslintConfigPath);
	}

	protected deriveTSConfigPaths() {
		const unitKeys = this.runtimeContext.unitsMapper.getTransitiveDependencies([this.config.key]);
		const dependencyPaths = this.runtimeContext.unitsResolver<Unit_TypescriptLib>(unitKeys, Unit_TypescriptLib);

		return dependencyPaths.reduce((dependencies, unit) => {
			dependencies[unit.config.key] = [`${unit.config.fullPath}/src/main`];
			return dependencies;
		}, {} as TypedMap<string[]>);
	}


	protected async resolveTSConfig(srcFolder: string, sourceFolderType: string, tsConfigOverride?: RecursivePartial<TsConfig>) {
		const entryPath = pathResolve(srcFolder, sourceFolderType);
		if (!statSync(entryPath).isDirectory()) {
			return this.logError(`Unexpected non-directory entry in src/: ${sourceFolderType}`);
		}

		const tsConfigPath = pathResolve(entryPath, CONST_TS_CONFIG);
		// outDir is resolved from the tsconfig file, which lives in src/<folder>, not the package root.
		const outDir = path.relative(entryPath, this.config.output);
		if (this.config.customTSConfig) {
			if (!existsSync(tsConfigPath))
				throw new BadImplementationException(`Expected custom tsconfig in folder for source folder: ${entryPath}`);

			const existing = await FileSystemUtils.file.read.json<TsConfig>(tsConfigPath);
			existing.compilerOptions = {...existing.compilerOptions, outDir};
			await FileSystemUtils.file.write.json(tsConfigPath, existing);
			this.logVerbose(`${CONST_TS_CONFIG} is custom for source: ${sourceFolderType}; stamped outDir ${outDir}.`);
			return;
		}

		// const defaultTsConfigTemplate = pathResolve(baiDefaultsPath, `tsconfig-${entry}.json`);
		const projectDefaultTsConfig = pathResolve(this.runtimeContext.parentUnit.config.fullPath, this.runtimeContext.baiConfig.files?.typescript?.tsConfig?.[sourceFolderType] ?? `tsconfig-${sourceFolderType}.json`);

		if (existsSync(projectDefaultTsConfig)) {
			this.logDebug(`Reading and merging project-level default tsconfig for source: ${sourceFolderType}`);

			// Read the template JSON file
			const templateConfig = await FileSystemUtils.file.read.json<TsConfig>(projectDefaultTsConfig);

			// Build the override config with conditional sourceMap settings
			const overrideConfig: RecursivePartial<TsConfig> = {
				...tsConfigOverride,
				compilerOptions: {
					...tsConfigOverride?.compilerOptions,
					outDir,
					...(this.runtimeContext.runtimeParams.publish ? {} : {
						sourceMap: true,
						sourceRoot: entryPath
					})
				}
			};

			// Merge template with override
			const mergedConfig = merge(templateConfig, overrideConfig) as TsConfig;

			// Write the merged config
			await FileSystemUtils.file.write.json(tsConfigPath, mergedConfig);
			return;
		}

		// if (existsSync(defaultTsConfigTemplate)) {
		// 	this.logDebug(`Copying default tsconfig for source: ${entry}`);
		// 	copyFileSync(defaultTsConfigTemplate, tsConfigPath);
		// 	continue;
		// }

		this.logError(`Missing tsconfig templates for source folder: ${sourceFolderType}`);
		throw new ImplementationMissingException(`Missing tsconfig template for source folder: ${sourceFolderType}`);
	}

	public async publish() {
		if (this.config.packageJson.private)
			return this.logInfo(`Not publishing a private package`);

		await preparePackageJsonForPublish(this.config.output);

		if (this.runtimeContext.runtimeParams.simulation) {
			this.logWarning(` ===> Publish Simulation -STARTED <=== `);
			this.logDebug(`Creating NPM Package`);
			await this.allocateCommando(Commando_Basic)
				.cd(this.config.output)
				.append('npm pack --pack-destination ./..')
				.execute();

			this.logDebug(`Publishing Dry Run`);
			await this.allocateCommando(Commando_Basic)
				.cd(this.config.output)
				.append('npm publish --dry-run --tag latest')
				.execute();
			this.logWarning(` ===> Publish Simulation - ENDED <=== `);

			return;
		}

		this.logDebug(`Publishing Package - For REAL`);
		await this.allocateCommando(Commando_Basic)
			.cd(this.config.output)
			.append('npm publish --access public --tag latest')
			.execute();
	}

	async convertToESM() {
		const ignore = ['node_modules', '.git', 'dist', '.gitignore', 'build'];
		const specificFiles = [CONST_PackageJSONTemplate];
		const fileExtensions = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs'];
		const units = arrayToMap(this.runtimeContext.childUnits, unit => unit.config.key);

		const toESM = async (pathTofile: string, originImportPath: string) => {
			originImportPath = originImportPath.replace(/\/+/g, '/');
			if (originImportPath.endsWith('.js'))
				return originImportPath;

			if (originImportPath.endsWith('.json'))
				return originImportPath;

			for (const extension of fileExtensions) {
				if (!originImportPath.endsWith(extension))
					continue;

				originImportPath = originImportPath.replace(extension, '');
				break;
			}

			// this can be ./path/to/folder => ./path/to/folder/index.js
			// this can be ./path/to/file   => ./path/to/file.js
			if (originImportPath.startsWith('.') || originImportPath.startsWith('/')) {
				const initialPath = path.dirname(pathTofile);
				let relativePathToFile = originImportPath;

				const fullPath = path.resolve(initialPath, relativePathToFile);
				if (await FileSystemUtils.exists(fullPath) && await FileSystemUtils.folder.isFolder(fullPath))
					relativePathToFile = `${relativePathToFile}/index`;

				// either way we need to add a .js
				relativePathToFile += '.js';
				relativePathToFile = relativePathToFile.replace(/\/+/g, '/');

				return relativePathToFile;
			}

			const resolveImportPathFromUnit = async (packageName: string, relativePathToFile: string) => {
				const unit = units[packageName];
				if (!unit)
					return;

				let initialPath = `${unit.config.fullPath}/src/main`;
				const fullPath = path.resolve(initialPath, relativePathToFile);
				if (await FileSystemUtils.exists(fullPath) && await FileSystemUtils.folder.isFolder(fullPath))
					relativePathToFile = `${relativePathToFile}/index`;

				const importPath = `${packageName}/${relativePathToFile}`.replace(/\/+/g, '/');
				if (importPath === `${packageName}/index`)
					return `${packageName}`;

				return importPath;
			};

			// this can be {{libName}}/path/to/file   => {{libName}}/path/to/file
			let [libName1, ...rest1] = originImportPath.split('/');
			let esmImportPath = await resolveImportPathFromUnit(libName1, rest1.join('/'));
			if (esmImportPath)
				return esmImportPath;

			let [libOrg, libName2, ...rest2] = originImportPath.split('/');
			esmImportPath = await resolveImportPathFromUnit(`${libOrg}/${libName2}`, rest2.join('/'));
			if (esmImportPath)
				return esmImportPath;

			return originImportPath;
		};

		const importMatchers = [
			{
				regex: /from\s+"(\S+)?"/g,
				replacer: async (pathTofile: string, importPath: string) => `from "${await toESM(pathTofile, importPath)}"`
			},
			{
				regex: /from\s+'(\S+)?'/g,
				replacer: async (pathTofile: string, importPath: string) => `from '${await toESM(pathTofile, importPath)}'`
			},
			{
				regex: /\srequire\((\S+)?\)/g,
				replacer: async (pathTofile: string, importPath: string) => ` await import("${await toESM(pathTofile, importPath)}")`
			},
			{
				regex: /\srequire\((\S+)?\)/g,
				replacer: async (pathTofile: string, importPath: string) => ` await import('${await toESM(pathTofile, importPath)}')`
			},
			{
				regex: /\srequire\(\s*"(\S+)?"\s*\)/g,
				replacer: async (pathTofile: string, importPath: string) => ` await import("${await toESM(pathTofile, importPath)}")`
			},
			{
				regex: /\srequire\(\s*'(\S+)?'\s*\)/g,
				replacer: async (pathTofile: string, importPath: string) => ` await import('${await toESM(pathTofile, importPath)}')`
			},
			{
				regex: /import\(\s*"(\S+)?"\s*\)/g,
				replacer: async (pathTofile: string, importPath: string) => `import("${await toESM(pathTofile, importPath)}")`
			},
			{
				regex: /import\(\s*'(\S+)?'\s*\)/g,
				replacer: async (pathTofile: string, importPath: string) => `import('${await toESM(pathTofile, importPath)}')`
			},
		];

		const updateImports = async (pathToEntry: string) => {
			let content = await FileSystemUtils.file.read(pathToEntry);
			this.logDebug('Processing file: ', pathToEntry);
			for (const {regex, replacer} of importMatchers) {
				const matches: { original: string; path: string; index: number }[] = [];
				let match: RegExpExecArray | null;

				regex.lastIndex = 0;
				while ((match = regex.exec(content))) {
					matches.push({original: match[0], path: match[1], index: match.index});
					regex.lastIndex = match.index + match[0].length;
				}

				for (const {original, path} of matches) {
					const replacement = await replacer(pathToEntry, path);
					// Replace all exact original strings globally
					content = content.split(original).join(replacement);
				}
			}

			if (!this.runtimeContext.runtimeParams.simulation)
				await FileSystemUtils.file.write(pathToEntry, content);
		};

		const migratePackageJSON = async (pathToEntry: string) => {
			const packageJson = JSON.parse(await FileSystemUtils.file.read(pathToEntry));
			if (!packageJson.name.startsWith('@nu-art/'))
				packageJson.private = packageJson.private ?? true;

			packageJson.type = packageJson.type ?? 'module';
			packageJson.exports = packageJson.exports ?? {
				'.': {
					'types': './index.d.ts',
					'import': './index.js'
				},
				'./*': {
					'types': './*.d.ts',
					'import': './*.js'
				}
			};

			if (!this.runtimeContext.runtimeParams.simulation)
				await FileSystemUtils.file.write(pathToEntry, __stringify(packageJson, true));
		};

		await FileSystemUtils.folder.iterate(this.config.fullPath, {
			filter: async (pathToEntry) => {
				const name = path.basename(pathToEntry);
				if (ignore.includes(name))
					return false;

				if (await FileSystemUtils.folder.isFolder(pathToEntry))
					return true;

				if (!await FileSystemUtils.file.isFile(pathToEntry)) {
					this.logWarning(`NOT a file or folder: ${pathToEntry}`);
					return false;
				}

				if (specificFiles.includes(name))
					return true;

				const fileExtension = path.extname(pathToEntry);
				return fileExtensions.includes(fileExtension.toLowerCase());
			},
			processor: async (pathToEntry: string) => {
				const name = path.basename(pathToEntry);
				const fileExtension = path.extname(pathToEntry);

				if (name === CONST_PackageJSONTemplate)
					return await migratePackageJSON(pathToEntry);

				if (fileExtensions.includes(fileExtension.toLowerCase()))
					return await updateImports(pathToEntry);

			},
		});

	};
}