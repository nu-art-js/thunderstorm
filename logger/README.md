# @nu-art/logger

## Purpose
logger is the logging core: a `Logger` base class, the `BeLogged` dispatcher, per-tag debug flags and several log clients (terminal, memory, file, browser). This single package holds all of it, with `/node` and `/browser` entry points for the environment-specific clients.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/logger": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 027b448b09bfd61737e0fe28705c3301`.
