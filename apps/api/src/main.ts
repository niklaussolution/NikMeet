import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import express from 'express';
import { AppModule } from './app.module';

async function bootstrap() {
  // Body parsing is set up manually: LiveKit webhooks need the raw body to
  // verify their signature, everything else is JSON.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  // Behind Nginx in production: trust the first proxy for client IPs (rate limits).
  app.set('trust proxy', 1);
  app.use('/api/webhooks/livekit', express.raw({ type: '*/*', limit: '1mb' }));
  app.use(express.json({ limit: '2mb' }));
  // Google's redirect sign-in posts a plain form.
  app.use('/api/public/google/return', express.urlencoded({ extended: false, limit: '64kb' }));
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableCors({ origin: process.env.WEB_ORIGIN, credentials: true });

  const port = Number(process.env.PORT ?? 4100);
  // Production sets HOST=127.0.0.1 so only Nginx (same server) can reach it.
  const host = process.env.HOST;
  await (host ? app.listen(port, host) : app.listen(port));
  console.log(`Niklaus Meet API listening on http://${host ?? 'localhost'}:${port}/api`);
}
bootstrap();
