# @nu-art/backup-backend

## Purpose
backup dumps the documents of chosen DB modules to a CSV in the main storage bucket, with a metadata file and a copy of the Realtime Database root, and records each run in a status collection. This package is the backend: `ModuleBE_BackupDocDB`, its routes and the 24-hour `ModuleBE_BackupScheduler`.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/backup-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 0a6d267274eed16e3647bf641ab6433a`.
