/*
 * @nu-art/ts-messaging-frontend — Emojis a person has used recently
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

export const RecentEmojiLimit = 5;

const storageKey = (accountId: string) => `ts-messaging.recent-emojis.${accountId}`;

/** One emoji, including a joined sequence. Letters, numbers, and spaces are text, not an emoji. */
export const isEmojiToken = (value: string): boolean => {
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > 16 || /[\s\p{L}\p{N}]/u.test(trimmed))
		return false;

	return /\p{Extended_Pictographic}/u.test(trimmed);
};

/** Newest first, one entry per emoji, capped at the limit. A value that is not an emoji is ignored. */
export const rememberEmoji = (current: readonly string[], emoji: string): string[] => {
	if (!isEmojiToken(emoji))
		return [...current];

	return [emoji.trim(), ...current.filter(item => item !== emoji.trim())].slice(0, RecentEmojiLimit);
};

export const readRecentEmojis = (accountId?: string): string[] => {
	if (!accountId || typeof localStorage === 'undefined')
		return [];

	try {
		const parsed = JSON.parse(localStorage.getItem(storageKey(accountId)) ?? '[]') as unknown;
		if (!Array.isArray(parsed))
			return [];

		return parsed
			.filter((item): item is string => typeof item === 'string' && isEmojiToken(item))
			.slice(0, RecentEmojiLimit);
	} catch {
		return [];
	}
};

export const writeRecentEmojis = (accountId: string | undefined, emojis: readonly string[]) => {
	if (!accountId || typeof localStorage === 'undefined')
		return;

	localStorage.setItem(storageKey(accountId), JSON.stringify(emojis.slice(0, RecentEmojiLimit)));
};
