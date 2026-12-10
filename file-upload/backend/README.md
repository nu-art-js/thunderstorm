# @nu-art/file-upload-backend

## Purpose
file-upload is a file transfer pipeline: signed-URL upload to pluggable storage, server-side validation, asset tracking, parallel downloads and a default transfer UI. This package is the backend: `ModuleBE_FileUpload` (API handlers, validation pipeline, storage adapter) and the default `StorageAdapter_GCS`.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/file-upload-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get a39c7af5c59a6b29f636c741bb0735dc`.
