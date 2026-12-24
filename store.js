'use strict';

// Clients and request logs. Postgres is the source of truth; clients are cached in
// memory so postbacks keep working if the database is briefly unavailable.

const crypto = require('crypto');
const { Pool } = require('pg');

const LOG_DAYS = 90;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS clients (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  relay_key text NOT NULL UNIQUE,
  tracking_domain text NOT NULL,
  tracking_setup_id text NOT NULL,
  events text[] NOT NULL,
  mode text NOT NULL CHECK (mode IN ('live','test','off')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS logs (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  client_id integer REFERENCES clients(id),
  event text,
  result text NOT NULL,
  cid_state text NOT NULL,
  cid_raw text,
  clid_state text NOT NULL,
  ip_state text NOT NULL,
  ua_state text NOT NULL,
  campaign text,
  adform_status integer,
  adform_body text
);
CREATE INDEX IF NOT EXISTS logs_client_idx ON logs (client_id, id DESC);
CREATE INDEX IF NOT EXISTS logs_at_idx ON logs (at);
`;

const COLS = `id, name, relay_key AS "key", tracking_domain AS "domain", tracking_setup_id AS "setupId", events, mode`;
const newKey = () => crypto.randomBytes(24).toString('base64url');

function createStore({ databaseUrl, envClient }) {
  const pool = databaseUrl
    ? new Pool({ connectionString: databaseUrl, max: 5, connectionTimeoutMillis: 5000, statement_timeout: 10000 })
    : null;
  if (pool) pool.on('error', (e) => console.error(`${new Date().toISOString()} db pool error: ${e.message}`));

  // Until the database has loaded, serve the client configured through env vars.
  let clients = envClient ? [{ id: null, ...envClient }] : [];
  let ready = false;

  async function reload() {
    clients = (await pool.query(`SELECT ${COLS} FROM clients ORDER BY id`)).rows;
  }

  async function init() {
    if (!pool) return;
    await pool.query(SCHEMA);
    if (envClient) {
      await pool.query(
        `INSERT INTO clients (name, relay_key, tracking_domain, tracking_setup_id, events, mode)
         SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS (SELECT 1 FROM clients)`,
        [envClient.name, envClient.key, envClient.domain, envClient.setupId, envClient.events, envClient.mode]
      );
    }
    await reload();
    ready = true;
    await prune();
  }

  const prune = () => pool.query(`DELETE FROM logs WHERE at < now() - interval '${LOG_DAYS} days'`);

  return {
    init,
    prune,
    isReady: () => ready,
    findClient: (fn) => clients.find(fn),
    findByKey(key) {
      if (!key) return undefined;
      const given = crypto.createHash('sha256').update(key).digest();
      return clients.find((c) => crypto.timingSafeEqual(crypto.createHash('sha256').update(c.key).digest(), given));
    },
    async addLog(l) {
      if (!ready) return;
      await pool.query(
        `INSERT INTO logs (client_id, event, result, cid_state, cid_raw, clid_state, ip_state, ua_state, campaign, adform_status, adform_body)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [l.clientId, l.event, l.result, l.cidState, l.cidRaw, l.clidState, l.ipState, l.uaState, l.campaign, l.adformStatus, l.adformBody]
      );
    },
    async listClients() {
      const { rows } = await pool.query(
        `SELECT ${COLS},
           s.total::int AS total, s.sent::int AS sent, s.last_at AS "lastAt",
           (SELECT result FROM logs l WHERE l.client_id = c.id ORDER BY l.id DESC LIMIT 1) AS "lastResult"
         FROM clients c
         CROSS JOIN LATERAL (
           SELECT count(*) FILTER (WHERE at > now() - interval '7 days') AS total,
                  count(*) FILTER (WHERE at > now() - interval '7 days' AND result = 'sent') AS sent,
                  max(at) AS last_at
           FROM logs WHERE client_id = c.id) s
         ORDER BY id`
      );
      return rows;
    },
    async createClient(c) {
      await pool.query(
        `INSERT INTO clients (name, relay_key, tracking_domain, tracking_setup_id, events, mode) VALUES ($1,$2,$3,$4,$5,$6)`,
        [c.name, newKey(), c.domain, c.setupId, c.events, c.mode]
      );
      await reload();
    },
    async updateClient(id, c) {
      const r = await pool.query(
        `UPDATE clients SET name=$2, tracking_domain=$3, tracking_setup_id=$4, events=$5, mode=$6 WHERE id=$1`,
        [id, c.name, c.domain, c.setupId, c.events, c.mode]
      );
      await reload();
      return r.rowCount > 0;
    },
    async listLogs({ client, status, before, limit = 50 }) {
      const where = [];
      const args = [];
      const add = (sql, v) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
      if (client === 'unknown') where.push('l.client_id IS NULL');
      else if (client) add('l.client_id = ?', client);
      if (before) add('l.id < ?', before);
      if (status === 'sent') where.push(`l.result = 'sent'`);
      if (status === 'problem') where.push(`l.result NOT IN ('sent','test')`);
      const { rows } = await pool.query(
        `SELECT l.id, l.at, c.name AS client, l.event, l.result, l.cid_state AS "cidState", l.cid_raw AS "cidRaw",
                l.clid_state AS "clidState", l.ip_state AS "ipState", l.ua_state AS "uaState", l.campaign,
                l.adform_status AS "adformStatus", l.adform_body AS "adformBody"
         FROM logs l LEFT JOIN clients c ON c.id = l.client_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.id DESC LIMIT ${limit + 1}`,
        args
      );
      return { logs: rows.slice(0, limit), more: rows.length > limit };
    },
    close: () => (pool ? pool.end() : undefined),
  };
}

module.exports = { createStore };
