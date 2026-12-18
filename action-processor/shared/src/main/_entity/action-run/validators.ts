/*
 * @nu-art/action-processor-shared — ActionRun validators
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {tsValidateArray, tsValidateNumber, tsValidateOptionalAnyString, tsValidateOptionalBoolean, tsValidateString, tsValidateValue} from '@nu-art/ts-common';
import {ActionRunStatuses, ActionRunStepStatuses, type DatabaseDef_ActionRun} from './types.js';

export const ActionRun_modifiablePropsValidator: DatabaseDef_ActionRun['modifiablePropsValidator'] = {
	actionKey: tsValidateString(),
	status: tsValidateValue([...ActionRunStatuses]),
	startedAt: tsValidateNumber(),
	finishedAt: tsValidateNumber(false),
	stopAfterStep: tsValidateOptionalBoolean,
	error: tsValidateOptionalAnyString,
	steps: tsValidateArray({
		actionKey: tsValidateString(),
		status: tsValidateValue([...ActionRunStepStatuses]),
		startedAt: tsValidateNumber(false),
		finishedAt: tsValidateNumber(false),
		error: tsValidateOptionalAnyString,
	}, false),
};

export const ActionRun_generatedPropsValidator: DatabaseDef_ActionRun['generatedPropsValidator'] = {};
