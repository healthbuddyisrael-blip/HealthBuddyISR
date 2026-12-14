import { execFileSync } from "node:child_process";
import { join } from "node:path";
// Windows may reserve 55439 (excluded port range); allow an override.
const port = process.env.TEST_DATABASE_PORT ?? "55439";
export const psql =
  process.env.TEST_PSQL_PATH ?? "C:/Program Files/PostgreSQL/17/bin/psql.exe";
export function assertLocalDatabase(database) {
  if (!/^healthbuddy_(auth_release|integration)_[a-f0-9]+$/.test(database))
    throw new Error("Fresh isolated database required");
  if (process.env.PGSERVICE || process.env.PGSERVICEFILE)
    throw new Error("PG service overrides forbidden");
  if (
    process.env.TEST_DATABASE_HOST &&
    !["localhost", "127.0.0.1", "::1"].includes(process.env.TEST_DATABASE_HOST)
  )
    throw new Error("Loopback database required");
}
export function sql(database, query) {
  assertLocalDatabase(database);
  return execFileSync(
    psql,
    [
      "-X",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      "VERBOSITY=verbose",
      "-h",
      "127.0.0.1",
      "-p",
      port,
      "-U",
      "postgres",
      "-d",
      database,
      "-f",
      "-",
    ],
    {
      // Query on stdin and UTF-8 client encoding: Windows command-line
      // arguments and the console codepage cannot carry Hebrew text.
      input: query,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PGCLIENTENCODING: "UTF8" },
    },
  ).trim();
}
export function sqlFile(database, path) {
  assertLocalDatabase(database);
  execFileSync(
    psql,
    [
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "-h",
      "127.0.0.1",
      "-p",
      port,
      "-U",
      "postgres",
      "-d",
      database,
      "-f",
      path,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
}
export function createDatabase(database) {
  assertLocalDatabase(database);
  execFileSync(
    join(psql, "../createdb.exe"),
    ["-h", "127.0.0.1", "-p", port, "-U", "postgres", database],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
}
export const literal = (v) =>
  v === null || v === undefined
    ? "null"
    : typeof v === "boolean" || typeof v === "number"
      ? String(v)
      : "'" + String(v).replaceAll("'", "''") + "'";
export function asUser(database, id, query) {
  const raw = sql(
    database,
    `begin;set local role ${id ? "authenticated" : "anon"};set local "request.jwt.claim.sub"=${literal(id ?? "")};${query};commit;`,
  );
  return raw ? JSON.parse(raw.split("\n").at(-1)) : null;
}
