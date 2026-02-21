const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const { v4: uuidv4 } = require('uuid');

const { APP_PORT } = require('./config');
const { initDb, pool } = require('./db');
const { SessionManager } = require('./sessionManager');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const sessionManager = new SessionManager();

app.use(express.json());

app.get('/health', (_, res) => {
  res.status(200).json({ status: 'ok' });
});

app.post('/api/documents', async (req, res) => {
  try {
    const { title, content } = req.body || {};

    if (typeof title !== 'string' || title.trim() === '') {
      return res.status(400).json({ error: 'title is required' });
    }

    if (typeof content !== 'string') {
      return res.status(400).json({ error: 'content must be a string' });
    }

    const id = uuidv4();
    await pool.query(
      `INSERT INTO documents (id, title, content, version)
       VALUES ($1, $2, $3, 0)`,
      [id, title.trim(), content]
    );

    return res.status(201).json({
      id,
      title: title.trim(),
      content,
      version: 0,
    });
  } catch (error) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/documents', async (_, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, title FROM documents ORDER BY created_at DESC'
    );
    return res.status(200).json(rows);
  } catch (error) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/documents/:documentId', async (req, res) => {
  try {
    const { documentId } = req.params;
    const session = sessionManager.sessions.get(documentId);

    if (session) {
      return res.status(200).json({
        id: session.documentId,
        title: session.title,
        content: session.content,
        version: session.version,
      });
    }

    const { rows } = await pool.query(
      'SELECT id, title, content, version FROM documents WHERE id = $1',
      [documentId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    return res.status(200).json(rows[0]);
  } catch (error) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/documents/:documentId', async (req, res) => {
  try {
    const { documentId } = req.params;
    const result = await pool.query('DELETE FROM documents WHERE id = $1', [documentId]);

    sessionManager.sessions.delete(documentId);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    return res.status(204).send();
  } catch (error) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/documents/:documentId/users', async (req, res) => {
  try {
    const { documentId } = req.params;

    const { rows } = await pool.query('SELECT id FROM documents WHERE id = $1', [documentId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const users = sessionManager.listActiveUsers(documentId).map(({ userId, username }) => ({
      userId,
      username,
    }));

    return res.status(200).json(users);
  } catch (error) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

function safeSend(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToDocument(documentId, payload, exceptSocket = null) {
  for (const client of wss.clients) {
    if (client.readyState !== 1) {
      continue;
    }

    if (!client.sessionInfo) {
      continue;
    }

    if (client.sessionInfo.documentId !== documentId) {
      continue;
    }

    if (exceptSocket && client === exceptSocket) {
      continue;
    }

    safeSend(client, payload);
  }
}

function cleanupClient(ws) {
  const info = ws.sessionInfo;
  if (!info) {
    return;
  }

  const session = sessionManager.sessions.get(info.documentId);
  if (session) {
    session.users.delete(info.userId);
  }

  broadcastToDocument(
    info.documentId,
    {
      type: 'USER_LEFT',
      userId: info.userId,
      username: info.username,
    },
    ws
  );

  ws.sessionInfo = null;
  sessionManager.removeSessionIfEmpty(info.documentId).catch(() => {});
}

wss.on('connection', (ws) => {
  ws.on('message', async (rawMessage) => {
    let message;
    try {
      message = JSON.parse(rawMessage.toString());
    } catch (error) {
      return safeSend(ws, { type: 'ERROR', message: 'Invalid JSON payload' });
    }

    try {
      if (message.type === 'JOIN') {
        const { documentId, userId, username } = message;

        if (!documentId || !userId || !username) {
          return safeSend(ws, { type: 'ERROR', message: 'Invalid JOIN payload' });
        }

        const session = await sessionManager.getOrCreateSession(documentId);
        if (!session) {
          return safeSend(ws, { type: 'ERROR', message: 'Document not found' });
        }

        ws.sessionInfo = { documentId, userId, username };
        session.users.set(userId, { userId, username, ws, position: 0 });

        safeSend(ws, {
          type: 'INIT',
          content: session.content,
          version: session.version,
          users: Array.from(session.users.values())
            .filter((user) => user.userId !== userId)
            .map((user) => ({ userId: user.userId, username: user.username })),
        });

        broadcastToDocument(
          documentId,
          {
            type: 'USER_JOINED',
            userId,
            username,
          },
          ws
        );
        return;
      }

      if (!ws.sessionInfo) {
        return safeSend(ws, { type: 'ERROR', message: 'Must JOIN first' });
      }

      const { documentId, userId, username } = ws.sessionInfo;

      if (message.type === 'OPERATION') {
        const result = await sessionManager.applyClientOperation({
          documentId,
          userId,
          operation: message.operation,
          clientVersion: message.clientVersion,
        });

        broadcastToDocument(
          documentId,
          {
            type: 'OPERATION',
            userId,
            username,
            operation: result.operation,
            serverVersion: result.serverVersion,
          },
          ws
        );

        return;
      }

      if (message.type === 'CURSOR') {
        const position = message.position;
        if (!Number.isInteger(position) || position < 0) {
          return safeSend(ws, { type: 'ERROR', message: 'Invalid cursor position' });
        }

        const session = sessionManager.sessions.get(documentId);
        if (session && session.users.has(userId)) {
          const user = session.users.get(userId);
          user.position = position;
          session.users.set(userId, user);
        }

        broadcastToDocument(
          documentId,
          {
            type: 'CURSOR',
            userId,
            username,
            position,
          },
          ws
        );

        return;
      }

      if (message.type === 'LEAVE') {
        cleanupClient(ws);
        return;
      }

      safeSend(ws, { type: 'ERROR', message: 'Unknown message type' });
    } catch (error) {
      safeSend(ws, { type: 'ERROR', message: error.message || 'Server error' });
    }
  });

  ws.on('close', () => {
    cleanupClient(ws);
  });
});

async function start() {
  await initDb();

  server.listen(APP_PORT, () => {
    console.log(`Server listening on port ${APP_PORT}`);
  });
}

start().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
