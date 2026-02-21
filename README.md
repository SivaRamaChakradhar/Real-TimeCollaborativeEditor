# Real-Time Collaborative Editor Service

A containerized backend service that provides:
- REST API for document lifecycle management
- WebSocket API for real-time collaboration
- Server-side Operational Transformation (OT) for concurrent edits
- PostgreSQL persistence for document content and version

## Stack
- Node.js + Express
- `ws` for WebSockets
- PostgreSQL
- Docker + Docker Compose

## Quick Start

### 1) Configure environment
Copy `.env.example` to `.env` if you want local non-docker runs.

### 2) Run with Docker Compose
```bash
docker-compose up --build
```

Service endpoints:
- App: `http://localhost:8080`
- Health: `http://localhost:8080/health`
- WebSocket: `ws://localhost:8080/ws`

To view service logs:
```bash
docker compose logs -f app
```

## Environment Variables
See `.env.example`.
- `DATABASE_URL`
- `APP_PORT`

## REST API

### Create document
`POST /api/documents`

Request:
```json
{
  "title": "string",
  "content": "string"
}
```

Response `201`:
```json
{
  "id": "string",
  "title": "string",
  "content": "string",
  "version": 0
}
```

### List documents
`GET /api/documents`

Response `200`:
```json
[
  {
    "id": "string",
    "title": "string"
  }
]
```

### Get document
`GET /api/documents/{documentId}`

Response `200`:
```json
{
  "id": "string",
  "title": "string",
  "content": "string",
  "version": 0
}
```

Response `404` if missing.

### Delete document
`DELETE /api/documents/{documentId}`

Response `204` on success, `404` if missing.

### List active users in document
`GET /api/documents/{documentId}/users`

Response `200`:
```json
[
  {
    "userId": "string",
    "username": "string"
  }
]
```

## WebSocket API (`/ws`)

### JOIN
Client message:
```json
{
  "type": "JOIN",
  "documentId": "string",
  "userId": "string",
  "username": "string"
}
```

Server to joiner:
```json
{
  "type": "INIT",
  "content": "string",
  "version": 0,
  "users": [{"userId": "string", "username": "string"}]
}
```

Server to others:
```json
{
  "type": "USER_JOINED",
  "userId": "string",
  "username": "string"
}
```

### OPERATION
Client message:
```json
{
  "type": "OPERATION",
  "documentId": "string",
  "userId": "string",
  "operation": {
    "type": "insert",
    "position": 0,
    "text": "X"
  },
  "clientVersion": 0
}
```

(or `delete` with `length`)

Server broadcast to other clients:
```json
{
  "type": "OPERATION",
  "userId": "string",
  "username": "string",
  "operation": {
    "type": "insert",
    "position": 0,
    "text": "X"
  },
  "serverVersion": 1
}
```

### CURSOR
Client:
```json
{
  "type": "CURSOR",
  "documentId": "string",
  "userId": "string",
  "position": 5
}
```

Server broadcast to others:
```json
{
  "type": "CURSOR",
  "userId": "string",
  "username": "string",
  "position": 5
}
```

### LEAVE
Client:
```json
{
  "type": "LEAVE",
  "documentId": "string",
  "userId": "string"
}
```

Server broadcast to others:
```json
{
  "type": "USER_LEFT",
  "userId": "string",
  "username": "string"
}
```

Abrupt disconnects trigger the same `USER_LEFT` behavior.

## OT Algorithm Behavior
The server stores document version and operation history per active session.
On incoming operation:
1. Validate and normalize operation.
2. If `clientVersion < serverVersion`, transform against missing operations.
3. Apply transformed operation to content.
4. Increment server version.
5. Persist updated content/version to PostgreSQL.
6. Broadcast transformed operation to other users.

Implemented transform cases:
- `insert` vs `insert`
- `delete` vs `delete`
- `insert` vs `delete`
- `delete` vs `insert`

## Persistence
Document `content` and `version` are updated in PostgreSQL after each accepted operation.

## WebSocket Demo Script
`test-websocket.sh` demonstrates:
1. Create a document via REST
2. Start two WebSocket clients using `websocat`
3. Send concurrent operations
4. Print client messages
5. Print final document state

Run:
```bash
chmod +x test-websocket.sh
./test-websocket.sh
```

If `websocat` is missing, install it first.

On Windows PowerShell, `curl` is an alias to `Invoke-WebRequest`; use `curl.exe` if you want standard curl behavior.
