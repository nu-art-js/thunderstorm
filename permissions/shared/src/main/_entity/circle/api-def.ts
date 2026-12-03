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
	ownerCard?: CircleMemberCard;
};

export type Request_AcceptCircleInvite = { token: string; card?: CircleMemberCard };
export type Response_AcceptCircleInvite = { circleId: UniqueId; memberId: UniqueId };

export type Request_TransferCircle = { circleId: UniqueId; accountId: UniqueId };
export type Request_DeleteCircle = { circleId: UniqueId };

export type API_Circles = {
	createCircle: BodyApi<Response_CreateCircle, Request_CreateCircle>;
	createInvite: BodyApi<Response_CreateCircleInvite, Request_CreateCircleInvite>;
	revokeInvite: BodyApi<void, Request_RevokeCircleInvite>;
	invitePreview: BodyApi<Response_CircleInvitePreview, Request_CircleInviteToken>;
	acceptInvite: BodyApi<Response_AcceptCircleInvite, Request_AcceptCircleInvite>;
	transfer: BodyApi<void, Request_TransferCircle>;
	deleteCircle: BodyApi<void, Request_DeleteCircle>;
};

export const ApiDef_Circles: ApiDefResolver<API_Circles> = {
	createCircle: {method: HttpMethod.POST, path: '/v1/permissions/circles/create'},
	createInvite: {method: HttpMethod.POST, path: '/v1/permissions/circles/invite/create'},
	revokeInvite: {method: HttpMethod.POST, path: '/v1/permissions/circles/invite/revoke'},
	invitePreview: {method: HttpMethod.POST, path: '/v1/permissions/circles/invite/preview'},
	acceptInvite: {method: HttpMethod.POST, path: '/v1/permissions/circles/invite/accept'},
	transfer: {method: HttpMethod.POST, path: '/v1/permissions/circles/transfer'},
	deleteCircle: {method: HttpMethod.POST, path: '/v1/permissions/circles/delete'},
};

export type Request_ShareReader = { dbKey: string; id: UniqueId; groupId: UniqueId };
export type Request_LeaveShare = { dbKey: string; id: UniqueId };

export type API_DocumentShare = {
	shareReader: BodyApi<void, Request_ShareReader>;
	unshareReader: BodyApi<void, Request_ShareReader>;
	leave: BodyApi<void, Request_LeaveShare>;
};

export const ApiDef_DocumentShare: ApiDefResolver<API_DocumentShare> = {
	shareReader: {method: HttpMethod.POST, path: '/v1/permissions/share/reader/add'},
	unshareReader: {method: HttpMethod.POST, path: '/v1/permissions/share/reader/remove'},
	leave: {method: HttpMethod.POST, path: '/v1/permissions/share/leave'},
};
