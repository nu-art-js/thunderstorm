# @nu-art/app-config-shared

## Purpose
app-config stores app settings as key/value documents, with a backend key that can compute a default and clean data on write, and a typed frontend cache. This package is the shared contract: the entity types, `DBDef_AppConfig` and the CRUD and `getConfigByKey` API definitions.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/app-config-shared": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get eca7ec1e391edda016dd667409fe46eb`.
