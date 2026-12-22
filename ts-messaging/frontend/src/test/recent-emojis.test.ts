/*
 * @nu-art/ts-messaging-frontend — Recent emoji list
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {isEmojiToken, rememberEmoji} from '../main/recent-emojis.js';

describe('recent emojis', () => {
	it('keeps the newest emoji first and drops a repeat', () => {
		const remembered = rememberEmoji(['✨', '🔥'], '👍');
		if (remembered.join() !== ['👍', '✨', '🔥'].join())
			throw new Error(`Expected the newest emoji first, got ${remembered.join()}`);

		const again = rememberEmoji(remembered, '✨');
		if (again.join() !== ['✨', '👍', '🔥'].join())
			throw new Error(`Expected the repeat to move first, got ${again.join()}`);
	});

	it('remembers only the last five', () => {
		const remembered = ['🎉', '👀', '✅', '🔥', '✨'].reduce(rememberEmoji, [] as string[]);
		if (remembered.length !== 5)
			throw new Error(`Expected five emojis, got ${remembered.length}`);
		if (remembered[0] !== '✨')
			throw new Error(`Expected the newest emoji first, got ${remembered[0]}`);
	});

	it('ignores text that is not an emoji', () => {
		if (isEmojiToken('hi') || isEmojiToken(''))
			throw new Error('Text should not count as an emoji');
		if (!isEmojiToken('👍'))
			throw new Error('A thumbs-up should count as an emoji');

		const remembered = rememberEmoji(['✨'], 'hello');
		if (remembered.join() !== '✨')
			throw new Error(`Expected the list to stay unchanged, got ${remembered.join()}`);
	});
});
