import {getAllRegisteredScopes, getRegisteredGroupDefinitions} from '@nu-art/permissions-shared';
import '../../main/index.js';

const MessagingKeys = ['messaging-read', 'messaging-write', 'messaging-delete', 'messaging-admin'];

describe('messaging access groups', () => {
	it('does not register messaging groups or scopes', () => {
		const groups = getRegisteredGroupDefinitions().map(group => group.key);
		const scopes = getAllRegisteredScopes().map(scope => scope.key);
		for (const key of MessagingKeys) {
			if (groups.includes(key))
				throw new Error(`Group ${key} is registered`);
			if (scopes.includes(key))
				throw new Error(`Scope ${key} is registered`);
		}
	});
});
