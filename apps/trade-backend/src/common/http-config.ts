import { BadRequestException, ValidationPipe } from '@nestjs/common';

export function allowedOrigins(): (RegExp | string)[] {
  const configured = process.env.CORS_ALLOWED_ORIGINS?.trim();
  return configured
    ? configured
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    : [/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i];
}

export function requestValidationPipe() {
  return new ValidationPipe({
    transform: true,
    whitelist: true,
    // 当前工作区未安装可选依赖 class-transformer。DTO 只有顶层字段，
    // 使用 Nest 的转换适配器实例化；字段白名单和校验仍由 class-validator 执行。
    transformerPackage: {
      plainToClass(Dto, value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new BadRequestException('请求参数必须是对象');
        }
        const dto = new Dto();
        for (const [key, field] of Object.entries(value)) {
          if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
          Reflect.set(dto as object, key, field);
        }
        return dto;
      },
      classToPlain: (value) => ({ ...(value as object) }),
    },
  });
}
