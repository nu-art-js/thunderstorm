import {expect} from 'chai';
import {mkdtempSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';
import {readThunderScriptsDatabaseURL, resolveCloudRunRegion, resolveDatabaseURL} from '../../main/units/implementations/firebase/common.js';

const artifactRegistry = {region: 'us-central1', repository: 'web-apps', projectId: 'images-project'};

describe('FIREBASE_CONFIG databaseURL from the Cloud Run region', () => {
	it('us-central1 uses the firebaseio.com default instance URL', () => {
		expect(resolveDatabaseURL('my-project', 'us-central1')).to.equal('https://my-project-default-rtdb.firebaseio.com');
	});

	it('any other region uses the regional firebasedatabase.app URL', () => {
		expect(resolveDatabaseURL('my-project', 'europe-west1')).to.equal('https://my-project-default-rtdb.europe-west1.firebasedatabase.app');
		expect(resolveDatabaseURL('my-project', 'asia-southeast1')).to.equal('https://my-project-default-rtdb.asia-southeast1.firebasedatabase.app');
	});

	it('follows runRegion, not the image region', () => {
		const region = resolveCloudRunRegion({artifactRegistry, runRegion: 'europe-west1'});
		expect(resolveDatabaseURL('my-project', region)).to.equal('https://my-project-default-rtdb.europe-west1.firebasedatabase.app');
	});

	it('falls back to the image region when runRegion is unset', () => {
		const region = resolveCloudRunRegion({artifactRegistry});
		expect(resolveDatabaseURL('my-project', region)).to.equal('https://my-project-default-rtdb.firebaseio.com');
	});

	it('uses the thunder-scripts databaseURL when that env sets one', () => {
		expect(resolveDatabaseURL('my-project', 'europe-west1', 'https://my-project-rtdb.europe-west1.firebasedatabase.app/'))
			.to.equal('https://my-project-rtdb.europe-west1.firebasedatabase.app');
	});

	it('reads the env databaseURL from thunder-scripts.json', () => {
		const projectRoot = mkdtempSync(join(tmpdir(), 'rtdb-url-'));
		writeFileSync(join(projectRoot, 'thunder-scripts.json'), JSON.stringify({
			rtdb: {
				planes: {
					staging: {databaseURL: 'https://my-project-rtdb.europe-west1.firebasedatabase.app'},
					prod: {databaseURL: 'https://my-project-prod-rtdb.europe-west1.firebasedatabase.app'}
				}
			}
		}));

		expect(readThunderScriptsDatabaseURL(projectRoot, 'staging'))
			.to.equal('https://my-project-rtdb.europe-west1.firebasedatabase.app');
		expect(readThunderScriptsDatabaseURL(projectRoot, 'prod'))
			.to.equal('https://my-project-prod-rtdb.europe-west1.firebasedatabase.app');
	});

	it('returns undefined when thunder-scripts.json has no databaseURL for that env', () => {
		const projectRoot = mkdtempSync(join(tmpdir(), 'rtdb-url-'));
		writeFileSync(join(projectRoot, 'thunder-scripts.json'), JSON.stringify({rtdb: {planes: {staging: {location: 'europe-west1'}}}}));
		expect(readThunderScriptsDatabaseURL(projectRoot, 'staging')).to.equal(undefined);
	});
});
