import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';

// Validate first, so a bad environment stops the app before anything starts.
const config = loadConfig();

// rawBody: webhook signatures are checked over the exact bytes received.
const app = await NestFactory.create(AppModule, { rawBody: true });
app.enableShutdownHooks();
// Without HOST, Node's default: every interface, as in Docker mode.
if (config.host) await app.listen(config.port, config.host);
else await app.listen(config.port);
