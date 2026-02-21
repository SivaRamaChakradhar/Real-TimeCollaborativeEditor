function cloneOperation(operation) {
  return JSON.parse(JSON.stringify(operation));
}

function normalizeOperation(operation) {
  if (!operation || (operation.type !== 'insert' && operation.type !== 'delete')) {
    throw new Error('Operation type must be insert or delete');
  }

  if (!Number.isInteger(operation.position) || operation.position < 0) {
    throw new Error('Operation position must be a non-negative integer');
  }

  if (operation.type === 'insert') {
    if (typeof operation.text !== 'string') {
      throw new Error('Insert operation must include text');
    }
  }

  if (operation.type === 'delete') {
    if (!Number.isInteger(operation.length) || operation.length < 0) {
      throw new Error('Delete operation must include a non-negative length');
    }
  }

  return cloneOperation(operation);
}

function applyOperation(content, operation) {
  if (operation.type === 'insert') {
    const pos = Math.min(operation.position, content.length);
    return content.slice(0, pos) + operation.text + content.slice(pos);
  }

  const pos = Math.min(operation.position, content.length);
  const end = Math.min(pos + operation.length, content.length);
  return content.slice(0, pos) + content.slice(end);
}

function transformInsertInsert(incoming, applied, incomingUserId, appliedUserId) {
  const transformed = cloneOperation(incoming);
  const appliedLength = applied.text.length;

  if (transformed.position > applied.position) {
    transformed.position += appliedLength;
  } else if (transformed.position === applied.position) {
    if (String(incomingUserId) > String(appliedUserId)) {
      transformed.position += appliedLength;
    }
  }

  return transformed;
}

function transformDeleteDelete(incoming, applied) {
  const transformed = cloneOperation(incoming);

  const aStart = transformed.position;
  const aEnd = transformed.position + transformed.length;
  const bStart = applied.position;
  const bEnd = applied.position + applied.length;

  if (aEnd <= bStart) {
    return transformed;
  }

  if (aStart >= bEnd) {
    transformed.position -= applied.length;
    return transformed;
  }

  const overlapStart = Math.max(aStart, bStart);
  const overlapEnd = Math.min(aEnd, bEnd);
  const overlap = Math.max(0, overlapEnd - overlapStart);

  transformed.length = Math.max(0, transformed.length - overlap);
  transformed.position = Math.min(aStart, bStart);

  if (aStart >= bStart) {
    transformed.position = bStart;
  }

  return transformed;
}

function transformInsertDelete(incoming, applied) {
  const transformed = cloneOperation(incoming);
  const delStart = applied.position;
  const delEnd = applied.position + applied.length;

  if (transformed.position <= delStart) {
    return transformed;
  }

  if (transformed.position >= delEnd) {
    transformed.position -= applied.length;
    return transformed;
  }

  transformed.position = delStart;
  return transformed;
}

function transformDeleteInsert(incoming, applied) {
  const transformed = cloneOperation(incoming);

  if (applied.position >= transformed.position + transformed.length) {
    return transformed;
  }

  if (applied.position <= transformed.position) {
    transformed.position += applied.text.length;
    return transformed;
  }

  transformed.length += applied.text.length;
  return transformed;
}

function transformOperation(incoming, appliedRecord, incomingUserId) {
  const applied = appliedRecord.operation;
  const appliedUserId = appliedRecord.userId;

  if (incoming.type === 'insert' && applied.type === 'insert') {
    return transformInsertInsert(incoming, applied, incomingUserId, appliedUserId);
  }

  if (incoming.type === 'delete' && applied.type === 'delete') {
    return transformDeleteDelete(incoming, applied);
  }

  if (incoming.type === 'insert' && applied.type === 'delete') {
    return transformInsertDelete(incoming, applied);
  }

  return transformDeleteInsert(incoming, applied);
}

module.exports = {
  normalizeOperation,
  applyOperation,
  transformOperation,
};
