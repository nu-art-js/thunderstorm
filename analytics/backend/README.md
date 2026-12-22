# @nu-art/analytics-backend

## Purpose
analytics is a small event pipeline: clients post events, user updates and lexicon updates to a backend module that fans them out to provider plugins. This package is the backend: `ModuleBE_Analytics` and the plugin base with the logger and Mixpanel plugins.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/analytics-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get b4fc0f5be9715c3dafcc13c7d3313e84`.
