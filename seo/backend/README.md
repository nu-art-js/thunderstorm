# @nu-art/seo-backend

## Purpose
seo serves per-site share-meta HTML shells and the crawler files (robots.txt, sitemap.xml, site.webmanifest, llms.txt), with all text coming from i18n keys. This package is the backend: `ModuleBE_SEO` registers sites and serves the routes, `ModulePackBE_SEO` wires the i18n translator.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/seo-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 0144eda6baf93867ae2910c8c0b00979`.
