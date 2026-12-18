# Oops!

Oops! is a personal notes app with individual accounts, soft-deleted notes, an activity timeline,
note-version comparisons, and per-user undo/redo. It is an npm workspace containing a React/Vite
client and an Express/Mongoose API.

## Requirements

- Node.js 20.19 or newer and npm
- MongoDB configured as a replica set (MongoDB transactions are required)

## Configure MongoDB

For a local MongoDB installation, start the database as a single-node replica set:

```powershell
mongod --replSet rs0 --dbpath C:\data\oops-mongodb
```

Create the data directory first if it does not exist. In another terminal, initialize the replica set
once:

```powershell
mongosh --eval "rs.initiate()"
```

Wait until `rs.status()` reports a primary. Keep the `mongod` process running while developing and
testing the app.

## Local development

From the repository root, copy `.env.example` to `.env`. Replace `JWT_SECRET` with a random value of
at least 32 characters. To generate one with Node.js:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Then install packages and start the client and API:

```powershell
npm install
npm run dev
```

The client is available at `http://localhost:5173`; the API listens on `http://localhost:4000`.
Vite proxies `/api` requests to the API. The server validates configuration before connecting to
MongoDB. In production, set `NODE_ENV=production`, use a strong private `JWT_SECRET`, set `CLIENT_ORIGIN`
to the exact deployed client origin, and use an HTTPS MongoDB URI reachable from the server.

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production`; production cookies use `Secure`. |
| `PORT` | No | `4000` | Express API port. |
| `MONGODB_URI` | Yes | — | MongoDB replica-set connection string. The example uses `replicaSet=rs0`. |
| `JWT_SECRET` | Yes | — | Signing secret of at least 32 characters; keep it private and out of source control. |
| `CLIENT_ORIGIN` | Yes | — | Exact client origin allowed by CORS and mutation origin checks. |

Authentication uses short-lived (15-minute) signed access tokens in an `HttpOnly`, `SameSite=Lax`
cookie; production cookies are also `Secure`. Logout clears the cookie. Passwords are bcrypt-hashed,
and password hashes are never returned by the API.

## API overview

All endpoints are prefixed with `/api`. Except for health and authentication endpoints, requests
require the session cookie. JSON errors have the shape
`{ "error": { "code": "...", "message": "...", "details": ... } }`.

| Method and path | Purpose |
| --- | --- |
| `GET /health` | API health check. |
| `POST /auth/register` | Create an account with `{ "email", "displayName", "password" }`; returns `201` and sets the session cookie. |
| `POST /auth/login` | Sign in with `{ "email", "password" }`; returns the public user and sets the session cookie. |
| `POST /auth/logout` | Clear the session cookie; returns `204`. |
| `GET /auth/me` | Return the authenticated public user. |
| `GET /notes?limit=20&cursor=…&includeDeleted=true` | List the signed-in user's notes using cursor pagination. Deleted notes are excluded unless requested. |
| `POST /notes` | Create a note with `{ "title", "content" }`; returns `201`. |
| `GET /notes/:noteId` | Read one active, owned note. |
| `PATCH /notes/:noteId` | Update with `{ "version", "title"?, "content"? }`. The version is required; stale edits return `409`. |
| `DELETE /notes/:noteId` | Soft-delete an owned note. |
| `POST /notes/:noteId/restore` | Restore a soft-deleted, owned note. |
| `GET /notes/:noteId/versions?limit=20&cursor=…` | List chronological note actions and before/after snapshots. |
| `GET /activity?limit=20&cursor=…&noteId=…&kind=…` | Read the newest activity events, optionally filtered by note or action kind. |
| `GET /activity/:actionId` | Read one owned activity event and its snapshots. |
| `GET /history` | Return undo/redo availability and the next command summaries. |
| `POST /history/undo` | Undo the latest applied note command. |
| `POST /history/redo` | Redo the latest undone command. |

Each successful note mutation and history transition stores an immutable `Action` in the same
MongoDB transaction as the note change and per-user sequence increment. Undo/redo is global per user
across notes. Stale or invalid history transitions return `409` without committing partial changes.
The application intentionally uses soft delete rather than permanently removing notes.

## Tests and production build

Run all client and server tests, or build the production client and check the server entry points:

```powershell
npm test
npm run build
npm audit
```

The server integration suite starts a disposable single-node replica set through
`mongodb-memory-server`; the first test run may download a MongoDB binary. Transactions are tested
there, including owner isolation, action ordering, snapshots, undo/redo branches, stale transitions,
and concurrent commands.
