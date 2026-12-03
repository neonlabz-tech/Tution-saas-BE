import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppController } from '../src/app.controller.js';
import { AppService } from '../src/app.service.js';
import { ResponseInterceptor } from '../src/common/interceptors/index.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.setGlobalPrefix('api');
    await app.init();
  }, 30_000);

  it('/api (GET)', async () => {
    const res = await request(app.getHttpServer()).get('/api').expect(200);
    expect(res.body).toMatchObject({
      success: true,
      data: 'Hello World!',
    });
  });

  afterEach(async () => {
    await app?.close();
  });
});
