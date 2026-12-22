# @nu-art/git-like-shared

## Purpose
git-like lets callers write to a branch instead of a live collection: writes become deltas, a branch view overlays them on live rows, and a reviewed merge writes them live. This package holds the branch, review and delta entity definitions and the shared helpers (view composition, ids, merge check, consent data).

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/git-like-shared": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 4d8a077b0062d4d6846a41d1da1cfa0f`.
