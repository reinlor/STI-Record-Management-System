"use strict";

function response() {
  return {
    statusCode: 200, body: undefined, headers: {}, listeners: {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    once(event, listener) { this.listeners[event] = listener; return this; },
    finish(event = "finish") { this.listeners[event]?.(); },
  };
}

function request(overrides = {}) {
  return { headers: {}, cookies: {}, params: {}, query: {}, body: {}, ...overrides };
}

function createFirestore(seed = {}) {
  const collections = new Map(Object.entries(seed).map(([name, docs]) => [name, new Map(Object.entries(docs))]));
  const collection = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    const docs = collections.get(name);
    const makeRef = (id) => ({ id, collection: name, get: async () => ({ id, exists: docs.has(id), data: () => docs.get(id) }),
      set: async (value, options = {}) => docs.set(id, options.merge ? { ...docs.get(id), ...value } : value),
      update: async (value) => docs.set(id, { ...docs.get(id), ...value }), delete: async () => docs.delete(id) });
    const query = (constraints = []) => {
      let cursor;
      const api = {
        where(field, op, value) { return query([...constraints, (row) => op === "==" ? row.data[field] === value : op === "<" ? row.data[field] < value : true]); },
        orderBy(field, direction = "asc") { return query([...constraints, { order: field, direction }]); },
        limit(size) { return query([...constraints, { limit: size }]); },
        startAfter(doc) { cursor = doc?.id; return api; },
        async get() {
          let rows = [...docs].map(([id, data]) => ({ id, data, ref: makeRef(id) }));
          for (const constraint of constraints) if (typeof constraint === "function") rows = rows.filter(constraint);
          for (const constraint of constraints) if (constraint.order) rows.sort((a, b) => String(a.data[constraint.order] ?? a.id).localeCompare(String(b.data[constraint.order] ?? b.id)) * (constraint.direction === "desc" ? -1 : 1));
          if (cursor) { const cursorIndex = rows.findIndex((row) => row.id === cursor); if (cursorIndex >= 0) rows = rows.slice(cursorIndex + 1); }
          const limit = constraints.find((item) => item.limit)?.limit;
          if (limit) rows = rows.slice(0, limit);
          return { docs: rows.map(({ id, data, ref }) => ({ id, ref, data: () => data, get: (field) => data[field] })), empty: rows.length === 0, forEach(fn) { this.docs.forEach(fn); } };
        },
        doc: makeRef,
        add: async (value) => { const id = `doc-${docs.size + 1}`; docs.set(id, value); return makeRef(id); },
      };
      return api;
    };
    return query();
  };
  return {
    collection,
    async runTransaction(fn) { const writes = []; const tx = { get: (ref) => ref.get(), create: (ref, value) => writes.push(async () => { if ((await ref.get()).exists) { const error = new Error("Document already exists"); error.code = 6; throw error; } await ref.set(value); }), set: (ref, value, options) => writes.push(() => ref.set(value, options)), update: (ref, value) => writes.push(() => ref.update(value)), delete: (ref) => writes.push(() => ref.delete()) }; const result = await fn(tx); for (const write of writes) await write(); return result; },
    batch() { const writes = []; return { set(ref, value, options) { writes.push(() => ref.set(value, options)); return this; }, update(ref, value) { writes.push(() => ref.update(value)); return this; }, delete(ref) { writes.push(() => ref.delete()); return this; }, async commit() { await Promise.all(writes.map((write) => write())); } }; },
  };
}

function fakeAuth(tokens = {}) {
  return { verifyIdToken: async (token) => { if (!tokens[token]) throw new Error("invalid token"); return { ...tokens[token] }; }, verifySessionCookie: async (token) => { if (!tokens[token]) throw new Error("invalid cookie"); return { ...tokens[token] }; } };
}

module.exports = { response, request, createFirestore, fakeAuth };
