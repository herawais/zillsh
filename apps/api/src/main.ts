import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';

// Validate first, so a bad environment stops the app before anything starts.
const config = loadConfig();

const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();
await app.listen(config.port);
