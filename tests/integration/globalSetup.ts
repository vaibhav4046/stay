import pg from 'pg';
import { migrate } from '../../db/migrate.mjs';

/** Makes a fresh test database. It refuses any database whose name does not end in "_test", because it drops it. */
export default async function setup() {
  const url = new URL(process.env.TEST_DATABASE_URL || 'postgres://stay:stay-local-only@127.0.0.1:5535/stay_test');
  const name = url.pathname.slice(1);
  if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error(`Refusing to drop "${name}": the test database name must end in _test.`);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  await client.query(`drop database if exists ${name} with (force)`);
  await client.query(`create database ${name}`);
  await client.end();
  await migrate({ connectionString: url.toString() });
}
