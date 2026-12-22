# @nu-art/ui-test-harness

## Purpose
ui-test-harness is a React render-audit engine: it hooks the React DevTools global hook, walks each committed fiber tree and runs per-component assertions, halting on the first failure or unexpected render exception. This single package is the whole library.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/ui-test-harness": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 7934be49fc2ed349ba40eadd4e5e210d`.
