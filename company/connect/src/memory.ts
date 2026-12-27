// What a connector has to remember when it is stopped. A small file of its own, never in the database of a system.
import { DatabaseSync } from 'node:sqlite'

export type Aside = { topic: string; key: string; message: unknown; reason: string; since: string }

export class Memory {
  readonly #db: DatabaseSync

  constructor(file = ':memory:') {
    this.#db = new DatabaseSync(file)
    this.#db.exec(`
      pragma journal_mode = wal; pragma busy_timeout = 5000;
      create table if not exists fact (kind text, key text, value text not null, primary key (kind, key));
      create table if not exists aside (topic text, key text, message text not null, reason text not null, since text not null, again integer not null default 0, primary key (topic, key));`)
  }

  get<T>(kind: string, key: string): T | undefined {
    const row = this.#db.prepare('select value from fact where kind = ? and key = ?').get(kind, key)
    return row && JSON.parse(row.value as string)
  }

  set(kind: string, key: string, value: unknown) {
    this.#db.prepare('insert into fact values (?, ?, ?) on conflict do update set value = excluded.value').run(kind, key, JSON.stringify(value))
  }

  forget(kind: string, key: string) {
    this.#db.prepare('delete from fact where kind = ? and key = ?').run(kind, key)
  }

  /** Messages that a system refused. A person looks at them. */
  asides(): Aside[] {
    return this.#db.prepare('select topic, key, message, reason, since from aside order by since').all().map((row: any) => ({ ...row, message: JSON.parse(row.message) }))
  }

  putAside(topic: string, key: string, message: unknown, reason: string) {
    this.#db.prepare('insert into aside (topic, key, message, reason, since) values (?, ?, ?, ?, ?) on conflict do update set message = excluded.message, reason = excluded.reason, again = 0')
      .run(topic, key, JSON.stringify(message), reason, new Date().toISOString())
  }

  settle(topic: string, key: string) {
    this.#db.prepare('delete from aside where topic = ? and key = ?').run(topic, key)
  }

  /** Asks the running connector to try these again. Without a key, all of them. */
  tryAgain(key?: string): number {
    return Number(this.#db.prepare('update aside set again = 1 where ?1 is null or key = ?1').run(key ?? null).changes)
  }

  toTryAgain(): Aside[] {
    return this.#db.prepare('select topic, key, message, reason, since from aside where again = 1 order by since').all().map((row: any) => ({ ...row, message: JSON.parse(row.message) }))
  }

  close() {
    this.#db.close()
  }
}
