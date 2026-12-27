# @nu-art/document-access-backend

## Purpose
Stamps every new document with the groups that may read, write, delete and own it (`__access`), and checks that stamp on every read, edit and delete. It knows group ids and nothing else. What a group, a member or a scope is belongs to the module that hands it the ids: the permissions module, or a client of an IdP server.

## Always strict
A read, write or delete without group ids is refused with 403. There is no setting for it. Work runs as one of these:

| Who | How |
|---|---|
| A person or a service account | Set `MemKey_UserAccessIds` before the first query. The permissions module does this in its middleware |
| Nobody: start-up, a scheduler, finding a session before sign-in | `asSystem(() => …)` |
| Code that runs both before and after sign-in | `asCallerOrSystem(() => …)`. A caller keeps their own access |

A stored document that names nobody for an operation is refused for every person. That includes a document without any stamp, for example one written before the app stamped its documents. Only the system reaches it, so give such documents a stamp before people use the app.

`asSystem` sees every document. Use it for the few queries that need it, not for a whole request.

## Use without the permissions module
1. Add `ModuleBE_DocumentAccess` to the app's modules. It connects every collection.
2. Give each collection a rule: `ModuleBE_DocumentAccess.setAccessContextResolver(ModuleBE_NotesDB, note => deriveEntityAccessFields(note.workspaceId))`.
3. Set `MemKey_UserAccessIds` for each request.

A person can't create a document in a collection without a rule. The system can, and that document is sealed: only the system reaches it.

## Hooks
`registerDocumentAccessHooks` lets a module add a default stamp for collections without a rule, extend a stamp, or stamp a document again on an edit. The permissions module uses all three, and registers them itself.
