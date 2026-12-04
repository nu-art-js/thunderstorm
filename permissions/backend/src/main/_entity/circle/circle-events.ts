import {Dispatcher, UniqueId} from '@nu-art/ts-common';

export type CircleMembershipEvent = {
	circleId: UniqueId;
	accountId: UniqueId;
};

/** Before a member row is created by an accepted invite. A throwing listener aborts the join. */
export interface OnCircleJoining {
	__onCircleJoining(event: CircleMembershipEvent): Promise<void>;
}

/** Before a member row is deleted (leave, removal, circle delete). A throwing listener stops the delete. */
export interface OnCircleLeaving {
	__onCircleLeaving(event: CircleMembershipEvent): Promise<void>;
}

export const dispatcher_circleJoining = new Dispatcher<OnCircleJoining, '__onCircleJoining'>('__onCircleJoining');
export const dispatcher_circleLeaving = new Dispatcher<OnCircleLeaving, '__onCircleLeaving'>('__onCircleLeaving');
