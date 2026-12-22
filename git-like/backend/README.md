# @nu-art/git-like-backend

## Purpose
git-like lets callers write to a branch instead of a live collection: writes become deltas, a branch view overlays them on live rows, and a reviewed merge writes them live. This package holds the branch, review and delta modules, the router that intercepts collection writes, and the consent-screen guards.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/git-like-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 4d8a077b0062d4d6846a41d1da1cfa0f`.
