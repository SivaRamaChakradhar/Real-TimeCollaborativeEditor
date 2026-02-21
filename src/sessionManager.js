const { pool } = require('./db');
const { applyOperation, normalizeOperation, transformOperation } = require('./operations');

class SessionManager {
  constructor() {
    this.sessions = new Map();
  }

  async getOrCreateSession(documentId) {
    const existing = this.sessions.get(documentId);
    if (existing) {
      return existing;
    }

    const { rows } = await pool.query(
      'SELECT id, title, content, version FROM documents WHERE id = $1',
      [documentId]
    );

    if (rows.length === 0) {
      return null;
    }

    const doc = rows[0];
    const session = {
      documentId,
      title: doc.title,
      content: doc.content,
      version: doc.version,
      operations: [],
      users: new Map(),
    };

    this.sessions.set(documentId, session);
    return session;
  }

  async removeSessionIfEmpty(documentId) {
    const session = this.sessions.get(documentId);
    if (!session) {
      return;
    }

    if (session.users.size === 0) {
      this.sessions.delete(documentId);
    }
  }

  listActiveUsers(documentId) {
    const session = this.sessions.get(documentId);
    if (!session) {
      return [];
    }

    return Array.from(session.users.values()).map((user) => ({
      userId: user.userId,
      username: user.username,
      position: user.position,
    }));
  }

  async applyClientOperation({ documentId, userId, operation, clientVersion }) {
    const session = await this.getOrCreateSession(documentId);
    if (!session) {
      throw new Error('Document not found');
    }

    if (clientVersion > session.version) {
      throw new Error('Client version is ahead of server version');
    }

    let transformed = normalizeOperation(operation);
    const missing = session.operations.slice(clientVersion);

    for (const applied of missing) {
      transformed = transformOperation(transformed, applied, userId);
    }

    session.content = applyOperation(session.content, transformed);
    session.version += 1;

    session.operations.push({
      operation: transformed,
      userId,
      version: session.version,
    });

    if (session.operations.length > 500) {
      session.operations = session.operations.slice(-200);
    }

    await pool.query(
      `UPDATE documents
       SET content = $1, version = $2, updated_at = NOW()
       WHERE id = $3`,
      [session.content, session.version, documentId]
    );

    return {
      operation: transformed,
      serverVersion: session.version,
      content: session.content,
    };
  }
}

module.exports = {
  SessionManager,
};
