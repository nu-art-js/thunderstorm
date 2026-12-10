# @nu-art/db-api-backend

## Purpose
db-api is Thunderstorm's CRUD stack: one shared entity contract, optional backend persistence over Mongo, and an optional frontend cache and API, all keyed by the same `dbKey`. This package is the backend: `ModuleBE_BaseDB` (persistence, hooks and the interceptor chain) and `createApisForDBModule` (the standard CRUD routes).

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/db-api-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 48f679ae55e7e14d68ae41adac2b9fa0`.
