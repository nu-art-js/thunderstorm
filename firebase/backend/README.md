# @nu-art/firebase-backend

## Purpose
The firebase library wraps the Firebase services Thunderstorm uses and owns the Mongo connection that db-api persists through. This package is the backend: `ModuleBE_Firebase` (admin sessions, Mongo URL resolution, module-state Realtime Database refs), the database, storage, push and Mongo wrappers, and the Cloud Function base classes.

## Install
Add the package as a dependency in your `__package.json`:

```json
{
  "dependencies": {
    "@nu-art/firebase-backend": "?"
  }
}
```

## Knowledge
Read the guide through the Beamz MCP: `knowledge.get 41f50e7d29e9b7472a582df6bb74eb9c`.
