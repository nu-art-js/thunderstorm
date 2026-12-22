# @nu-art/sync-manager-backend

## Purpose
Sync-manager keeps frontend IndexedDB collections in sync with the backend through timestamp-based smart-sync. This package is the backend: it maintains the sync timestamps in RTDB after every DB write, tracks deleted documents and serves the smartSync API.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/sync-manager-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 029733e61528f59c326972f4d67ad1d1`.
