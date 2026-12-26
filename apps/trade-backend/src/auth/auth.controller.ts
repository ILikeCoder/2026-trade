import { Body, Controller, Get, Headers, Post } from '@nestjs/common';
import { IsString } from 'class-validator';
import { Public } from './auth.guard';
import { AuthService } from './auth.service';

class LoginDto {
  @IsString()
  username: string;

  @IsString()
  password: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('login')
  login(@Body() body: LoginDto) {
    return this.authService.login(body?.username, body?.password);
  }

  @Public()
  @Post('logout')
  logout() {
    return true;
  }

  // 仅跳过前置守卫；续期仍必须独立校验原凭证，不能匿名签发令牌。
  @Public()
  @Post('refresh')
  refresh(@Headers('authorization') authorization?: string) {
    const payload = this.authService.verifyAuthorizationHeader(authorization);
    return this.authService.issueToken(payload.username);
  }

  @Get('codes')
  getAccessCodes() {
    return this.authService.getAccessCodes();
  }
}
