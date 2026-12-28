import {LogTypes} from '@nu-art/commando';
import {Logger, LogLevel} from '@nu-art/ts-common';
import {CommandoException} from '@nu-art/commando';
import {CommandoInteractive} from '@nu-art/commando';
import {existsSync, readFileSync} from 'fs';
import {resolve} from 'path';

const warn = ['missing required API'];
const info = ['=== Deploying', 'functions: Successfully deployed function'];
const infoStartsWith = ['✔ ', 'i '];

export const deployLogFilter = (log: string, std: LogTypes) => {
	if (log.startsWith('⚠ ') || warn.find(str => log.includes(str)))
		return LogLevel.Warning;

	if (infoStartsWith.find(str => log.startsWith(str)) || info.find(str => log.includes(str)))
		return LogLevel.Info;

	if (log.includes('Error:'))
		return LogLevel.Error;

	return LogLevel.Debug;
};

/**
 * Ensures an Artifact Registry repository exists, creating it if it doesn't.
 *
 * **Process**:
 * 1. Attempts to describe the repository to check if it exists
 * 2. If repository doesn't exist (NOT_FOUND), creates it with the specified format
 * 3. Ignores "already exists" errors during creation
 *
 * **Repository Formats**:
 * - `'docker'`: For Docker container images (uses `-docker.pkg.dev` domain)
 * - `'generic'`: For generic packages like tarballs (uses `-pkg.dev` domain)
 *
 * @param commando - CommandoInteractive instance for executing gcloud commands
 * @param artifactRegistry - Artifact Registry configuration
 * @param repositoryFormat - Repository format ('docker' or 'generic')
 * @param logger - Logger instance for logging messages
 */
export async function ensureArtifactRegistryRepository(
	commando: CommandoInteractive,
	artifactRegistry: { region: string; repository: string; projectId: string },
	repositoryFormat: 'docker' | 'generic',
	logger: Logger
): Promise<void> {
	const {region, repository, projectId} = artifactRegistry;

	// Check if repository exists
	logger.logDebug(`Checking if Artifact Registry repository exists: ${repository} in ${region}`);
	const repositoryExists = await commando
		.append(`gcloud artifacts repositories describe ${repository} --location=${region} --project=${projectId}`)
		.execute((stdout, stderr, exitCode) => {
			if (exitCode === 0)
				return true;

			// Check if error is NOT_FOUND
			if (stderr.includes('NOT_FOUND') || stderr.includes('not found'))
				return false;

			// Other errors should be thrown
			throw new CommandoException(`Failed to check repository existence (exit code ${exitCode})`, stdout, stderr, exitCode);
		});

	if (repositoryExists)
		return logger.logDebug(`Repository ${repository} already exists`);

	// Repository doesn't exist, create it
	logger.logInfo(`Creating Artifact Registry repository: ${repository} (format: ${repositoryFormat})`);
	await commando
		.append(`gcloud artifacts repositories create ${repository} --repository-format=${repositoryFormat} --location=${region} --project=${projectId} --description="Repository for ${repositoryFormat} artifacts"`)
		.execute((stdout, stderr, exitCode) => {
			if (exitCode === 0) {
				logger.logInfo(`Successfully created repository: ${repository}`);
				return;
			}
			// Check if error is "already exists" (might have been created between check and create)
			if (stderr.includes('already exists') || stderr.includes('ALREADY_EXISTS')) {
				logger.logDebug(`Repository ${repository} already exists (created concurrently)`);
				return;
			}
			throw new CommandoException(`Failed to create repository (exit code ${exitCode})`, stdout, stderr, exitCode);
		});
}

/**
 * Cloud Run region for a container deployment: `runRegion` when set, otherwise the Artifact Registry (image) region.
 */
export function resolveCloudRunRegion(containerDeployment: { runRegion?: string; artifactRegistry: { region: string } }): string {
	return containerDeployment.runRegion || containerDeployment.artifactRegistry.region;
}

/**
 * RTDB URL from thunder-scripts.json `rtdb.planes.<env>.databaseURL`, when that plane sets one.
 * A relocated database is not the default instance, so the region fallback below is not enough.
 */
export function readThunderScriptsDatabaseURL(projectRoot: string, env: string): string | undefined {
	const thunderPath = resolve(projectRoot, 'thunder-scripts.json');
	if (!existsSync(thunderPath))
		return undefined;

	const thunder = JSON.parse(readFileSync(thunderPath, 'utf8')) as {
		rtdb?: {planes?: {[env: string]: {databaseURL?: string}}}
	};
	const configured = thunder.rtdb?.planes?.[env]?.databaseURL;
	if (typeof configured !== 'string')
		return undefined;

	const url = configured.trim().replace(/\/$/, '');
	return url || undefined;
}

/**
 * FIREBASE_CONFIG.databaseURL: thunder-scripts.json when that env sets databaseURL,
 * otherwise the default instance URL for the Cloud Run region (resolveCloudRunRegion):
 * us-central1 -> https://<project>-default-rtdb.firebaseio.com, any other region ->
 * https://<project>-default-rtdb.<region>.firebasedatabase.app
 */
export function resolveDatabaseURL(projectId: string, region: string, configuredUrl?: string): string {
	if (configuredUrl)
		return configuredUrl.replace(/\/$/, '');
	if (region === 'us-central1')
		return `https://${projectId}-default-rtdb.firebaseio.com`;
	return `https://${projectId}-default-rtdb.${region}.firebasedatabase.app`;
}
