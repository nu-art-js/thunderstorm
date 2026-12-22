import {MemKey, MemStorage} from '@nu-art/ts-common/mem-storage/MemStorage';

/**
 * Which circle code path is writing. The generic CRUD API never sets it.
 * `create`: create-circle and accept may create circles and member rows.
 * `transfer`: only transfer may change a member's role or the circle's owner.
 * `delete`: only delete-circle may delete a circles row.
 */
export type CircleWriteMode = 'create' | 'transfer' | 'delete';

const MemKey_CircleWriteModes = new MemKey<CircleWriteMode[]>('permissions--circle-write-modes');

/** Runs `action` in a nested store that allows `mode`. The flag ends with the action. */
export function withCircleWrite<T>(mode: CircleWriteMode, action: () => Promise<T>): Promise<T> {
	const modes = circleWriteModes();
	return new MemStorage().init(async () => {
		MemKey_CircleWriteModes.set([...modes, mode]);
		return action();
	});
}

function circleWriteModes(): CircleWriteMode[] {
	if (!MemStorage.getStore())
		return [];

	return MemKey_CircleWriteModes.get([]);
}

export function circleWriteAllowed(mode: CircleWriteMode): boolean {
	return circleWriteModes().includes(mode);
}
