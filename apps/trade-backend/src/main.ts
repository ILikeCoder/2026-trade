import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { allowedOrigins, requestValidationPipe } from './common/http-config';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  /* =========================
     1️⃣ 开启 CORS
  ========================= */
  app.enableCors({
    origin: allowedOrigins(),
    credentials: true,
  });

  app.useGlobalPipes(requestValidationPipe());
  app.useGlobalInterceptors(new ResponseInterceptor());

  /* =========================
     2️⃣ 设置全局 API 前缀
  ========================= */
  app.setGlobalPrefix('api');
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`Trade backend is running on http://localhost:${port}/api`);
}
bootstrap();
