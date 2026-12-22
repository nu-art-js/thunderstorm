# @nu-art/e2e-harness

## Purpose
e2e-harness makes a product's E2E stack reachable: it reuses a running stack or calls the product's own start hook, then polls a health URL, and tears down what it started. This single package is the whole library.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/e2e-harness": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get f3b0c569cc60ef5cbc1d25b26ba9c1be`.
