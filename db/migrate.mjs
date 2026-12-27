/**
 * Applies db/migrations/*.sql in name order, each one once, in a transaction.
 * A database lock makes it safe when two servers start together. With no database configured it does nothing.
 *
 *   DATABASE_URL=postgres://... node db/migrate.mjs      (or the standard PGHOST, PGUSER, PGPASSWORD, PGDATABASE)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Returns the names it applied now. */
export async function migrate(config = {}) {
  const client = new pg.Client(config);
  await client.connect();
  try {
    await client.query('select pg_advisory_lock(727401)');
    await client.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await client.query('select name from schema_migrations')).rows.map((r) => r.name));
    const applied = [];
    for (const name of readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await client.query('begin');
      try {
        await client.query(readFileSync(join(DIR, name), 'utf8'));
        await client.query('insert into schema_migrations (name) values ($1)', [name]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
      applied.push(name);
    }
    return applied;
  } finally {
    await client.end(); // ending the session also releases the lock
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url && !process.env.PGHOST) {
    console.log('migrate: no database configured, nothing to do');
  } else {
    const applied = await migrate(url ? { connectionString: url } : {});
    console.log(`migrate: ${applied.length ? `applied ${applied.join(', ')}` : 'up to date'}`);
  }
}
