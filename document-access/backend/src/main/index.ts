/*
 * @nu-art/document-access-backend - Document access module
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

export * from './access-context.js';
export * from './access-fields.js';
export {extendStamp, registerDocumentAccessHooks, unregisterDocumentAccessHooks, type DocumentAccessHooks, type StampedItem} from './hooks.js';
export * from './enforcement.js';
export * from './ModuleBE_DocumentAccess.js';
