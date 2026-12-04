import {buildConfigFromDBDef, ModuleFE_BaseApi} from '@nu-art/db-api-frontend';
import {ApiCallerEventType, CrudApiDef} from '@nu-art/db-api-shared';
import {ApiCaller} from '@nu-art/http-client';
import {ThunderDispatcher} from '@nu-art/thunder-core';
import {API_Circles, API_DocumentShare, ApiDef_Circles, ApiDef_DocumentShare, DatabaseDef_Circle, DBDef_Circle} from '@nu-art/permissions-shared';

export interface OnCircleUpdated {
	__onCircleUpdated: (...params: ApiCallerEventType<DatabaseDef_Circle['dbType']>) => void;
}

export const dispatch_onCircleChanged = new ThunderDispatcher<OnCircleUpdated, '__onCircleUpdated'>('__onCircleUpdated');

/** Circles (CRUD mirror) plus the circle operations and the reader-share calls. */
export class ModuleFE_Circle_Class
	extends ModuleFE_BaseApi<DatabaseDef_Circle> {

	constructor() {
		super({
			config: buildConfigFromDBDef<DatabaseDef_Circle>(DBDef_Circle),
			crudApiDef: CrudApiDef<DatabaseDef_Circle>(DBDef_Circle.dbKey),
			dispatcher: (...args) => dispatch_onCircleChanged.dispatchAll(...args),
		});
	}

	@ApiCaller(ApiDef_Circles.createCircle)
	async createCircle(_body: API_Circles['createCircle']['Body']): Promise<API_Circles['createCircle']['Response']> {
		return undefined as unknown as API_Circles['createCircle']['Response'];
	}

	@ApiCaller(ApiDef_Circles.createInvite)
	async createInvite(_body: API_Circles['createInvite']['Body']): Promise<API_Circles['createInvite']['Response']> {
		return undefined as unknown as API_Circles['createInvite']['Response'];
	}

	@ApiCaller(ApiDef_Circles.revokeInvite)
	async revokeInvite(_body: API_Circles['revokeInvite']['Body']): Promise<void> {
	}

	@ApiCaller(ApiDef_Circles.invitePreview)
	async invitePreview(_body: API_Circles['invitePreview']['Body']): Promise<API_Circles['invitePreview']['Response']> {
		return undefined as unknown as API_Circles['invitePreview']['Response'];
	}

	@ApiCaller(ApiDef_Circles.acceptInvite)
	async acceptInvite(_body: API_Circles['acceptInvite']['Body']): Promise<API_Circles['acceptInvite']['Response']> {
		return undefined as unknown as API_Circles['acceptInvite']['Response'];
	}

	@ApiCaller(ApiDef_Circles.transfer)
	async transfer(_body: API_Circles['transfer']['Body']): Promise<void> {
	}

	@ApiCaller(ApiDef_Circles.deleteCircle)
	async deleteCircle(_body: API_Circles['deleteCircle']['Body']): Promise<void> {
	}

	@ApiCaller(ApiDef_DocumentShare.shareReader)
	async shareReader(_body: API_DocumentShare['shareReader']['Body']): Promise<void> {
	}

	@ApiCaller(ApiDef_DocumentShare.unshareReader)
	async unshareReader(_body: API_DocumentShare['unshareReader']['Body']): Promise<void> {
	}

	@ApiCaller(ApiDef_DocumentShare.leave)
	async leaveShare(_body: API_DocumentShare['leave']['Body']): Promise<void> {
	}
}

export const ModuleFE_Circle = new ModuleFE_Circle_Class();
