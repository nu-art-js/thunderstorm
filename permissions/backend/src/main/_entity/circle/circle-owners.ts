/*
 * @nu-art/permissions-backend - Who owns a circle: the members of its owner group
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import type {UniqueId} from '@nu-art/ts-common';
import {HttpCodes} from '@nu-art/api-types';
import {circleOwnerGroupId, personalGroupIdOf} from '@nu-art/permissions-shared';
import {ModuleBE_Permissions} from '../../modules/ModuleBE_Permissions.js';
import {ModuleBE_AccessGroupDB} from '../access-group/ModuleBE_AccessGroupDB.js';

/** The accounts that own the circle. A personal access group id is the account id. */
export async function circleOwnerIds(circleId: UniqueId): Promise<UniqueId[]> {
	const group = await ModuleBE_Permissions.runAsSystemContext([], () => ModuleBE_AccessGroupDB.query.unique(circleOwnerGroupId(circleId)));
	return group?.members ?? [];
}

/** The caller of this function has already checked that `accountId` is a member and that an owner asks. */
export async function addCircleOwner(circleId: UniqueId, accountId: UniqueId): Promise<void> {
	await ModuleBE_Permissions.runAsSystemContext([], () => ModuleBE_AccessGroupDB.asMongoCollection().update.item(circleOwnerGroupId(circleId), {$addToSet: {members: personalGroupIdOf(accountId)}}));
}

/**
 * Takes the account out of the owner group and refuses when nobody is left. For an account that does not own the circle nothing changes.
 * Must run in a transaction: the change locks the group before the members are counted, and a refusal undoes it.
 * Example: Ada and Bob own Family and both leave at once. One change commits. The other meets a write conflict or counts zero owners.
 */
export async function removeCircleOwner(circleId: UniqueId, accountId: UniqueId): Promise<void> {
	const owners = await circleOwnerIds(circleId);
	if (!owners.length)
		return;

	const personalGroupId = personalGroupIdOf(accountId);
	const group = await ModuleBE_Permissions.runAsSystemContext([], () => ModuleBE_AccessGroupDB.asMongoCollection().update.item(circleOwnerGroupId(circleId), {$pull: {members: personalGroupId}}));
	if (!group.members.length)
		throw HttpCodes._4XX.FORBIDDEN('A circle needs an owner. Make another member an owner first, or delete the circle');
}
