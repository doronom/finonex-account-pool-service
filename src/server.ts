import { createApp } from './app';
import { loadConfig } from './config';
import { openDatabase } from './database';
import { PoolService } from './poolService';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';

const accountTypes = loadConfig(process.env.CONFIG_PATH ?? 'config/pool.json');
const db = openDatabase(process.env.DB_PATH ?? 'pool.db');
const pool = new PoolService(db, accountTypes, Date.now);

createApp(pool, accountTypes).listen(port, host, (error) => {
  if (error) throw error;
  console.log(`Account Pool Service is listening on http://${host}:${port}`);
});
