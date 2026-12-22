/*
 * @nu-art/action-processor-backend - Action processor backend types
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {Logger, ResolvableContent} from '@nu-art/ts-common';

export type ActionProcessor = (logger: Logger, data?: any) => Promise<void>;

export type ActionDeclaration = {
	label?: string;
	visible?: ResolvableContent<boolean>;
	key: string;
	/** A leaf runs this. A flow lists `steps` instead. An action has one of the two. */
	processor?: ActionProcessor;
	/** Registered leaf keys, in run order. Register those leaves before this flow, or registration throws. The server walks them. The same key may appear in more than one flow. */
	steps?: string[];
	description: string;
	group: string;
	destructive?: boolean;
	/** A successful run is recorded on this environment and the action stays visible but not runnable until a later run passes again. */
	once?: boolean;
};
