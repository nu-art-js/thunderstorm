import {UnitPhaseImplementor} from '../../../core/types.js';
import {
	CONST_BuildImageDir,
	CONST_FirebaseJSON,
	CONST_FirebaseRC,
	CONST_LatestTag,
	CONST_PackageJSON,
	CONST_TrashDir,
	CONST_VersionApp
} from '../../../config/consts.js';
import {FirebasePackageConfig} from '../../../config/types/package/package.js';
import {__stringify, _keys, _logger_logPrefixes, deepClone, ImplementationMissingException, LogLevel, Second, sleep, StringMap} from '@nu-art/ts-common';
import {Const_FirebaseConfigKeys, Const_FirebaseDefaultsKeyToFile, Default_Files, FunctionBuildTemplateFiles} from '../../../templates/consts.js';
import {Commando_NVM, CommandoException, CommandoInteractive} from '@nu-art/commando';
import {Phase_BuildPushImage, Phase_Deploy, Phase_DeployImage, Phase_Launch} from '../../../phases/definitions/consts.js';
import {dirname, resolve} from 'path';
import {existsSync} from 'fs';
import {DEFAULT_TEMPLATE_PATTERN, FileSystemUtils} from '@nu-art/ts-common/utils/FileSystemUtils';
import {Unit_TypescriptLib, Unit_TypescriptLib_Config} from '../Unit_TypescriptLib.js';
import {deployLogFilter, ensureArtifactRegistryRepository, readThunderScriptsDatabaseURL, resolveCloudRunRegion, resolveDatabaseURL} from './common.js';
import {cloudSchedulerCron, invokerIamDisabled} from './cloud-scheduler.js';
import {imageDepsStubJson, readImageManifests} from './image-deps-manifest.js';
import {mongoEmuContainerBaseName, mongoEmuContainerName, mongoReplicaSetEnsureEval} from './mongo-emulator.js';
import {vendoredFileSpecifier} from './vendored-file-specifier.js';

/** Exit code BaseStorm uses when RTDB config changes and the node server must restart. */
const StormConfigChangeExitCode = 2;

export const firebaseFunctionEmulator_ErrorStrings: string[] = [
	'functions: Failed',
];

export const firebaseFunctionEmulator_WarningStrings: string[] = [
	'⚠',
];

type EnvConfig = { defaultConfig?: string, envConfig?: string, projectId: string, isLocal?: boolean };

export type FunctionTriggerType = 'http' | 'schedule' | 'eventarc';

export type FunctionResourceConfig = {
	cpu?: string | number; // CPU allocation (e.g., '1', '2', '4' or 1, 2, 4)
	memory?: string;       // Memory allocation (e.g., '512Mi', '1Gi', '2Gi', '4Gi', '8Gi')
	timeout?: number;      // Timeout in seconds (default: 300, max: 3600)
	concurrency?: number; // Container concurrency (default: 80, max: 1000)
	minInstances?: number; // Minimum number of instances (default: 0)
	maxInstances?: number; // Maximum number of instances (default: 100)
};

export type FunctionVpcEgress = 'all-traffic' | 'private-ranges-only';

/** Direct VPC egress for the Cloud Run revision. Absent means the revision has no VPC interface. */
export type FunctionVpcConfig = {
	network: string;
	subnet: string;
	egress?: FunctionVpcEgress;
};

export type FunctionConfig = {
	name: string;          // Function name (must match exported function name)
	trigger: FunctionTriggerType; // Trigger type: 'http', 'schedule', or 'eventarc'
	schedule?: string;    // Schedule expression (required for 'schedule' trigger, e.g., 'every 24 hours', '0 2 * * *')
	serviceAccountName?: string; // Optional: Service account email (if omitted, uses default Cloud Run service account)
	resources?: FunctionResourceConfig; // Per-function resource configuration
	vpc?: FunctionVpcConfig;
};

export type MongoEmulatorConfig = {
	port?: number;    // Defaults to basePort + 11
	dbName?: string;  // Defaults to 'default'
	dataDir?: string; // Folder name under unit .trash; defaults to 'mongo-data'
};

export type Unit_FirebaseFunctionsApp_Config = Unit_TypescriptLib_Config & {
	firebaseConfig?: FirebasePackageConfig;
	pathToFirebaseConfig: string,
	envConfig: EnvConfig
	ignore?: string[],
	debugPort: number,
	basePort: number,
	sslKey: string
	sslCert: string
	pathToEmulatorData: string
	sources?: string[];
	functions: string[] | FunctionConfig[];
	runtime?: 'firebase-emulator' | 'node';
	mongo?: MongoEmulatorConfig;
	containerDeployment?: {
		artifactRegistry: {
			region: string;
			repository: string;
			projectId: string;
		};
		/** Cloud Run region for deploy/delete; defaults to artifactRegistry.region (the image region) when unset. */
		runRegion?: string;
		imageName: string;
		dockerfile?: string;
	};
};

// const CONST_VersionApp = 'version-app.json';


/**
 * Firebase Functions application unit.
 *
 * **Key Features**:
 * - Extends Unit_TypescriptLib (compiles TypeScript)
 * - Manages Firebase Functions configuration
 * - Supports emulator with SSL and debug ports
 * - Handles function deployment
 *
 * **Phases Implemented**:
 * - `prepare()`: Sets up Firebase Functions config
 * - `compile()`: Compiles TypeScript for functions
 * - `launch()`: Starts Firebase Functions emulator
 * - `deploy()`: Deploys functions to Firebase
 *
 * **Configuration**:
 * - `debugPort`: Port for Node.js debugger
 * - `basePort`: Base port for emulator
 * - `sslKey`/`sslCert`: SSL certificates for emulator
 * - `pathToEmulatorData`: Path for emulator data persistence
 * - `envConfig`: Environment config (projectId, identityAccount)
 *
 * **Emulator**: Runs Firebase Functions emulator with log filtering and error detection.
 */
