import {expect} from 'chai';
import {tsValidateResult} from '@nu-art/ts-common';
import {resolveCloudRunRegion} from '../../main/units/implementations/firebase/common.js';
import {containerDeploymentOf, containerDeploymentValidator, UnitMapper_FirebaseFunction_Class} from '../../main/units/discovery/resolvers/UnitMapper_FirebaseFunction.js';

const artifactRegistry = {region: 'us-central1', repository: 'web-apps', projectId: 'images-project'};

describe('containerDeployment Cloud Run region', () => {
	it('falls back to the Artifact Registry (image) region when runRegion is unset', () => {
		expect(resolveCloudRunRegion({artifactRegistry})).to.equal('us-central1');
	});

	it('uses runRegion for Cloud Run when set, independent of the image region', () => {
		expect(resolveCloudRunRegion({artifactRegistry, runRegion: 'europe-west1'})).to.equal('europe-west1');
		expect(artifactRegistry.region).to.equal('us-central1');
	});

	it('validates containerDeployment with and without runRegion', () => {
		const base = {artifactRegistry, imageName: 'booking-backend'};
		expect(tsValidateResult(base, containerDeploymentValidator)).to.be.undefined;
		expect(tsValidateResult({...base, runRegion: 'europe-west1'}, containerDeploymentValidator)).to.be.undefined;
	});

	it('rejects a non-string runRegion', () => {
		const invalid = {artifactRegistry, imageName: 'booking-backend', runRegion: 42};
		expect(tsValidateResult(invalid as any, containerDeploymentValidator)).to.not.be.undefined;
	});

	it('one environment can run in its own region, and the others keep the shared one', () => {
		const shared = {artifactRegistry, imageName: 'booking-backend', runRegion: 'us-central1'};
		const staging = containerDeploymentOf(shared, {runRegion: 'europe-west1'})!;
		expect(resolveCloudRunRegion(staging)).to.equal('europe-west1');
		expect(staging.artifactRegistry.region).to.equal('us-central1');
		expect(resolveCloudRunRegion(containerDeploymentOf(shared, {})!)).to.equal('us-central1');
		expect(shared.runRegion).to.equal('us-central1');
		expect(containerDeploymentOf(undefined, {runRegion: 'europe-west1'})).to.be.undefined;
	});

	it('an environment may name its region and its database, both as text', () => {
		const {envs} = UnitMapper_FirebaseFunction_Class.tsValidator_FirebaseFunction;
		const databaseURL = 'https://my-project-eu.europe-west1.firebasedatabase.app';
		expect(tsValidateResult({staging: {projectId: 'my-project', runRegion: 'europe-west1', databaseURL}} as any, envs)).to.be.undefined;
		expect(tsValidateResult({staging: {projectId: 'my-project', runRegion: 42}} as any, envs)).to.not.be.undefined;
		expect(tsValidateResult({staging: {projectId: 'my-project', databaseURL: 42}} as any, envs)).to.not.be.undefined;
	});
});
