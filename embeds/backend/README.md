# @nu-art/embeds-backend

## Purpose
embeds lets an app place its components on other sites through signed embed tokens, with a `frame-ancestors` policy for framed pages and first-party mounting without an iframe. This package is the backend: `ModuleBE_Embeds` (HS256 tokens, `authorizeFrame`) and `ModuleBE_EmbedsAPI` (the `/embed.js` loader).

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/embeds-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 6fc11c1fdf3675c66102aaf525e27eb1`.
