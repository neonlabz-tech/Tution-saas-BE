import dns from 'node:dns';
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // ignore fallback
}

import {
  BadRequestException,
  Logger,
  StandardSchemaValidationPipe,
  ValidationPipe,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module.js';
import {
  AllExceptionsFilter,
  HttpExceptionFilter,
} from './common/filters/index.js';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  const allowedOrigins = [
    ...(process.env.CORS_ORIGINS ?? 'https://tution-saas-fe.vercel.app,http://localhost:3000,http://localhost:3001')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    process.env.FRONTEND_URL,
    'http://localhost:5714',
    'http://localhost:5173',
    'http://127.0.0.1:5714',
    'http://127.0.0.1:5173',
    'http://localhost:4000',
    'http://localhost:3000',
    'http://localhost:3001',
  ].filter(Boolean) as string[];

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        allowedOrigins.some((allowed) => origin.startsWith(allowed)) ||
        process.env.NODE_ENV !== 'production'
      ) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Cookie'],
    credentials: true,
    preflightContinue: false,
    optionsSuccessStatus: 204,
  });
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) =>
        new BadRequestException({
          message: 'Validation failed',
          details: issues.map((issue) => ({
            field:
              issue.path
                ?.map((segment) =>
                  typeof segment === 'object' &&
                  segment !== null &&
                  'key' in segment
                    ? String(segment.key)
                    : String(segment),
                )
                .join('.') || 'general',
            message: issue.message,
          })),
        }),
    }),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new HttpExceptionFilter(), new AllExceptionsFilter());
  app.setGlobalPrefix('api');
  app.use((req: { url: string }, _res: unknown, next: () => void) => {
    if (req.url && !req.url.startsWith('/api') && req.url !== '/') {
      req.url = `/api${req.url}`;
    }
    next();
  });
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('EduFlow Tuition SaaS API')
    .setDescription('Swagger API documentation for Tuition SaaS backend')
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      'access-token',
    )
    .build();

  const documentFactory = () =>
    SwaggerModule.createDocument(app, swaggerConfig);

  SwaggerModule.setup('api/docs', app, documentFactory, {
    useGlobalPrefix: false,
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  const port = Number(process.env.PORT) || 4000;
  await app.listen(port);

  logger.log(`Tuition SaaS API running on http://localhost:${port}/api`);
  logger.log(`Swagger running on http://localhost:${port}/api/docs`);
}

await bootstrap();
