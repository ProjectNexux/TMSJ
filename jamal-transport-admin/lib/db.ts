import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

type SqlValue = string | number | null;
type Db = DatabaseSync;

let database: Db | undefined;

function databasePath() {
  return process.env.SQLITE_PATH ?? path.join(process.cwd(), "data", "jamal-transport.db");
}

export function getDb() {
  const dbPath = databasePath();

  if (!existsSync(dbPath)) {
    throw new Error(`Base SQLite introuvable: ${dbPath}. Lancez npm run db:init.`);
  }

  if (!database) {
    database = new DatabaseSync(dbPath);
    database.exec("PRAGMA foreign_keys = ON");
  }

  return database;
}

export function all<T>(sql: string, params: SqlValue[] = []) {
  return getDb().prepare(sql).all(...params) as T[];
}

export function one<T>(sql: string, params: SqlValue[] = []) {
  return getDb().prepare(sql).get(...params) as T | undefined;
}

export function run(sql: string, params: SqlValue[] = []) {
  return getDb().prepare(sql).run(...params);
}
