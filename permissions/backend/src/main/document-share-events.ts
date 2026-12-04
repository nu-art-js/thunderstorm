import {Dispatcher, UniqueId} from '@nu-art/ts-common';

export type ReaderRemovingEvent = {
	dbKey: string;
	id: UniqueId;
	groupIds: UniqueId[];
};

/** Before reader ids are pulled from a row (unshare, leave). A throwing listener stops the removal. */
export interface OnReaderRemoving {
	__onReaderRemoving(event: ReaderRemovingEvent): Promise<void>;
}

export const dispatcher_readerRemoving = new Dispatcher<OnReaderRemoving, '__onReaderRemoving'>('__onReaderRemoving');

export type ShareTargetRequest = {
	action: 'share' | 'unshare';
	dbKey: string;
	id: UniqueId;
	groupId: UniqueId;
};

/** App hook deciding whether a group may be added to or removed from a row's readers. Return false to refuse. */
export type ShareTargetApprover = (request: ShareTargetRequest) => Promise<boolean> | boolean;
