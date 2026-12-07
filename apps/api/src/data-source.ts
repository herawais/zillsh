// Used only by the TypeORM CLI (the migration:* scripts).
// The app configures TypeORM in app.module.ts from the same options.
import { DataSource } from 'typeorm';
import { loadConfig } from './config/config.js';
import { databaseOptions } from './config/database.js';

export default new DataSource(databaseOptions(loadConfig().databaseUrl));
