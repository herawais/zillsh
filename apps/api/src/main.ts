import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';

// Validate first, so a bad environment stops the app before anything starts.
const config = loadConfig();

// rawBody: webhook signatures are checked over the exact bytes received.
const app = await NestFactory.create(AppModule, { rawBody: true });
app.enableShutdownHooks();
await app.listen(config.port);
