import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import { createTablesIfNeeded, executeQuery, selectQuery } from '../dist/Database.js';

for (const legacy of [false, true]) {
    test(`guild backfill indexes pending rows on a ${legacy ? 'legacy' : 'new'} database`, async t => {
        const db = new sqlite3.Database(':memory:');
        t.after(() => new Promise((resolve, reject) => db.close(err => err ? reject(err) : resolve())));
        const insert = "INSERT INTO logs(user_id, channel_id, command, timestamp) VALUES ('user', ?, 'help', CURRENT_TIMESTAMP)";
        if (legacy) {
            await executeQuery(`CREATE TABLE logs (
                id INTEGER PRIMARY KEY, user_id TEXT, channel_id TEXT,
                command TEXT, args TEXT, timestamp TIMESTAMP
            )`, db);
            await executeQuery(insert, db, ['a']);
        }
        await createTablesIfNeeded(db);
        if (!legacy) await executeQuery(insert, db, ['a']);
        await executeQuery(insert, db, ['a']);
        await executeQuery(insert, db, ['b']);
        await executeQuery("UPDATE logs SET guild_id = 'original' WHERE id = 2", db);
        await createTablesIfNeeded(db);

        const pending = 'SELECT DISTINCT channel_id FROM logs WHERE guild_id IS NULL';
        const update = 'UPDATE logs SET guild_id = ? WHERE channel_id = ? AND guild_id IS NULL';
        for (const [sql, args] of [[pending, []], [update, ['new', 'a']]]) {
            const plan = await selectQuery('EXPLAIN QUERY PLAN ' + sql, db, args);
            assert.ok(plan.some(row => row.detail.includes('logs_pending_guild_idx')), JSON.stringify(plan));
        }
        await executeQuery(update, db, ['new', 'a']);
        assert.deepEqual(await selectQuery(pending, db), [{ channel_id: 'b' }]);
        assert.deepEqual(await selectQuery('SELECT guild_id FROM logs ORDER BY id', db),
            [{ guild_id: 'new' }, { guild_id: 'original' }, { guild_id: null }]);
    });
}
