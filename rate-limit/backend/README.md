# @nu-art/rate-limit-backend

## Purpose
rate-limit provides sliding-window rate limiting per (policy, subject), shared by every backend instance through the Realtime Database. This package is the backend: `ModuleBE_RateLimit` (`consume`, `hit`, `middleware`, `purgeExpired`) and `ModulePackBE_RateLimit`.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/rate-limit-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get cca9af4465495e2645d8e9413f8a15a2`.
