// Writes docs/api/openapi.json, the contract the dashboard's client is
// generated from. Run with `pnpm --filter @zill/api openapi`; never edit the
// output by hand.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { SESSION_COOKIE } from './modules/auth/session-cookie.js';

// preview: build the module graph without instantiating providers, so no database is needed.
const app = await NestFactory.create(AppModule, {
  preview: true,
  logger: false,
});
const document = SwaggerModule.createDocument(
  app,
  new DocumentBuilder()
    .setTitle('Zillsh API')
    .addCookieAuth(SESSION_COOKIE)
    .build(),
);
const out = join(import.meta.dirname, '../../../docs/api/openapi.json');
writeFileSync(out, JSON.stringify(document, null, 2) + '\n');
await app.close();
console.log(`Wrote ${out}`);
