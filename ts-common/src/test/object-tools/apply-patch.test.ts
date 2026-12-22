import {applyPatch, NullDeletePatch} from '../_main.js';
import {runSingleTestCase, TestModel} from '@nu-art/testalot';

type Item = { a?: string, b?: number, c?: boolean };

export type Input = {
	item: Item;
	patch: NullDeletePatch<Item>;
};

export type Result = Item;
export type TestCase_ApplyPatch = TestModel<Input, Result>;

const test = async (input: Input): Promise<Result> => {
	const before = JSON.stringify(input.item);
	const patched = applyPatch(input.item, input.patch);
	if (JSON.stringify(input.item) !== before)
		throw new Error('applyPatch modified the stored item');

	return patched;
};

const runTestCase = (testCase: TestCase_ApplyPatch) => {
	return () => runSingleTestCase(test, testCase);
};

describe('applyPatch', () => {
	it('sets a value', runTestCase({
		input: {item: {a: 'x', b: 1}, patch: {b: 2}},
		result: {a: 'x', b: 2},
	}));

	it('adds a missing property', runTestCase({
		input: {item: {a: 'x'}, patch: {c: true}},
		result: {a: 'x', c: true},
	}));

	it('null deletes the property', runTestCase({
		input: {item: {a: 'x', b: 1}, patch: {a: null}},
		result: {b: 1},
	}));

	it('null on a missing property leaves no key', runTestCase({
		input: {item: {b: 1}, patch: {a: null}},
		result: {b: 1},
	}));

	it('undefined keeps the stored value', runTestCase({
		input: {item: {a: 'x', b: 1}, patch: {a: undefined, b: 3}},
		result: {a: 'x', b: 3},
	}));

	it('false and 0 are values, not deletes', runTestCase({
		input: {item: {b: 1, c: true}, patch: {b: 0, c: false}},
		result: {b: 0, c: false},
	}));
});
