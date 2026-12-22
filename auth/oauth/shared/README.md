# @nu-art/oauth-shared

## Purpose
oauth makes a Thunderstorm app an OAuth 2.1 authorization server for external clients: PKCE authorization-code flow, refresh tokens, dynamic client registration and signed JWT access tokens. This package is the shared contract: the `DB_OAuthClient`, `DB_OAuthGrant` and `DB_OAuthToken` entities, `API_OAuth` / `ApiDef_OAuth`, `OAuthTokenClaims` and `OAuthServerMetadata`.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/oauth-shared": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get c3590bdcb9403dfbcfe56b2eb4ecbe1e`.
