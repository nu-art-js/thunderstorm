# @nu-art/i18n-backend

## Purpose
i18n keeps text keys in code, default texts in the Realtime Database config, per-locale overrides, one resolution path and a CI completeness check. This package is the backend: `ModuleBE_I18n` (resolve, translators), `ModuleBE_I18nDefaults`, and the locale and overlay DB modules with their access wiring.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/i18n-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 4a4303ada3fc2a4440544ca1b92334b4`.
