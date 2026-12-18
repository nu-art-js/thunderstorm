/*
 * @nu-art/action-processor-backend — ActionRun writes
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 *
 * The screen reads runs. Only the processor writes them.
 */

import {HttpCodes} from '@nu-art/api-types';
import {MemKey} from '@nu-art/ts-common/mem-storage/MemStorage';

export const ActionRunClientWriteMessage = 'Action runs are written by the server';

const serverWrite = new MemKey<boolean>('action-run--server-write');

export function assertActionRunServerWrite() {
	if (!serverWrite.get(false))
		throw HttpCodes._4XX.FORBIDDEN(ActionRunClientWriteMessage);
}

export async function withActionRunServerWrite<T>(work: () => Promise<T>): Promise<T> {
	const previous = serverWrite.get(false);
	serverWrite.set(true);
	try {
		return await work();
	} finally {
		serverWrite.set(previous);
	}
}