export class Unit_FirebaseFunctionsApp<C extends Unit_FirebaseFunctionsApp_Config = Unit_FirebaseFunctionsApp_Config>
	extends Unit_TypescriptLib<C>
	implements UnitPhaseImplementor<[Phase_Launch, Phase_Deploy, Phase_BuildPushImage, Phase_DeployImage]> {

	public functions: StringMap = {};
	public injectedMetadata: StringMap = {};

	static staggerCount: number = 0;
	static DefaultConfig_FirebaseFunction = {
		pathToFirebaseConfig: '.firebase_config',
		debugPort: 8100,
		basePort: 8102,
		sslKey: '.ssl/key.pem',
		sslCert: '.ssl/cert.pem',
		output: 'dist',
		pathToEmulatorData: `${CONST_TrashDir}/data`,
	};

	readonly emulatorLogStrings = {
		error: firebaseFunctionEmulator_ErrorStrings,
		warning: firebaseFunctionEmulator_WarningStrings,
	};

	constructor(config: Unit_FirebaseFunctionsApp<C>['config']) {
		super(config);
		this.addToClassStack(Unit_FirebaseFunctionsApp);
		this.logger.setLogTransformer(log => {
			const prefix = _logger_logPrefixes.find(prefix => log.includes(prefix));
			if (!prefix)
				return log;

			return log.substring(log.indexOf(prefix) + prefix.length);
		});
	}

	//######################### Phase Implementations #########################

	protected async copyPackageJSONToOutput() {
		const targetPath = resolve(this.config.output, CONST_PackageJSON);
		const packageJson = deepClone(this.config.packageJson);
		const distDependencies = this.deriveDistDependencies();
		packageJson.main = 'index.js';
		packageJson.types = 'index.d.ts';

		const dependencies = packageJson.dependencies ?? {};

		// First, update existing dependencies (replace workspace:* with file: paths where applicable)
		_keys(dependencies).reduce((dependencies, packageName) => {
			if (distDependencies[packageName])
				dependencies[packageName] = distDependencies[packageName];
			return dependencies;
		}, dependencies);

		// Then, add in-repo packages named in package.json plus the BAI graph (transitive).
		this.unitsToVendorIntoImage().reduce((dependencies, unit) => {
			dependencies[unit.config.key] = distDependencies[unit.config.key];
			return dependencies;
		}, dependencies);

		packageJson.dependencies = dependencies;

		await FileSystemUtils.file.template.write(targetPath, __stringify(packageJson, true), this.deriveDistDependencies(), DEFAULT_TEMPLATE_PATTERN);
	}

	async prepare() {
		await super.prepare();
		await FileSystemUtils.folder.list.forEach.folder(this.config.fullPath, async (path) => {
			if (path.replace(`${this.config.fullPath}/`, '').startsWith('firebase-export-'))
				return await FileSystemUtils.folder.delete(path);
		});
		await FileSystemUtils.folder.create(resolve(this.config.fullPath, this.config.pathToEmulatorData));
		await FileSystemUtils.file.delete(this.pathToProxy());

		await this.resolveConfigs();
	}

	async resolveConfigs() {
		await this.resolveFunctionsRC();
		await this.resolveConfigDir();
		await this.resolveFunctionsRuntimeConfig();
		await this.resolveFunctionsJSON();
	}

	async compile() {
		await this.createAppVersionFile();
		await super.compile();
	}

	async postCompile() {
		await this.createDependenciesDir();
	}

	async launch() {
		await sleep(2 * Second * Unit_FirebaseFunctionsApp.staggerCount++);
		await this.releaseEmulatorPorts();

		if (this.config.mongo)
			await this.startMongoEmulator();

		if (this.config.runtime === 'node') {
			await this.runDirectNode();
			return;
		}

		let emulatorPromise: Promise<void> | undefined;

		const proxyPromise = this.runProxy(() => {
			emulatorPromise = this.runEmulator();
		});

		await proxyPromise;

		if (emulatorPromise)
			await emulatorPromise;
	}

	async releaseEmulatorPorts() {
		const allPorts = Array.from({length: 11}, (_, i) => `${this.config.basePort + i}`);
		// Mongo is docker-managed (mongo-emu--*); startMongoEmulator/stopMongoEmulator use
		// docker rm — never releasePorts on the mongo port (kills com.docker on macOS).
		return this.releasePorts(allPorts);
	}

	//######################### MongoDB Emulator #########################

	private resolveMongoPort(): number {
		return this.config.mongo?.port ?? this.config.basePort + 11;
	}

	private resolveMongoContainerName(): string {
		return mongoEmuContainerName(this.config.key, this.resolveMongoPort());
	}

	private resolveMongoDataPath(): string {
		const dir = this.config.mongo?.dataDir ?? 'mongo-data';
		if (dir.startsWith('/') || dir.includes('..'))
			throw new ImplementationMissingException(`Invalid mongo.dataDir "${dir}": must be a folder name under unit .trash (no absolute paths or .. segments)`);

		return resolve(this.config.fullPath, CONST_TrashDir, dir);
	}

	private async startMongoEmulator() {
		const port = this.resolveMongoPort();
		const containerName = this.resolveMongoContainerName();
		const mongoDataPath = this.resolveMongoDataPath();

		await FileSystemUtils.folder.create(mongoDataPath);

		this.logInfo(`Starting MongoDB emulator on port ${port} (container: ${containerName}, data: ${mongoDataPath})`);

		const stopAction = async () => this.stopMongoEmulator();
		this.registerTerminatable(stopAction);

		const commando = this.allocateCommando();
		const legacyName = mongoEmuContainerBaseName(this.config.key);
		await this.executeAsyncCommando(commando, `docker rm -f ${legacyName} ${containerName} 2>/dev/null; docker run -d --name ${containerName} -p ${port}:${port} -v ${mongoDataPath}:/data/db mongo:7 --replSet rs0 --port ${port}`, (stdout, stderr, exitCode) => {
			if (exitCode !== 0)
				throw new CommandoException(`Failed to start MongoDB emulator container`, stdout, stderr, exitCode);
		});

		const initCommando = this.allocateCommando();
		const ensureEval = JSON.stringify(mongoReplicaSetEnsureEval(port));
		await this.executeAsyncCommando(initCommando, `sleep 3 && docker exec ${containerName} mongosh --port ${port} --quiet --eval ${ensureEval}`, (stdout, stderr, exitCode) => {
			if (exitCode !== 0)
				throw new CommandoException(`Failed to initiate MongoDB replica set`, stdout, stderr, exitCode);
		});

		this.logInfo(`MongoDB emulator started as replica set on port ${port}`);
	}

	private async stopMongoEmulator() {
		const containerName = this.resolveMongoContainerName();
		const legacyName = mongoEmuContainerBaseName(this.config.key);
		this.logInfo(`Stopping MongoDB emulator (container: ${containerName})`);

		try {
			const commando = this.allocateCommando();
			await this.executeAsyncCommando(commando, `docker rm -f ${legacyName} ${containerName}`, () => {});
		} catch (e: any) {
			this.logWarning(`Failed to stop MongoDB emulator container: ${e.message}`);
		}
	}

	async deploy() {
		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.cd(this.config.output)
			.ls()
			.cat('package.json')
			.cat('index.js')
			.cd(this.config.fullPath)
			.setLogLevelFilter(deployLogFilter)
			// example: Function URL (hello(us-central1)): https://hello-kv65k7yylq-uc.a.run.app
			.onLog(/.*Function URL.*?\((.*?)\(.*(https:\/\/.*?)$/, match => {
				this.functions[match[1]] = match[2];
			});


		const debug = this.runtimeContext.runtimeParams.verbose ? ' --debug' : '';
		await this.executeAsyncCommando(commando, `${this.npmCommand('firebase')}${debug} deploy --only functions --force`, (stdout, stderr, exitCode) => {
			if (exitCode === 0)
				return;

			throw new CommandoException(`Failed to deploy function with exit code ${exitCode}`, stdout, stderr, exitCode);
		});

		this.logInfo(`Functions: `, this.functions);
	}

	/**
	 * Builds Docker container image using Google Cloud Build and pushes it to Artifact Registry.
	 *
	 * **Process**:
	 * 1. Validates image tag is provided via CLI
	 * 2. Validates containerDeployment config exists
	 * 3. Constructs Artifact Registry image reference
	 * 4. Creates isolated staging directory with only required files (dist/, Dockerfile, .cloudbuild.yaml)
	 * 5. Builds and pushes image using Google Cloud Build from staging directory (no local Docker required)
	 *
	 * **Staging Directory Structure**:
	 * - `dist/` - Contains compiled code and package.json (copied from output)
	 * - `Dockerfile` - Container build instructions
	 * - `.cloudbuild.yaml` - Cloud Build configuration
	 *
	 * **Requirements**:
	 * - `--build-push-image <tag>` CLI flag with tag value
	 * - `containerDeployment` config in unit config
	 * - gcloud CLI installed and authenticated
	 * - Cloud Build API enabled in GCP project
	 * - No local Docker daemon required - Cloud Build handles everything
	 */
	async buildPushImage() {
		const containerDeployment = this.config.containerDeployment;
		if (!containerDeployment)
			throw new ImplementationMissingException(`Missing containerDeployment config in unit ${this.config.key}`);

		const imageTag = this.runtimeContext.runtimeParams.buildPushImage;
		// Tag is validated by CLI param processor

		const artifactRegistry = containerDeployment.artifactRegistry;
		const imageName = containerDeployment.imageName;

		const artifactRegistryPath = `${artifactRegistry.region}-docker.pkg.dev/${artifactRegistry.projectId}/${artifactRegistry.repository}`;
		const imageReference = `${artifactRegistryPath}/${imageName}:${imageTag}`;
		const imageReferenceLatest = `${artifactRegistryPath}/${imageName}:latest`;

		this.logInfo(`Building and pushing container image using Cloud Build:`);
		this.logInfo(`  Tagged: ${imageReference}`);
		this.logInfo(`  Latest: ${imageReferenceLatest}`);

		// Check for dry run mode
		if (this.runtimeContext.runtimeParams.dryRun) {
			this.logInfo(`[DRY RUN] Would build and push image: ${imageReference} and ${imageReferenceLatest}`);
			return;
		}

		// Ensure Artifact Registry repository exists
		const commando = this.allocateCommando();
		await ensureArtifactRegistryRepository(
			commando,
			artifactRegistry,
			'docker',
			this
		);

		// Create isolated staging directory for container build
		// This ensures we have full control over what goes into the image
		const buildOutputDir = resolve(this.config.fullPath, CONST_TrashDir);
		const stagingDir = resolve(buildOutputDir, CONST_BuildImageDir);
		await FileSystemUtils.folder.delete(stagingDir);
		await FileSystemUtils.folder.create(stagingDir);

		// Copy only what's needed: the entire dist folder (which contains package.json)
		const distTargetPath = resolve(stagingDir, 'dist');
		await FileSystemUtils.folder.copy(this.config.output, distTargetPath);

		this.logInfo(`Created staging directory at ${stagingDir}`);
		this.logInfo(`  - Copied dist/ from ${this.config.output} (includes package.json)`);

		// Every package.json, cut to name and dependencies, at the same paths as in dist/.
		// The image installs from these in a layer that a code change does not rebuild.
		const manifests = readImageManifests(distTargetPath);
		for (const {path, manifest} of manifests) {
			const stubPath = resolve(stagingDir, 'deps', path);
			await FileSystemUtils.folder.create(dirname(stubPath));
			await FileSystemUtils.file.write(stubPath, imageDepsStubJson(manifest));
		}
		this.logInfo(`  - Wrote ${manifests.length} dependency stubs under deps/`);

		// Generate Dockerfile in staging directory
		// Build context will be staging directory
		const dockerfileName = containerDeployment.dockerfile || 'Dockerfile';
		const dockerfilePath = resolve(stagingDir, dockerfileName);
		const dockerfileTemplate = this.config.runtime === 'node'
			? FunctionBuildTemplateFiles.dockerfileNode
			: FunctionBuildTemplateFiles.dockerfile;
		await FileSystemUtils.file.template.copy(dockerfileTemplate, dockerfilePath, {});
		this.logInfo(`Created Dockerfile at ${dockerfilePath}`);

		const metadata = {
			...this.injectedMetadata,
			'build.timestamp': new Date().toISOString(),
			'build.tag': imageTag,
			'build.project': artifactRegistry.projectId,
			'build.image-name': imageName,
			'version': this.runtimeContext.version,
			'git.commit': process.env.GIT_COMMIT || '',
			'git.branch': process.env.GIT_BRANCH || '',
			'build.user': process.env.USER || '',
		};

		this.logDebug(`Metadata: `, metadata);
		// One shell argument per label. Example: --label 'build.tag=0.1.309'
		const labels = Object.entries(metadata)
			.map(([key, value]) => `--label '${`${key}=${value}`.replace(/'/g, `'\\''`)}'`)
			.join(' ');

		const params = {
			IMAGE_REFERENCE: imageReference,
			IMAGE_REFERENCE_LATEST: imageReferenceLatest,
			// BuildKit layer cache, next to the image. Example: .../web-apps/beamz-backend/cache
			CACHE_REPO: `${artifactRegistryPath}/${imageName}/cache`,
			DOCKERFILE_PATH: dockerfileName,  // Simple path since build context is staging dir
			LABELS: labels
		};

		// Generate cloudbuild.yaml in staging directory
		const cloudbuildYamlPath = resolve(stagingDir, '.cloudbuild.yaml');
		await FileSystemUtils.file.template.copy(FunctionBuildTemplateFiles.cloudbuildYaml, cloudbuildYamlPath, params);

		// Build from staging directory - this ensures only staging contents are uploaded
		commando.cd(stagingDir);
		await this.executeAsyncCommando(commando, `gcloud builds submit --config .cloudbuild.yaml --project ${artifactRegistry.projectId} .`, (stdout, stderr, exitCode) => {
			if (exitCode === 0)
				return;

			throw new CommandoException(`Failed to build and push Docker image with Cloud Build (exit code ${exitCode})`, stdout, stderr, exitCode);
		});

		this.logInfo(`Successfully built and pushed images: ${imageReference} and ${imageReferenceLatest}`);
	}

	/**
	 * Discovers exported functions from the source src/main/index.ts file.
	 * Parses export statements to extract function names.
	 *
	 * @returns Array of function names found in exports
	 */
	private async discoverExportedFunctions(): Promise<string[]> {
		const indexPath = resolve(this.config.fullPath, 'src/main/index.ts');
		const content = await FileSystemUtils.file.read(indexPath);

		const functionNames: string[] = [];
		// Match patterns like: export const hello = ... or export const helloWorld = ...
		const exportConstRegex = /export\s+const\s+(\w+)\s*=/g;
		let match;
		while ((match = exportConstRegex.exec(content)) !== null) {
			functionNames.push(match[1]);
		}

		return functionNames;
	}

	/**
	 * Normalizes function configuration to FunctionConfig[] format.
	 * Handles both legacy format (string[]) and new format (FunctionConfig[]).
	 */
	private normalizeFunctionConfigs(): FunctionConfig[] {
		if (this.config.functions.length === 0)
			return [];

		// Check if it's already in FunctionConfig format
		if (typeof this.config.functions[0] === 'object') {
			return this.config.functions as FunctionConfig[];
		}

		// Legacy format: convert string[] to FunctionConfig[]
		return (this.config.functions as string[]).map(name => ({
			name,
			trigger: 'http' as FunctionTriggerType
		}));
	}

	/**
	 * Gets function names from configuration (for backward compatibility).
	 */
	private getFunctionNames(): string[] {
		return this.normalizeFunctionConfigs().map(f => f.name);
	}

	/**
	 * Gets function config by name.
	 */
	private getFunctionConfig(functionName: string): FunctionConfig | undefined {
		return this.normalizeFunctionConfigs().find(f => f.name === functionName);
	}

	/**
	 * Validates that all configured functions exist in the source src/main/index.ts file.
	 * Throws ImplementationMissingException if any configured function is missing.
	 */
	private async validateFunctionsExist(): Promise<void> {
		const configuredFunctions = this.normalizeFunctionConfigs();
		const functionNames = configuredFunctions.map(f => f.name);
		const exportedFunctions = await this.discoverExportedFunctions();
		const exportedSet = new Set(exportedFunctions);

		const missingFunctions = functionNames.filter(func => !exportedSet.has(func));
		if (missingFunctions.length > 0) {

			throw new ImplementationMissingException(
				`Configured functions not found in src/main/index.ts: ${missingFunctions.join(', ')}. ` +
				`Available exports: ${exportedFunctions.length > 0 ? exportedFunctions.join(', ') : 'none'}`
			);
		}
	}

	/**
	 * Deletes a single function using gcloud run services delete.
	 *
	 * @param functionName Name of the function to delete (original function name with underscores)
	 */
	private async deleteFunction(functionName: string): Promise<void> {
		const containerDeployment = this.config.containerDeployment;
		if (!containerDeployment) {
			throw new ImplementationMissingException(`Missing containerDeployment config in unit ${this.config.key}`);
		}

		const region = resolveCloudRunRegion(containerDeployment);
		// Use runtime project ID (where function is deployed), not Artifact Registry project ID
		const envConfig = this.getEnvConfig();
		const runtimeProjectId = envConfig.projectId;

		// Cloud Run service names cannot contain underscores, convert to dashes
		const serviceName = functionName.replace(/_/g, '-');

		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.cd(this.config.fullPath)
			.setLogLevelFilter(deployLogFilter);

		// Use gcloud run services delete (Gen2 functions run on Cloud Run)
		const deleteCommand = `gcloud run services delete ${serviceName} --region=${region} --project=${runtimeProjectId} --quiet`;

		// Check for dry run mode
		if (this.runtimeContext.runtimeParams.dryRun) {
			this.logInfo(`[DRY RUN] Would execute: ${deleteCommand}`);
			return;
		}

		this.logInfo(`Deleting function: ${functionName} (service: ${serviceName})`);
		await this.executeAsyncCommando(commando, deleteCommand, (stdout, stderr, exitCode) => {
			// Ignore errors for non-existent functions (function might already be deleted)
			if (exitCode === 0)
				return;

			// Check if error is about function/service not found
			// gcloud returns various messages like "could not be found", "not found", "does not exist"
			const errorText = (stderr || stdout || '').toLowerCase();
			const notFoundPatterns = [
				'not found',
				'could not be found',
				'does not exist',
				'cannot be found',
				'no such service'
			];

			if (notFoundPatterns.some(pattern => errorText.includes(pattern))) {
				this.logWarning(`Function ${functionName} not found (may already be deleted)`);
				return;
			}

			// Re-throw other errors
			throw new CommandoException(`Failed to delete function ${functionName} with exit code ${exitCode}`, stdout, stderr, exitCode);
		});
	}

	/**
	 * Deletes multiple functions.
	 * Determines which functions to delete based on CLI parameters.
	 *
	 * @returns Array of function names that were deleted (or would be deleted in dry run)
	 */
	private async deleteFunctions() {
		const deleteFunctionParam = this.runtimeContext.runtimeParams.deleteFunction;
		const deleteFunctionsFlag = this.runtimeContext.runtimeParams.deleteFunctions;
		const deployFunctionParam = this.runtimeContext.runtimeParams.deployFunction;

		const functionNames = this.getFunctionNames();
		let functionsToDelete: string[] = [];

		// Determine which functions to delete
		if (deleteFunctionParam) {
			// Delete specific function
			functionsToDelete = [deleteFunctionParam];
		} else if (deleteFunctionsFlag) {
			// Delete based on context
			if (deployFunctionParam) {
				// Delete only the function being deployed
				functionsToDelete = [deployFunctionParam];
			} else {
				// Delete all functions from config
				functionsToDelete = functionNames;
			}
		}

		if (functionsToDelete.length === 0) {
			return [];
		}

		this.logInfo(`Deleting ${functionsToDelete.length} function(s): ${functionsToDelete.join(', ')}`);

		// Delete each function
		for (const functionName of functionsToDelete) {
			await this.deleteFunction(functionName);
		}

		if (functionsToDelete.length > 0) {
			this.logInfo(`Deleted ${functionsToDelete.length} function(s) before deployment`);
		}

	}

	/**
	 * Deploys container image from Artifact Registry to Firebase Functions using gcloud.
	 *
	 * **Process**:
	 * 1. Validates image tag is provided via CLI
	 * 2. Validates containerDeployment config exists
	 * 3. Validates configured functions exist in src/main/index.ts
	 * 4. Deletes functions if requested via CLI flags
	 * 5. Determines which functions to deploy (single or all)
	 * 6. Generates Cloud Run service YAML definitions for each function
	 * 7. Sets required environment variables (FIREBASE_CONFIG, GCLOUD_PROJECT, FUNCTION_TARGET, etc.)
	 * 8. Deploys each function using `gcloud run services replace` with YAML definition
	 * 9. Retrieves function URLs after successful deployment
	 *
	 * **Environment Variables Set**:
	 * - `FUNCTION_TARGET`: Function name to invoke
	 * - `GCLOUD_PROJECT`: Runtime project ID
	 * - `GOOGLE_CLOUD_PROJECT`: Runtime project ID (alternative)
	 * - `FIREBASE_CONFIG`: JSON string with projectId, databaseURL, storageBucket, locationId
	 * - `EVENTARC_CLOUD_EVENT_SOURCE`: Eventarc source path
	 * - `LOG_EXECUTION_ID`: Set to 'true' for execution ID logging
	 *
	 * **Function Configuration**:
	 * Functions can be configured in two formats:
	 * 1. **Legacy format** (string[]): Simple array of function names (all default to HTTP trigger)
	 * 2. **New format** (FunctionConfig[]): Array of function config objects with:
	 *    - `name`: Function name (must match exported function name)
	 *    - `trigger`: Trigger type ('http', 'schedule', or 'eventarc')
	 *    - `schedule`: Schedule expression (required for 'schedule' trigger, e.g., 'every 24 hours', '0 2 * * *')
	 *    - `resources`: Per-function resource configuration:
	 *      - `cpu`: CPU allocation (e.g., '1', '2', '4')
	 *      - `memory`: Memory allocation (e.g., '512Mi', '1Gi', '2Gi', '4Gi', '8Gi')
	 *      - `timeout`: Timeout in seconds (default: 300, max: 3600)
	 *      - `concurrency`: Container concurrency (default: 80, max: 1000)
	 *      - `minInstances`: Minimum number of instances (default: 0)
	 *      - `maxInstances`: Maximum number of instances (default: 100)
	 *
	 * **Trigger Types**:
	 * - `http`: HTTP-triggered function (deployed as Cloud Run service)
	 * - `schedule`: Scheduled function (requires `schedule` property, deployed as Cloud Run service with Cloud Scheduler)
	 * - `eventarc`: Event-triggered function (deployed as Cloud Run service with Eventarc)
	 *
	 * **Requirements**:
	 * - `--deploy-image <tag>` CLI flag with tag value
	 * - `containerDeployment` config in unit config
	 * - `functions` array in unit config (legacy or new format)
	 * - Image must already exist in Artifact Registry (built via buildPushImage)
	 * - gcloud CLI installed and authenticated
	 * - Cloud Functions API enabled in GCP project
	 * - Cloud Scheduler API enabled (for scheduled functions)
	 *
	 * **Note on Request Size Limits**:
	 * The `PayloadTooLargeError` is typically caused by Express body-parser limits, not Cloud Run limits.
	 * Configure `bodyParserLimit` in your HttpServer module config to increase the limit (default: 200kb).
	 * Cloud Run supports request bodies up to 32MB, but Express must be configured to accept them.
	 */
	async deployImage() {
		const imageTag = this.runtimeContext.runtimeParams.deployImage;
		// Tag is validated by CLI param processor

		const containerDeployment = this.config.containerDeployment;
		if (!containerDeployment) {
			throw new ImplementationMissingException(`Missing containerDeployment config in unit ${this.config.key}`);
		}

		const artifactRegistry = containerDeployment.artifactRegistry;
		const imageName = containerDeployment.imageName;

		const artifactRegistryPath = `${artifactRegistry.region}-docker.pkg.dev/${artifactRegistry.projectId}/${artifactRegistry.repository}`;
		// Use 'latest' tag if no specific tag provided, otherwise use the provided tag
		const imageTagToUse = imageTag || CONST_LatestTag;
		const imageReference = `${artifactRegistryPath}/${imageName}:${imageTagToUse}`;

		this.logInfo(`Deploying container image: ${imageReference}`);

		if (this.config.runtime === 'node') {
			await this.deployNodeContainer(imageReference, resolveCloudRunRegion(containerDeployment));
			return;
		}

		// Validate that configured functions exist in compiled code
		await this.validateFunctionsExist();

		// Delete functions if requested
		await this.deleteFunctions();

		// Determine which functions to deploy
		const deployFunctionParam = this.runtimeContext.runtimeParams.deployFunction;
		const allFunctionConfigs = this.normalizeFunctionConfigs();
		let functionsToDeploy: FunctionConfig[];

		if (deployFunctionParam) {
			// Deploy single function
			const functionConfig = this.getFunctionConfig(deployFunctionParam);
			if (!functionConfig) {
				const functionNames = this.getFunctionNames();
				throw new ImplementationMissingException(`Function '${deployFunctionParam}' not found in configured functions: ${functionNames.join(', ')}`);
			}
			functionsToDeploy = [functionConfig];
		} else {
			// Deploy all functions from config
			functionsToDeploy = allFunctionConfigs;
		}

		const region = resolveCloudRunRegion(containerDeployment);
		// Use runtime project ID (where function is deployed), not Artifact Registry project ID
		const envConfig = this.getEnvConfig();
		const runtimeProjectId = envConfig.projectId;

		for (const functionConfig of functionsToDeploy) {
			if (functionConfig.trigger === 'schedule' && !functionConfig.schedule)
				throw new ImplementationMissingException(`Function '${functionConfig.name}' has trigger type 'schedule' but no schedule expression is configured. Add 'schedule' property to function config.`);
		}

		await this.prepareFunctionDeployDirs(functionsToDeploy.map(functionConfig => functionConfig.name));

		this.logInfo(`Deploying ${functionsToDeploy.length} function(s) in parallel: ${functionsToDeploy.map(f => f.name).join(', ')}`);

		await Promise.all(functionsToDeploy.map(functionConfig =>
			this.deployOneFunction(functionConfig, imageReference, region, runtimeProjectId)
		));

		this.logInfo(`Functions deployed: `, this.functions);
	}

	private vpcAnnotationsYaml(vpc?: FunctionVpcConfig): string {
		if (!vpc)
			return '';

		const egress = vpc.egress ?? 'private-ranges-only';
		if (egress !== 'all-traffic' && egress !== 'private-ranges-only')
			throw new ImplementationMissingException(`vpc.egress must be all-traffic or private-ranges-only`);

		const interfaces = JSON.stringify([{network: vpc.network, subnetwork: vpc.subnet}]);
		return [
			`        run.googleapis.com/network-interfaces: '${interfaces}'`,
			`        run.googleapis.com/vpc-access-egress: ${egress}`,
		].join('\n');
	}

	private async deployOneFunction(functionConfig: FunctionConfig, imageReference: string, region: string, runtimeProjectId: string) {
		const functionName = functionConfig.name;
		const trigger = functionConfig.trigger;
		// Cloud Run service names cannot contain underscores, convert to dashes.
		// FUNCTION_TARGET must use the original function name (with underscore) as it's exported in code.
		const serviceName = functionName.replace(/_/g, '-');
		const deployDir = this.functionDeployDir(functionName);

		this.logInfo(`Deploying function: ${functionName}`);
		this.logInfo(`  Service name: ${serviceName} (Cloud Run requires dashes, not underscores)`);
		this.logInfo(`  Function target: ${functionName} (original function name for FUNCTION_TARGET)`);
		this.logInfo(`  Trigger type: ${trigger}`);
		this.logInfo(`  Deploy dir: ${deployDir}`);

		const locationId = region.replace(/\d+$/, '');
		const firebaseConfig = {
			projectId: runtimeProjectId,
			databaseURL: resolveDatabaseURL(runtimeProjectId, region, this.resolveConfiguredDatabaseURL()),
			storageBucket: `${runtimeProjectId}.appspot.com`,
			locationId: locationId
		};

		const firebaseConfigJson = JSON.stringify(firebaseConfig);
		const envVars: Record<string, string> = {
			FUNCTION_TARGET: functionName,
			GCLOUD_PROJECT: runtimeProjectId,
			GOOGLE_CLOUD_PROJECT: runtimeProjectId,
			FIREBASE_CONFIG: firebaseConfigJson,
			EVENTARC_CLOUD_EVENT_SOURCE: `projects/${runtimeProjectId}/locations/${region}/services/${serviceName}`,
			LOG_EXECUTION_ID: 'true'
		};

		if (trigger === 'schedule' && functionConfig.schedule)
			envVars.SCHEDULE = functionConfig.schedule;

		await FileSystemUtils.file.write.json(resolve(deployDir, 'env-vars.json'), envVars);

		const resources = functionConfig.resources;
		const envVarsYaml = Object.entries(envVars)
			.map(([name, value]) => {
				const escapedValue = typeof value === 'string'
					? JSON.stringify(value)
					: value;
				return `        - name: ${name}\n          value: ${escapedValue}`;
			})
			.join('\n');

		const serviceAccountYaml = functionConfig.serviceAccountName
			? `      serviceAccountName: ${functionConfig.serviceAccountName}`
			: '';

		const cpuValue = resources?.cpu !== undefined
			? (typeof resources.cpu === 'number' ? resources.cpu.toString() : resources.cpu)
			: '1';

		const serviceYamlParams = {
			SERVICE_NAME: serviceName,
			FUNCTION_NAME: functionName,
			REGION: region,
			RUNTIME_PROJECT_ID: runtimeProjectId,
			IMAGE_REFERENCE: imageReference,
			TRIGGER_TYPE: trigger === 'http' ? 'HTTP_TRIGGER' : 'EVENT_TRIGGER',
			MAX_INSTANCES: (resources?.maxInstances ?? 100).toString(),
			MIN_INSTANCES: (resources?.minInstances ?? 0).toString(),
			CONCURRENCY: (resources?.concurrency ?? 100).toString(),
			TIMEOUT: (resources?.timeout ?? 540).toString(),
			CPU: cpuValue,
			MEMORY: resources?.memory || '2Gi',
			ENV_VARS: envVarsYaml,
			SERVICE_ACCOUNT: serviceAccountYaml,
			INVOKER_IAM_DISABLED: invokerIamDisabled(trigger),
			VPC_ANNOTATIONS: this.vpcAnnotationsYaml(functionConfig.vpc),
		};

		const serviceYamlFile = resolve(deployDir, 'service.yaml');
		await FileSystemUtils.file.template.copy(FunctionBuildTemplateFiles.serviceYaml, serviceYamlFile, serviceYamlParams);
		this.logInfo(`Created service YAML at ${serviceYamlFile}`);

		const gcloudDeployCommand = `gcloud run services replace service.yaml --region=${region} --project=${runtimeProjectId}`;

		if (this.runtimeContext.runtimeParams.dryRun) {
			this.logInfo(`[DRY RUN] Would execute: ${gcloudDeployCommand}`);
			this.logScheduleDryRun(functionConfig, serviceName, region);
			return;
		}

		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.setUID(`${this.config.key}--${serviceName}`)
			.cd(deployDir)
			.setLogLevelFilter(deployLogFilter);

		await this.executeAsyncCommando(commando, gcloudDeployCommand, (stdout, stderr, exitCode) => {
			if (exitCode === 0)
				return;

			throw new CommandoException(`Failed to deploy function ${functionName} with exit code ${exitCode}`, stdout, stderr, exitCode);
		});

		const serviceUrl = await this.readServiceUrl(commando, serviceName, region, runtimeProjectId, functionName);
		if (serviceUrl) {
			this.functions[functionName] = serviceUrl;
			this.logInfo(`Function ${functionName} deployed at: ${serviceUrl}`);
		}
		await this.ensureCloudScheduler(commando, functionConfig, serviceName, region, runtimeProjectId, serviceUrl);
	}

	private async deployNodeContainer(imageReference: string, region: string) {
		const envConfig = this.getEnvConfig();
		const runtimeProjectId = envConfig.projectId;
		const allFunctionConfigs = this.normalizeFunctionConfigs();

		await this.prepareFunctionDeployDirs(allFunctionConfigs.map(functionConfig => functionConfig.name));

		await Promise.all(allFunctionConfigs.map(functionConfig =>
			this.deployOneNodeService(functionConfig, imageReference, region, runtimeProjectId)
		));

		this.logInfo(`Node services deployed: `, this.functions);
	}

	private async deployOneNodeService(functionConfig: FunctionConfig, imageReference: string, region: string, runtimeProjectId: string) {
		const serviceName = functionConfig.name.replace(/_/g, '-');
		const resources = functionConfig.resources;
		const deployDir = this.functionDeployDir(functionConfig.name);

		this.logInfo(`Deploying Node container as Cloud Run service: ${serviceName}`);
		this.logInfo(`  Deploy dir: ${deployDir}`);

		const locationId = region.replace(/\d+$/, '');
		const envVars: Record<string, string> = {
			GCLOUD_PROJECT: runtimeProjectId,
			GOOGLE_CLOUD_PROJECT: runtimeProjectId,
			FIREBASE_CONFIG: JSON.stringify({
				projectId: runtimeProjectId,
				databaseURL: resolveDatabaseURL(runtimeProjectId, region, this.resolveConfiguredDatabaseURL()),
				storageBucket: `${runtimeProjectId}.appspot.com`,
				locationId: locationId,
			}),
		};

		const envVarsYaml = Object.entries(envVars)
			.map(([name, value]) => {
				const escapedValue = typeof value === 'string' ? JSON.stringify(value) : value;
				return `        - name: ${name}\n          value: ${escapedValue}`;
			})
			.join('\n');

		const serviceAccountYaml = functionConfig.serviceAccountName
			? `      serviceAccountName: ${functionConfig.serviceAccountName}`
			: '';

		const cpuValue = resources?.cpu !== undefined
			? (typeof resources.cpu === 'number' ? resources.cpu.toString() : resources.cpu)
			: '1';

		const serviceYamlParams = {
			SERVICE_NAME: serviceName,
			REGION: region,
			RUNTIME_PROJECT_ID: runtimeProjectId,
			IMAGE_REFERENCE: imageReference,
			MAX_INSTANCES: (resources?.maxInstances ?? 100).toString(),
			MIN_INSTANCES: (resources?.minInstances ?? 0).toString(),
			CONCURRENCY: (resources?.concurrency ?? 100).toString(),
			TIMEOUT: (resources?.timeout ?? 540).toString(),
			CPU: cpuValue,
			MEMORY: resources?.memory || '2Gi',
			ENV_VARS: envVarsYaml,
			SERVICE_ACCOUNT: serviceAccountYaml,
			INVOKER_IAM_DISABLED: invokerIamDisabled(functionConfig.trigger),
			VPC_ANNOTATIONS: this.vpcAnnotationsYaml(functionConfig.vpc),
		};

		const serviceYamlFile = resolve(deployDir, 'service.yaml');
		await FileSystemUtils.file.template.copy(FunctionBuildTemplateFiles.serviceNodeYaml, serviceYamlFile, serviceYamlParams);
		this.logInfo(`Created service YAML at ${serviceYamlFile}`);

		const gcloudDeployCommand = `gcloud run services replace service.yaml --region=${region} --project=${runtimeProjectId}`;

		if (this.runtimeContext.runtimeParams.dryRun) {
			this.logInfo(`[DRY RUN] Would execute: ${gcloudDeployCommand}`);
			this.logScheduleDryRun(functionConfig, serviceName, region);
			return;
		}

		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.setUID(`${this.config.key}--${serviceName}`)
			.cd(deployDir)
			.setLogLevelFilter(deployLogFilter);

		await this.executeAsyncCommando(commando, gcloudDeployCommand, (stdout, stderr, exitCode) => {
			if (exitCode === 0)
				return;

			throw new CommandoException(`Failed to deploy service ${serviceName} with exit code ${exitCode}`, stdout, stderr, exitCode);
		});

		const serviceUrl = await this.readServiceUrl(commando, serviceName, region, runtimeProjectId, functionConfig.name);
		if (serviceUrl) {
			this.functions[functionConfig.name] = serviceUrl;
			this.logInfo(`Service ${serviceName} deployed at: ${serviceUrl}`);
		}
		await this.ensureCloudScheduler(commando, functionConfig, serviceName, region, runtimeProjectId, serviceUrl);
	}

	private functionDeployDir(functionName: string): string {
		return resolve(this.config.fullPath, CONST_TrashDir, 'deploy-image', functionName.replace(/_/g, '-'));
	}

	private async prepareFunctionDeployDirs(functionNames: string[]) {
		const root = resolve(this.config.fullPath, CONST_TrashDir, 'deploy-image');
		await FileSystemUtils.folder.delete(root);
		await FileSystemUtils.folder.create(root);

		const seen = new Map<string, string>();
		for (const functionName of functionNames) {
			const dir = this.functionDeployDir(functionName);
			const owner = seen.get(dir);
			if (owner)
				throw new ImplementationMissingException(`Functions '${owner}' and '${functionName}' both deploy into ${dir}`);

			seen.set(dir, functionName);
			await FileSystemUtils.folder.create(dir);
		}
	}


	private logScheduleDryRun(functionConfig: FunctionConfig, serviceName: string, region: string) {
		if (functionConfig.trigger !== 'schedule')
			return;

		const cron = cloudSchedulerCron(functionConfig.schedule ?? '');
		this.logInfo(`[DRY RUN] Would create Cloud Scheduler job ${serviceName} in ${region} on '${cron}', private to its invoker`);
	}

	private async readServiceUrl(commando: CommandoInteractive, serviceName: string, region: string, projectId: string, functionName: string): Promise<string> {
		let url = '';
		const getUrlCommand = `gcloud run services describe ${serviceName} --region=${region} --project=${projectId} --format="value(status.url)"`;
		await this.executeAsyncCommando(commando, getUrlCommand, (stdout, stderr, exitCode) => {
			if (exitCode === 0) {
				url = stdout.trim();
				return;
			}

			this.logWarning(`Failed to retrieve URL for function ${functionName}: ${stderr || stdout}`);
		});
		return url;
	}

	/**
	 * A schedule trigger is a private Cloud Run service plus a Cloud Scheduler
	 * HTTP job. The job calls the service with an OIDC token from the service
	 * account that is allowed to invoke it.
	 */
	private async ensureCloudScheduler(commando: CommandoInteractive, functionConfig: FunctionConfig, serviceName: string, region: string, projectId: string, serviceUrl: string) {
		if (functionConfig.trigger !== 'schedule')
			return;

		if (!serviceUrl)
			throw new ImplementationMissingException(`Scheduled function '${functionConfig.name}' deployed without a Cloud Run URL, so no scheduler job was created`);

		const cron = cloudSchedulerCron(functionConfig.schedule ?? '');
		const invoker = functionConfig.serviceAccountName ?? await this.defaultComputeServiceAccount(commando, projectId);
		const bindInvoker = `gcloud run services add-iam-policy-binding ${serviceName} --region=${region} --project=${projectId} --member=serviceAccount:${invoker} --role=roles/run.invoker`;
		await this.executeAsyncCommando(commando, bindInvoker, (stdout, stderr, exitCode) => {
			if (exitCode !== 0)
				throw new CommandoException(`Failed to grant ${invoker} run.invoker on ${serviceName}`, stdout, stderr, exitCode);
		});

		const describeJob = `gcloud scheduler jobs describe ${serviceName} --location=${region} --project=${projectId}`;
		let jobExists = false;
		await this.executeAsyncCommando(commando, describeJob, (stdout, stderr, exitCode) => {
			jobExists = exitCode === 0;
		});

		const verb = jobExists ? 'update' : 'create';
		const upsertJob = `gcloud scheduler jobs ${verb} http ${serviceName} --location=${region} --project=${projectId} --schedule='${cron}' --uri='${serviceUrl}' --http-method=POST --oidc-service-account-email=${invoker} --oidc-token-audience='${serviceUrl}'`;
		await this.executeAsyncCommando(commando, upsertJob, (stdout, stderr, exitCode) => {
			if (exitCode !== 0)
				throw new CommandoException(`Failed to ${verb} Cloud Scheduler job ${serviceName}`, stdout, stderr, exitCode);
		});
		this.logInfo(`Cloud Scheduler job ${serviceName} ${verb}d on '${cron}'`);
	}

	private async defaultComputeServiceAccount(commando: CommandoInteractive, projectId: string): Promise<string> {
		let projectNumber = '';
		const describeProject = `gcloud projects describe ${projectId} --format="value(projectNumber)"`;
		await this.executeAsyncCommando(commando, describeProject, (stdout, stderr, exitCode) => {
			if (exitCode !== 0)
				throw new CommandoException(`Failed to read project number for ${projectId}`, stdout, stderr, exitCode);
			projectNumber = stdout.trim();
		});
		if (!projectNumber)
			throw new ImplementationMissingException(`Project ${projectId} has no project number, so the scheduler has no invoker service account`);

		return `${projectNumber}-compute@developer.gserviceaccount.com`;
	}

	//######################### ResolveConfig Logic #########################

	private getEnvConfig() {
		const envConfig = this.config.envConfig;
		if (!envConfig)
			throw new ImplementationMissingException(`Missing EnvConfig in unit ${this.config.key}`);

		return envConfig;
	}

	private resolveConfiguredDatabaseURL() {
		const projectRoot = this.runtimeContext.parentUnit?.config.fullPath ?? this.config.fullPath;
		return readThunderScriptsDatabaseURL(projectRoot, this.runtimeContext.runtimeParams.environment);
	}

	private async resolveFunctionsRC() {
		const envConfig = this.getEnvConfig();
		const rcConfig = {
			projects: {
				default: envConfig.projectId
			},
			targets: {
				[envConfig.projectId]: {
					database: {
						[envConfig.projectId]: [envConfig.projectId]
					}
				}
			}
		};
		const targetPath = resolve(this.config.fullPath, CONST_FirebaseRC);
		await FileSystemUtils.file.write.json(targetPath, rcConfig);
	}

	private async resolveProxyFile() {
		const envConfig = this.getEnvConfig();
		const targetPath = this.pathToProxy();
		const templatePath = this.runtimeContext.baiConfig.files?.backend?.proxy ?? Default_Files.backend!.proxy!;

		await FileSystemUtils.folder.create(resolve(this.config.fullPath, '.trash/proxy'));

		const params = {
			PROJECT_ID: `${envConfig.projectId}`,
			PROXY_PORT: `${this.config.basePort}`,
			SERVER_PORT: `${this.config.basePort + 1}`,
			PATH_TO_SSL_KEY: `${this.config.sslKey}`,
			PATH_TO_SSL_CERTIFICATE: `${this.config.sslCert}`,
		};
		await FileSystemUtils.file.template.copy(templatePath, targetPath, params);
	}

	private pathToProxy() {
		return resolve(this.config.fullPath, '.trash/proxy/proxy.ts');
	}

	private async resolveConfigDir() {
		//Create the dir if it doesn't exist
		const pathToFirebaseConfigFolder = `${this.config.fullPath}/${this.config.pathToFirebaseConfig}`;
		await FileSystemUtils.folder.create(pathToFirebaseConfigFolder);

		//Fill config dir with relevant files for each file that doesn't exist
		const defaultFiles = this.runtimeContext.baiConfig.files?.firebase;
		if (!defaultFiles) {
			this.logError('No defaultFileRoutes in project config');
			return;
		}

		await Promise.all(Const_FirebaseConfigKeys.map(async firebaseConfigKey => {
				const pathToConfigFile = `${pathToFirebaseConfigFolder}/${Const_FirebaseDefaultsKeyToFile[firebaseConfigKey]}`;
				if (!defaultFiles[firebaseConfigKey])
					return;

				const path = resolve(this.runtimeContext.parentUnit.config.fullPath, defaultFiles[firebaseConfigKey]);
				await FileSystemUtils.file.copy(path, pathToConfigFile);
			})
		);
	}

	private async resolveFunctionsJSON() {
		const envConfig = this.getEnvConfig();
		const targetPath = `${this.config.fullPath}/${CONST_FirebaseJSON}`;
		let fileContent;

		// Check if container deployment is active
		const deployImageTag = this.runtimeContext.runtimeParams.deployImage;
		const isContainerDeployment = !!deployImageTag && !!this.config.containerDeployment;

		if (envConfig.isLocal) {
			const port = this.config.basePort;
			fileContent = {
				database: [{
					target: this.config.envConfig.projectId,
					rules: `${this.config.pathToFirebaseConfig}/database.rules.json`
				}],
				firestore: {
					rules: `${this.config.pathToFirebaseConfig}/firestore.rules`,
					indexes: `${this.config.pathToFirebaseConfig}/firestore.indexes.json`
				},
				storage: {
					rules: `${this.config.pathToFirebaseConfig}/storage.rules`
				},
				remoteconfig: {
					template: `${this.config.pathToFirebaseConfig}/remoteconfig.template.json`
				},
				functions: {
					ignore: this.config.ignore,
					source: '.',
					predeploy: [
						'echo "Thunderstorm - Local environment is not deployable... Aborting..." && exit 2'
					]
				},
				emulators: {
					singleProjectMode: true,
					functions: {port: port + 1},
					database: {port: port + 2},
					firestore: {
						port: port + 3,
						websocketPort: port + 4
					},
					pubsub: {port: port + 5},
					storage: {port: port + 6},
					auth: {port: port + 7},
					ui: {port: port + 8, enabled: true},
					hub: {port: port + 9},
					logging: {port: port + 10}
				}
			};
		} else if (isContainerDeployment) {
			// Container-based deployment
			// For container deployment, source must still point to a directory (for compatibility)
			// The container image is specified via --docker-image flag in gcloud functions deploy
			fileContent = {
				functions: {
					source: this.config.output.replace(`${this.config.fullPath}/`, ''),
					ignore: this.config.ignore,
				}
			};
		} else {
			// Source-based deployment (existing behavior)
			fileContent = {
				functions: {
					source: this.config.output.replace(`${this.config.fullPath}/`, ''),
					ignore: this.config.ignore,
					runtime: 'nodejs26',
				}
			};
		}

		await FileSystemUtils.file.write.json(targetPath, fileContent);
	}

	private async resolveFunctionsRuntimeConfig() {
		const envConfig = this.getEnvConfig();
		const targetPath = `${this.config.fullPath}/src/main/config.ts`;
		const envKey = this.runtimeContext.runtimeParams.environment;
		const beConfig = {
			envKey,
			pathToDefaultConfig: envConfig.defaultConfig ?? `/_config/default`,
			pathToEnvOverrideConfig: envConfig.defaultConfig ?? `/_config/${envKey}`,
		};

		const inLocalIgnoreTLS = `${envConfig.isLocal ? '// @ts-ignore\nprocess.env[\'NODE_TLS_REJECT_UNAUTHORIZED\'] = 0;\n\n' : ''}`;
		const fileContent = `${inLocalIgnoreTLS}export const Environment = ${JSON.stringify(beConfig)};`;
		await FileSystemUtils.file.write(targetPath, fileContent);
	}

	//######################### Compile Logic #########################

	private async createAppVersionFile() {
		//Writing the file to the package source instead of the output is fine,
		//copyAssetsToOutput will move the file to output
		const targetPath = `${this.config.fullPath}/src/main/${CONST_VersionApp}`;
		const appVersion = this.runtimeContext.version;
		await FileSystemUtils.file.write.json(targetPath, {version: appVersion});
	}

	/**
	 * In-repo packages that must ship as `file:` deps in the Cloud Run image.
	 * Walks the app package.json plus each vendored unit's package.json so a nested
	 * lib (e.g. organization-backend → passkey) is copied even if the BAI graph omitted it.
	 */
	private unitsToVendorIntoImage(): Unit_TypescriptLib[] {
		const innerByKey = new Map<string, Unit_TypescriptLib>();
		for (const unit of this.runtimeContext.childUnits) {
			if (unit.isInstanceOf(Unit_TypescriptLib))
				innerByKey.set(unit.config.key, unit as Unit_TypescriptLib);
		}

		const byKey = new Map<string, Unit_TypescriptLib>();
		const stack: Unit_TypescriptLib[] = [...(this.dependencyUnits ?? [])];
		for (const key of _keys(this.config.packageJson.dependencies ?? {})) {
			const unit = innerByKey.get(String(key));
			if (unit)
				stack.push(unit);
		}

		while (stack.length) {
			const unit = stack.pop()!;
			if (byKey.has(unit.config.key))
				continue;
			byKey.set(unit.config.key, unit);
			for (const key of _keys(unit.config.packageJson.dependencies ?? {})) {
				const dep = innerByKey.get(String(key));
				if (dep)
					stack.push(dep);
			}
		}
		return [...byKey.values()];
	}

	protected deriveDistDependencies() {
		return this.unitsToVendorIntoImage().reduce((dependencies, unit) => {
			dependencies[unit.config.key] = `file:.dependencies/${unit.config.key}`;
			return dependencies;
		}, super.deriveDistDependencies());
	}

	private async rewriteVendoredPackageJsonAsSiblings(packageJsonPath: string, vendoredKeys: Set<string>) {
		if (!existsSync(packageJsonPath))
			return;

		const pkg = await FileSystemUtils.file.read.json<{
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
		}>(packageJsonPath);
		let changed = false;
		for (const field of ['dependencies', 'devDependencies'] as const) {
			const deps = pkg[field];
			if (!deps)
				continue;
			for (const key of _keys(deps)) {
				if (!vendoredKeys.has(String(key)))
					continue;
				const next = vendoredFileSpecifier(
					dirname(packageJsonPath),
					String(key),
					resolve(this.config.output, '.dependencies'),
				);
				if (deps[key] !== next) {
					deps[key] = next;
					changed = true;
				}
			}
		}
		if (changed)
			await FileSystemUtils.file.write.json(packageJsonPath, pkg);
	}

	private async createDependenciesDir() {
		const units = this.unitsToVendorIntoImage();
		const vendoredKeys = new Set(units.map(unit => unit.config.key));
		await Promise.all(units.map(async unit => {
			const dependencyOutputPath = `${unit.config.output}/`;
			const targetPath = `${this.config.output}/.dependencies/${unit.config.key}/`;
			await FileSystemUtils.folder.create(targetPath);

			await this.allocateCommando()
				.append(`rsync -a --delete ${dependencyOutputPath} ${targetPath}`)
				.execute();
		}));

		await Promise.all(units.map(unit =>
			this.rewriteVendoredPackageJsonAsSiblings(`${this.config.output}/.dependencies/${unit.config.key}/${CONST_PackageJSON}`, vendoredKeys)));

		const rootPackageJsonPath = resolve(this.config.output, CONST_PackageJSON);
		const rootPkg = await FileSystemUtils.file.read.json<{ dependencies?: Record<string, string> }>(rootPackageJsonPath);
		rootPkg.dependencies = rootPkg.dependencies ?? {};
		for (const key of vendoredKeys)
			rootPkg.dependencies[key] = `file:.dependencies/${key}`;
		await FileSystemUtils.file.write.json(rootPackageJsonPath, rootPkg);
	}

	//######################### Launch Logic #########################

	private async runProxy(onReady?: () => void) {
		await this.resolveProxyFile();

		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.cd(this.config.fullPath);

		let readyFired = false;
		commando.addLogProcessor((log) => {
			if (!readyFired && log.includes('SSL proxy started at port')) {
				readyFired = true;
				onReady?.();
			}
			return true;
		});

		await this.executeAsyncCommando(commando, `${this.npmCommand('tsx')} .trash/proxy/proxy.ts`);
		this.logWarning('PROXY TERMINATED');
	}

	private async runDirectNode() {
		const projectId = this.config.envConfig.projectId;
		const port = this.config.basePort;

		const {ready, terminated: emulatorTerminated} = this.startEmulators();
		await ready;

		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.setUID(this.config.key)
			.cd(this.config.fullPath)
			.setLogLevelFilter((log, type) => {
				if (this.emulatorLogStrings.error.some(errStr => log.includes(errStr)))
					return LogLevel.Error;

				if (this.emulatorLogStrings.warning.some(warnStr => log.includes(warnStr)))
					return LogLevel.Warning;
			})
			.onLog(/.*Listening on port.*/, () => this.setStatus('Launch Complete'));

		if (this.config.mongo)
			commando.custom(`export MONGODB_EMULATOR_HOST=localhost:${this.resolveMongoPort()}`);

		// Storm HttpServer reads BACKEND_PORT (not BAI's unitConfig basePort).
		commando.custom(`export BACKEND_PORT=${port}`);
		commando.custom(`export PORT_BACKEND_APEX=${port}`);
		const mcpBridgePort = process.env.PORT_MCP_BRIDGE || (port === 8352 ? '9999' : '10999');
		commando.custom(`export PORT_MCP_BRIDGE=${mcpBridgePort}`);

		commando.custom(`export GCLOUD_PROJECT=${projectId}`);
		commando.custom(`export GOOGLE_CLOUD_PROJECT=${projectId}`);
		commando.custom(`export FUNCTIONS_EMULATOR=true`);
		commando.custom(`export FIREBASE_DATABASE_EMULATOR_HOST=localhost:${port + 2}`);
		commando.custom(`export FIREBASE_AUTH_EMULATOR_HOST=localhost:${port + 7}`);
		commando.custom(`export FIRESTORE_EMULATOR_HOST=localhost:${port + 3}`);
		commando.custom(`export FIREBASE_STORAGE_EMULATOR_HOST=localhost:${port + 6}`);
		commando.custom(`export PUBSUB_EMULATOR_HOST=localhost:${port + 5}`);

		const firebaseConfig = JSON.stringify({
			projectId,
			databaseURL: `http://localhost:${port + 2}?ns=${projectId}`,
			storageBucket: `${projectId}.appspot.com`,
		});
		commando.custom(`export FIREBASE_CONFIG='${firebaseConfig}'`);

		const inspectFlag = this.runtimeContext.runtimeParams.debugBackend
			? `--inspect=0.0.0.0:${this.config.debugPort}` : '';

		const entryPoint = `${this.config.output}/index.js`;
		const nodeCommand = `node --watch ${inspectFlag} ${entryPoint}`;

		// BaseStorm calls process.exit(StormConfigChangeExitCode) on RTDB config change.
		// node --watch should exit with that code, but can stay alive with a dead child;
		// force-kill the captured pid when we see the log so the restart loop unblocks.
		let nodePid: number | undefined;
		commando.onLog(/CONFIGURATION HAS CHANGED.*KILLING PROCESS/, () => {
			if (nodePid === undefined)
				return;

			this.logInfo('RTDB config changed — stopping node for restart...');
			void commando.killSubprocess(nodePid);
		});

		const waitForEntryPoint = async () => {
			while (!existsSync(entryPoint)) {
				if (this.shouldStop())
					return false;

				this.logInfo(`Waiting for ${entryPoint}...`);
				await this.interruptibleSleep(2 * Second);
			}
			return true;
		};

		while (!this.shouldStop()) {
			// Watch dies with MODULE_NOT_FOUND when compile wipes dist. Wait on every
			// restart, not just first start — otherwise the loop hammers the missing file.
			if (!await waitForEntryPoint())
				return this.terminateNode(emulatorTerminated);

			let exitCode = -1;
			nodePid = undefined;
			await this.executeAsyncCommando(commando, nodeCommand, (stdout, stderr, code) => exitCode = code, _pid => nodePid = _pid);

			// SIGINT (130) or SIGTERM (143) → intentional shutdown, stop.
			if (this.shouldStop() || exitCode === 130 || exitCode === 143)
				break;

			// Exit 0 without kill() in progress is not launch teardown — restart.
			// (BaseStorm uses exit 2 for RTDB config change; a spurious 0 must not
			// reach terminateNode while the emulator is still running.)
			if (exitCode === 0) {
				this.logWarning('Process exited (0) unexpectedly — restarting...');
				await this.interruptibleSleep(Second);
				continue;
			}

			if (exitCode === StormConfigChangeExitCode)
				this.logInfo('RTDB config changed — restarting node server...');
			else
				this.logWarning(`Process exited (${exitCode}), restarting...`);

			await this.interruptibleSleep(Second);
		}

		return this.terminateNode(emulatorTerminated);
	}

	/**
	 * The node loop ending is NOT the end of teardown: the firebase emulator runs
	 * as a sibling child that must finish its clean shutdown (export-on-exit) too.
	 * Awaiting its termination here keeps `launch()` open until the emulator is
	 * actually down — otherwise the outer run completes and `process.exit(0)` races
	 * the emulator's shutdown, orphaning firestore/pubsub.
	 */
	private async terminateNode(emulatorTerminated: Promise<void>) {
		await emulatorTerminated;
		this.logWarning('NODE SERVER TERMINATED');
	}

	/**
	 * Starts the firebase emulators and exposes two lifecycle handles:
	 * - `ready`: resolves once all emulators are up (the node server may start)
	 * - `terminated`: resolves once the emulator CLI has fully shut down
	 */
	private startEmulators(): { ready: Promise<void>; terminated: Promise<void> } {
		let resolveReady!: () => void;
		const ready = new Promise<void>(resolve => resolveReady = resolve);

		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.setUID(`${this.config.key}-emulators`)
			.cd(this.config.fullPath)
			.setLogLevelFilter((log, type) => {
				if (this.emulatorLogStrings.error.some(errStr => log.includes(errStr)))
					return LogLevel.Error;

				if (this.emulatorLogStrings.warning.some(warnStr => log.includes(warnStr)))
					return LogLevel.Warning;
			})
			.onLog(/.*All emulators ready.*/, () => {
				this.logInfo('Firebase emulators ready — starting Node server');
				resolveReady();
			});

		const terminated = this.executeAsyncCommando(commando, `${this.npmCommand('firebase')} emulators:start --only database,auth,storage,firestore,pubsub --project ${this.config.envConfig.projectId} --export-on-exit --import=${this.config.pathToEmulatorData}`)
			.then(() => this.logWarning('EMULATORS TERMINATED'));

		return {ready, terminated};
	}

	private async runEmulator() {
		const commando = this.allocateCommando(Commando_NVM).applyNVM()
			.setUID(this.config.key)
			.cd(this.config.fullPath)
			.setLogLevelFilter((log, type) => {
				if (this.emulatorLogStrings.error.some(errStr => log.includes(errStr)))
					return LogLevel.Error;

				if (this.emulatorLogStrings.warning.some(warnStr => log.includes(warnStr)))
					return LogLevel.Warning;
			})
			.onLog(/.*Emulator Hub running.*/, () => this.setStatus('Launch Complete'));

		if (this.config.mongo)
			commando.custom(`export MONGODB_EMULATOR_HOST=localhost:${this.resolveMongoPort()}`);

		await this.executeAsyncCommando(commando, `${this.npmCommand('firebase')} emulators:start --project ${this.config.envConfig.projectId} --export-on-exit --import=${this.config.pathToEmulatorData} ${this.runtimeContext.runtimeParams.debugBackend
			? `--inspect-functions ${this.config.debugPort}` : ''}`);
		this.logWarning('EMULATORS TERMINATED');
	}

}

