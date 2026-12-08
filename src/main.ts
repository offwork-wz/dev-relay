import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  if (existsSync('.env')) {
    loadEnvFile('.env');
  }

  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  const host = process.env.HOST ?? '127.0.0.1';
  const port = process.env.PORT ?? 3000;

  await app.listen(port, host);
}
await bootstrap();
