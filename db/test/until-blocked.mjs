// Two writers at once, in the order a test needs: PostgreSQL itself says when the second one waits.
import assert from "node:assert/strict";

/** Waits until this many statements with these words are held up by another writer's lock, for about 3 seconds at most. */
export async function untilBlocked(pool, words, writers = 1) {
  const blocked = async () => (await pool.query(`select 1 from pg_stat_activity
    where wait_event_type = 'Lock' and strpos(query, $1) > 0`, [words])).rowCount;
  for (let i = 0; i < 300 && (await blocked()) < writers; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(await blocked(), writers);
}
