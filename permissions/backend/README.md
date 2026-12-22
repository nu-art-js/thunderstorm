# @nu-art/permissions-backend

## Purpose
Permissions provides scope-based action permissions and document-level access control. This package is the backend: it enforces scopes (`@RequirePermission`), wires document access interceptors onto DB modules, runs service accounts and bootstraps the system groups.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/permissions-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get a0ba7152e622869cff81f1a8419e89c0`.
