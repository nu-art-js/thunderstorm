# @nu-art/build-and-install

## Purpose
build-and-install (BAI) is the graph-driven build, test and deploy engine of the monorepo: it discovers units, builds their dependency graph and runs lifecycle phases in dependency order. This package is the engine and CLI; `@nu-art/bai-mcp` wraps it as an MCP server.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/build-and-install": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 95a974dbec41bdf67d06f56112d27d4c`.
