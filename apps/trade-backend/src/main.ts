import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  /* =========================
     1️⃣ 开启 CORS
  ========================= */
  app.enableCors({
    origin: true, // 开发阶段：允许所有来源
    credentials: true,
  });

  app.useGlobalInterceptors(new ResponseInterceptor());

  /* =========================
     2️⃣ 设置全局 API 前缀
  ========================= */
  app.setGlobalPrefix('api');
  await app.listen(3000);
}
bootstrap();
