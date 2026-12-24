import {currentTimeMillis, Day, filterDuplicates, filterInstances, generateHex, Module, UniqueId} from '@nu-art/ts-common';
import {HttpCodes} from '@nu-art/api-types';
import {retryOnConflict} from '@nu-art/db-api-backend';
import {stringToUniqueId} from '@nu-art/db-api-shared';
import {asSystem} from '@nu-art/document-access-backend';
import {ApiHandler} from '@nu-art/http-server';
import {AccountType_User, type DatabaseDef_Account} from '@nu-art/user-account-shared';
import {MemKey_AccountId, ModuleBE_AccountDB, ModuleBE_JWT, SessionKey_Account_BE} from '@nu-art/user-account-backend';
import {
	AccessScope_Self,
	API_Circles,
	API_DocumentShare,
	ApiDef_Circles,
	ApiDef_DocumentShare,
	circleGroupId,
	CircleInvite,
	CircleMemberCard,
	circleOwnerGroupId,
	type DatabaseDef_Circle,
	type DatabaseDef_CircleMember,
	DB_AccessGroup,
	DB_Circle,
	DB_CircleMember,
	DocumentAccessFields,
	personalGroupIdOf,
	Response_CircleInvitePreview,
} from '@nu-art/permissions-shared';
import {MemKey_ServiceAccountId, MemKey_UserAccessIds} from '../../consts.js';
import {ModuleBE_Permissions} from '../../modules/ModuleBE_Permissions.js';
import {ModuleBE_AccessGroupDB} from '../access-group/ModuleBE_AccessGroupDB.js';
import {ModuleBE_CircleDB} from './ModuleBE_CircleDB.js';
import {CircleMembershipChange, ModuleBE_CircleMemberDB, OnCircleMembershipChanged} from './ModuleBE_CircleMemberDB.js';
import {withCircleWrite} from './circle-context.js';
import {dispatcher_circleJoining} from './circle-events.js';
import {addCircleOwner, circleOwnerIds, removeCircleOwner} from './circle-owners.js';

type CircleInviteClaims = { circleId: string; inviteId: string };
type InviteJwtHandler = ReturnType<typeof ModuleBE_JWT.jwtHandler<CircleInviteClaims>>;

type Config = {
	/** Secret Manager key (and optional project) of the invite token signer. Not the session signer. */
	inviteSigner: { secretKey: string; projectId?: string };
};

export const Const_Default_CircleInvite_SecretKey = 'jwt-signer--circle-invite';

/** The longest invite. The signer keeps each secret for (CircleInvite_SignerMaxSecrets - 1) rotations, which must exceed it. */
export const CircleInvite_MaxTtlMs = 30 * Day;
const CircleInvite_SignerRotationMs = 7 * Day;
const CircleInvite_SignerMaxSecrets = 6;

type ResolvedInvite = {
	circle: DB_Circle;
	invite: CircleInvite;
	members: DB_CircleMember[];
};

/**
 * Circles: an invite-only group of accounts.
 * A circles row, an access group with the same id (members = the members' personal groups),
 * an owner group whose members own the circle, and one member row per account. Knows nothing about what apps share with a circle.
 */
