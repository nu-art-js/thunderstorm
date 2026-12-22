import type {DB_Account} from '@nu-art/user-account-shared';

export const MessagingDBGroup = 'messaging';

/** Default max characters for Message.text — above every message in repo fixtures. */
export const DefaultMaxMessageTextLength = 10_000;

export const MessageMention_Default: DB_Account['_id'][] = [];
