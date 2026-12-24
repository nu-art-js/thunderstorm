import type {UniqueId} from '@nu-art/ts-common';
import {ApiDefResolver, BodyApi, HttpMethod} from '@nu-art/api-types';
import type {CircleMemberCard} from '../circle-member/types.js';

export type Request_CreateCircle = { label: string; card?: CircleMemberCard };
export type Response_CreateCircle = { circleId: UniqueId };

export type Request_CreateCircleInvite = { circleId: UniqueId; ttlMs: number; maxUses?: number };
export type Response_CreateCircleInvite = { inviteId: UniqueId; token: string; expiresAt: number };

export type Request_RevokeCircleInvite = { circleId: UniqueId; inviteId: UniqueId };

export type Request_CircleInviteToken = { token: string };
export type Response_CircleInvitePreview = {
	circleId: UniqueId;
	label: string;
	memberCount: number;
	/** The cards of the owners who have one. */
	ownerCards: CircleMemberCard[];
};

export type Request_AcceptCircleInvite = { token: string; card?: CircleMemberCard };
export type Response_AcceptCircleInvite = { circleId: UniqueId; memberId: UniqueId };

export type Request_CircleOwners = { circleId: UniqueId };
export type Response_CircleOwners = { accountIds: UniqueId[] };
export type Request_ChangeCircleOwner = { circleId: UniqueId; accountId: UniqueId };
export type Request_DeleteCircle = { circleId: UniqueId };

export type API_Circles = {
	createCircle: BodyApi<Response_CreateCircle, Request_CreateCircle>;
	createInvite: BodyApi<Response_CreateCircleInvite, Request_CreateCircleInvite>;
	revokeInvite: BodyApi<void, Request_RevokeCircleInvite>;
	invitePreview: BodyApi<Response_CircleInvitePreview, Request_CircleInviteToken>;
	acceptInvite: BodyApi<Response_AcceptCircleInvite, Request_AcceptCircleInvite>;
	listOwners: BodyApi<Response_CircleOwners, Request_CircleOwners>;
	addOwner: BodyApi<void, Request_ChangeCircleOwner>;
	removeOwner: BodyApi<void, Request_ChangeCircleOwner>;
	deleteCircle: BodyApi<void, Request_DeleteCircle>;
};

export const ApiDef_Circles: ApiDefResolver<API_Circles> = {
	createCircle: {method: HttpMethod.POST, path: '/v1/permissions/circles/create'},
	createInvite: {method: HttpMethod.POST, path: '/v1/permissions/circles/invite/create'},
	revokeInvite: {method: HttpMethod.POST, path: '/v1/permissions/circles/invite/revoke'},
	invitePreview: {method: HttpMethod.POST, path: '/v1/permissions/circles/invite/preview'},
	acceptInvite: {method: HttpMethod.POST, path: '/v1/permissions/circles/invite/accept'},
	listOwners: {method: HttpMethod.POST, path: '/v1/permissions/circles/owner/list'},
	addOwner: {method: HttpMethod.POST, path: '/v1/permissions/circles/owner/add'},
	removeOwner: {method: HttpMethod.POST, path: '/v1/permissions/circles/owner/remove'},
	deleteCircle: {method: HttpMethod.POST, path: '/v1/permissions/circles/delete'},
};

export type Request_ShareReader = { dbKey: string; id: UniqueId; groupId: UniqueId };

/** A row is shared with a circle only. A member drops a shared row by leaving the circle, never the row. */
export type API_DocumentShare = {
	shareReader: BodyApi<void, Request_ShareReader>;
	unshareReader: BodyApi<void, Request_ShareReader>;
};

export const ApiDef_DocumentShare: ApiDefResolver<API_DocumentShare> = {
	shareReader: {method: HttpMethod.POST, path: '/v1/permissions/share/reader/add'},
	unshareReader: {method: HttpMethod.POST, path: '/v1/permissions/share/reader/remove'},
};