export class ModuleBE_Circles_Class
	extends Module<Config>
	implements OnCircleMembershipChanged {

	private inviteJwt?: InviteJwtHandler;

	constructor() {
		super();
		this.setDefaultConfig({inviteSigner: {secretKey: Const_Default_CircleInvite_SecretKey}});
	}

	protected init() {
		super.init();
		ModuleBE_Permissions.setAccessContextResolver(ModuleBE_CircleDB, this.circleAccessResolver);
		ModuleBE_Permissions.setAccessContextResolver(ModuleBE_CircleMemberDB, this.circleMemberAccessResolver);
	}

	private readonly circleAccessResolver = (item: DatabaseDef_Circle['uiType']): DocumentAccessFields => {
		const ownerGroupId = circleOwnerGroupId(item._id!);
		return {
			__access: {
				readers: [circleGroupId(item._id!)],
				writers: [ownerGroupId],
				deleters: [ownerGroupId],
				owners: [ownerGroupId],
			}
		};
	};

	private readonly circleMemberAccessResolver = (item: DatabaseDef_CircleMember['uiType']): DocumentAccessFields => {
		const ownerGroupId = circleOwnerGroupId(item.circleId);
		const memberGroupId = personalGroupIdOf(item.accountId);
		return {
			__access: {
				readers: [circleGroupId(item.circleId)],
				writers: [memberGroupId, ownerGroupId],
				deleters: [memberGroupId, ownerGroupId],
				owners: [ownerGroupId],
			}
		};
	};

	/**
	 * The invite signer, created on first use so the Secret Manager key is resolved lazily.
	 * A secret leaves the list after `maxSecrets` rotations. The JWT default (daily, keep 2) would
	 * break a week-long invite on day two, so this signer rotates weekly and keeps 6: a secret
	 * verifies for at least 35 days, longer than the longest invite.
	 */
	getInviteJwtHandler(): InviteJwtHandler {
		return this.inviteJwt ??= ModuleBE_JWT.jwtHandler<CircleInviteClaims>({
			label: 'Circle-Invite-JWT',
			rotationIntervalInMs: CircleInvite_SignerRotationMs,
			maxSecrets: CircleInvite_SignerMaxSecrets,
			...this.config.inviteSigner,
		});
	}

	// --- HTTP ---

	@ApiHandler(ApiDef_Circles.createCircle)
	async handleCreateCircle(body: API_Circles['createCircle']['Body']): Promise<API_Circles['createCircle']['Response']> {
		return {circleId: await this.createCircle(SessionKey_Account_BE.get()._id, body.label, body.card)};
	}

	@ApiHandler(ApiDef_Circles.createInvite)
	async handleCreateInvite(body: API_Circles['createInvite']['Body']): Promise<API_Circles['createInvite']['Response']> {
		return this.createInvite(body.circleId, body.ttlMs, body.maxUses);
	}

	@ApiHandler(ApiDef_Circles.revokeInvite)
	async handleRevokeInvite(body: API_Circles['revokeInvite']['Body']): Promise<void> {
		await this.revokeInvite(body.circleId, body.inviteId);
	}

	@ApiHandler(ApiDef_Circles.invitePreview)
	async handleInvitePreview(body: API_Circles['invitePreview']['Body']): Promise<API_Circles['invitePreview']['Response']> {
		return this.invitePreview(body.token);
	}

	@ApiHandler(ApiDef_Circles.acceptInvite)
	async handleAcceptInvite(body: API_Circles['acceptInvite']['Body']): Promise<API_Circles['acceptInvite']['Response']> {
		return this.acceptInvite(SessionKey_Account_BE.get()._id, body.token, body.card);
	}

	@ApiHandler(ApiDef_Circles.listOwners)
	async handleListOwners(body: API_Circles['listOwners']['Body']): Promise<API_Circles['listOwners']['Response']> {
		return {accountIds: await this.listOwners(body.circleId)};
	}

	@ApiHandler(ApiDef_Circles.addOwner)
	async handleAddOwner(body: API_Circles['addOwner']['Body']): Promise<void> {
		await this.addOwner(body.circleId, body.accountId);
	}

	@ApiHandler(ApiDef_Circles.removeOwner)
	async handleRemoveOwner(body: API_Circles['removeOwner']['Body']): Promise<void> {
		await this.removeOwner(body.circleId, body.accountId);
	}

	@ApiHandler(ApiDef_Circles.deleteCircle)
	async handleDeleteCircle(body: API_Circles['deleteCircle']['Body']): Promise<void> {
		await this.deleteCircle(body.circleId);
	}

	@ApiHandler(ApiDef_DocumentShare.shareReader)
	async handleShareReader(body: API_DocumentShare['shareReader']['Body']): Promise<void> {
		await ModuleBE_Permissions.shareReader(body.dbKey, body.id, body.groupId);
	}

	@ApiHandler(ApiDef_DocumentShare.unshareReader)
	async handleUnshareReader(body: API_DocumentShare['unshareReader']['Body']): Promise<void> {
		await ModuleBE_Permissions.unshareReader(body.dbKey, body.id, body.groupId);
	}

	// --- Circle operations ---

	/**
	 * Any signed-in human, and as that person. One transaction creates the circle group, the owner group, the circles row and the creator's member row.
	 * The creator is a member of both groups.
	 */
	async createCircle(accountId: UniqueId, label: string, card?: CircleMemberCard): Promise<UniqueId> {
		await this.assertHumanCaller(accountId);
		const circleId = generateHex(32) as UniqueId;
		const ownerPersonalGroupId = personalGroupIdOf(accountId);

		await withCircleWrite('create', () => ModuleBE_CircleDB.runTransaction(async () => {
			await ModuleBE_AccessGroupDB.create.all([
				{_id: circleGroupId(circleId), type: 'circle', key: 'circle', label: `Circle: ${label}`, members: [ownerPersonalGroupId]},
				{_id: circleOwnerGroupId(circleId), type: 'circle', key: 'circle-owner', label: `Circle owner: ${label}`, members: [ownerPersonalGroupId]},
			]);
			await ModuleBE_CircleDB.create.item({
				_id: stringToUniqueId<DatabaseDef_Circle['dbKey']>(circleId),
				label,
				invites: [],
			});
			await ModuleBE_CircleMemberDB.create.item({
				circleId,
				accountId,
				joinedAt: currentTimeMillis(),
				...(card ? {card} : {}),
			});
		}, 'create-circle'));

		return circleId;
	}

	/** Owner only. Stores the invite on the circles row and returns a signed token `{circleId, inviteId, exp}`. */
	async createInvite(circleId: UniqueId, ttlMs: number, maxUses = 1): Promise<API_Circles['createInvite']['Response']> {
		await this.assertCircleOwner(circleId);
		if (!(ttlMs > 0) || ttlMs > CircleInvite_MaxTtlMs)
			throw HttpCodes._4XX.BAD_REQUEST(`ttlMs must be positive and at most ${CircleInvite_MaxTtlMs / Day} days`);

		if (!Number.isInteger(maxUses) || maxUses < 1)
			throw HttpCodes._4XX.BAD_REQUEST('maxUses must be a positive integer');

		const circle = await this.loadCircle(circleId);
		const now = currentTimeMillis();
		const invite: CircleInvite = {id: generateHex(32) as UniqueId, createdAt: now, expiresAt: now + ttlMs, maxUses};
		await ModuleBE_CircleDB.set.item({...circle, invites: [...circle.invites, invite]});

		const token = await this.getInviteJwtHandler().create({circleId, inviteId: invite.id}, ttlMs);
		return {inviteId: invite.id, token, expiresAt: invite.expiresAt};
	}

	/** Owner only. */
	async revokeInvite(circleId: UniqueId, inviteId: UniqueId): Promise<void> {
		await this.assertCircleOwner(circleId);
		const circle = await this.loadCircle(circleId);
		if (!circle.invites.some(invite => invite.id === inviteId))
			throw HttpCodes._4XX.NOT_FOUND(`Invite not found: ${inviteId}`);

		const now = currentTimeMillis();
		const invites = circle.invites.map(invite => invite.id === inviteId && !invite.revokedAt ? {...invite, revokedAt: now} : invite);
		await ModuleBE_CircleDB.set.item({...circle, invites});
	}

	/** The only read a non-member gets: after the token and the stored invite check out. */
	async invitePreview(token: string): Promise<Response_CircleInvitePreview> {
		const {circle, members} = await this.resolveInvite(token);
		const owners = new Set(await circleOwnerIds(circle._id));
		return {
			circleId: circle._id,
			label: circle.label,
			memberCount: members.length,
			ownerCards: filterInstances(members.filter(member => owners.has(member.accountId)).map(member => member.card)),
		};
	}

	/**
	 * Join by invite. Every check runs first; then `__onCircleJoining` (a failing listener aborts);
	 * then the member row is the only write made as the system.
	 */
	async acceptInvite(accountId: UniqueId, token: string, card?: CircleMemberCard): Promise<API_Circles['acceptInvite']['Response']> {
		await this.assertHumanCaller(accountId);
		const {circle, invite, members} = await this.resolveInvite(token);
		if (members.some(member => member.accountId === accountId))
			throw HttpCodes._4XX.CONFLICT('Already a member of this circle');

		await dispatcher_circleJoining.dispatchModuleAsync({circleId: circle._id, accountId});

		const member = await this.runAsBookkeeping(() => withCircleWrite('create', () => ModuleBE_CircleMemberDB.create.item({
			circleId: circle._id,
			accountId,
			inviteId: invite.id,
			joinedAt: currentTimeMillis(),
			...(card ? {card} : {}),
		})));

		return {circleId: circle._id, memberId: member._id};
	}

	/** The accounts that own the circle. Any member may ask. */
	async listOwners(circleId: UniqueId): Promise<UniqueId[]> {
		await this.loadCircle(circleId);
		return circleOwnerIds(circleId);
	}

	/** Owner only. The target must be a member, and keeps being an owner until removed or leaving. */
	async addOwner(circleId: UniqueId, accountId: UniqueId): Promise<void> {
		await this.assertCircleOwner(circleId);
		await this.changeOwners(async () => {
			const target = await this.loadMember(circleId, accountId);
			// Saving the row locks it, so the member cannot leave while becoming an owner.
			await ModuleBE_CircleMemberDB.set.item(target);
			await addCircleOwner(circleId, accountId);
		});
	}

	/** Owner only. The target stays a member. Refused for the last owner. */
	async removeOwner(circleId: UniqueId, accountId: UniqueId): Promise<void> {
		await this.assertCircleOwner(circleId);
		await this.changeOwners(async () => {
			await this.loadMember(circleId, accountId);
			await removeCircleOwner(circleId, accountId);
		});
	}

	/**
	 * Owner only. Each member row is deleted through the normal delete (so `__onCircleLeaving` fires),
	 * the caller's own last, so the caller can still read the circle and try again when a listener fails; then the circles row; then both groups leave every group they are a member of; then both groups.
	 * Example: Family was shared into a scope's reader group. The delete takes Family out of that group first.
	 */
	async deleteCircle(circleId: UniqueId): Promise<void> {
		await this.assertCircleOwner(circleId);
		const circle = await this.loadCircle(circleId);
		const members = await ModuleBE_CircleMemberDB.query.where({circleId});
		const callerId = MemKey_AccountId.get();
		const ordered = [...members.filter(member => member.accountId !== callerId), ...members.filter(member => member.accountId === callerId)];
		await withCircleWrite('delete', async () => {
			for (const member of ordered)
				await ModuleBE_CircleMemberDB.delete.unique(member._id);

			await ModuleBE_CircleDB.delete.unique(circle._id);
		});

		await this.runAsBookkeeping(async () => {
			const groupIds = [circleGroupId(circleId), circleOwnerGroupId(circleId)];
			const groups = (await ModuleBE_AccessGroupDB.query.all(groupIds)).filter((group): group is DB_AccessGroup => !!group);
			// Leave every parent first, so no group keeps a member id that no longer exists.
			const leaving = new Set<string>(groupIds);
			const parents = await ModuleBE_AccessGroupDB.query.where({members: {$in: groupIds}} as never);
			if (parents.length)
				await ModuleBE_AccessGroupDB.set.all(parents.map(parent => ({...parent, members: parent.members.filter(id => !leaving.has(id))})));

			// Empty first: a member removal recomputes the accounts that held the group; a group delete cannot find them.
			const withMembers = groups.filter(group => group.members.length > 0);
			if (withMembers.length)
				await ModuleBE_AccessGroupDB.set.all(withMembers.map(group => ({...group, members: []})));

			// These groups name nobody who may delete them, so nobody can take a circle's groups away on their own.
			await asSystem(async () => {
				for (const group of groups)
					await ModuleBE_AccessGroupDB.delete.unique(group._id);
			});
		});
	}

	// --- Circle group bookkeeping ---

	/** The circle group's members follow the member rows. Only the changed members are recomputed. */
	async __onCircleMembershipChanged(change: CircleMembershipChange): Promise<void> {
		const circleIds = filterDuplicates([...change.added, ...change.removed].map(row => row.circleId));
		await this.runAsBookkeeping(async () => {
			for (const circleId of circleIds) {
				const group = await ModuleBE_AccessGroupDB.query.unique(circleGroupId(circleId));
				if (!group)
					continue;

				const added = change.added.filter(row => row.circleId === circleId).map(row => personalGroupIdOf(row.accountId));
				const removed = new Set<UniqueId>(change.removed.filter(row => row.circleId === circleId).map(row => personalGroupIdOf(row.accountId)));
				const members: UniqueId[] = filterDuplicates<UniqueId>([...group.members, ...added]).filter(id => !removed.has(id));
				if (members.length === group.members.length && members.every(id => group.members.includes(id)))
					continue;

				await ModuleBE_AccessGroupDB.set.item({...group, members});
			}
		});
	}

	// --- Helpers ---

	/** Token signature and expiry, then the stored invite: present, not revoked, not expired, uses left. */
	private async resolveInvite(token: string): Promise<ResolvedInvite> {
		const verified = await this.getInviteJwtHandler().verifySignature(token);
		if (!verified.validated)
			throw HttpCodes._4XX.FORBIDDEN('Invalid or expired invite');

		const {circleId, inviteId} = verified.claims;
		// A non-member cannot read the circle; these reads only check the invite that was just verified.
		return this.runAsBookkeeping(async () => {
			const circle = await ModuleBE_CircleDB.query.unique(stringToUniqueId<DatabaseDef_Circle['dbKey']>(circleId));
			const invite = circle?.invites.find(candidate => candidate.id === inviteId);
			if (!circle || !invite)
				throw HttpCodes._4XX.FORBIDDEN('Invite not found');

			if (invite.revokedAt)
				throw HttpCodes._4XX.FORBIDDEN('Invite revoked');

			if (currentTimeMillis() > invite.expiresAt)
				throw HttpCodes._4XX.FORBIDDEN('Invite expired');

			const members = await ModuleBE_CircleMemberDB.query.where({circleId: circle._id});
			const uses = members.filter(member => member.inviteId === invite.id).length;
			if (uses >= invite.maxUses)
				throw HttpCodes._4XX.FORBIDDEN('Invite has no uses left');

			return {circle, invite, members};
		});
	}

	private async loadCircle(circleId: UniqueId): Promise<DB_Circle> {
		const circle = await ModuleBE_CircleDB.query.unique(stringToUniqueId<DatabaseDef_Circle['dbKey']>(circleId));
		if (!circle)
			throw HttpCodes._4XX.NOT_FOUND(`Circle not found: ${circleId}`);

		return circle;
	}

	private async loadMember(circleId: UniqueId, accountId: UniqueId): Promise<DB_CircleMember> {
		const [member] = await ModuleBE_CircleMemberDB.query.where({circleId, accountId});
		if (!member)
			throw HttpCodes._4XX.BAD_REQUEST('An owner must be a member of the circle');

		return member;
	}

	/** Two changes of the same owners meet as a write conflict. The later one runs again and sees the first. */
	private changeOwners(action: () => Promise<void>): Promise<void> {
		return retryOnConflict(() => ModuleBE_CircleMemberDB.runTransaction(action, 'circle-owners'));
	}

	private callerAccessIds(): UniqueId[] {
		return filterDuplicates(Object.values(MemKey_UserAccessIds.get({})).flat());
	}

	/**
	 * The caller holds the owner group and is a signed-in human. A service account never manages a circle, even one holding the owner group.
	 * Example: an MCP connection's account calling createInvite is refused before any invite is stored.
	 */
	private async assertCircleOwner(circleId: UniqueId): Promise<void> {
		if (!this.callerAccessIds().includes(circleOwnerGroupId(circleId)))
			throw HttpCodes._4XX.FORBIDDEN('Only a circle owner can do this');

		await this.assertHumanCaller(MemKey_AccountId.get());
	}

	/** A signed-in human: not running as any service account, the context is this account's, and the account is a user. */
	private async assertHumanCaller(accountId: UniqueId): Promise<void> {
		if (MemKey_ServiceAccountId.get(''))
			throw HttpCodes._4XX.FORBIDDEN('A service account cannot do this');

		const selfIds = MemKey_UserAccessIds.get({})[AccessScope_Self] ?? [];
		if (!selfIds.includes(personalGroupIdOf(accountId)))
			throw HttpCodes._4XX.FORBIDDEN('The caller is not signed in as this account');

		const account = await this.runAsBookkeeping(() => ModuleBE_AccountDB.query.unique(stringToUniqueId<DatabaseDef_Account['dbKey']>(accountId)));
		if (account?.type !== AccountType_User)
			throw HttpCodes._4XX.FORBIDDEN('Only a human account can do this');
	}

	/** Permissions' own bookkeeping (group members, invite checks) runs as the bootstrap system account. */
	private runAsBookkeeping<R>(action: () => Promise<R>): Promise<R> {
		return ModuleBE_Permissions.runAsSystemContext([], action);
	}
}

export const ModuleBE_Circles = new ModuleBE_Circles_Class();
