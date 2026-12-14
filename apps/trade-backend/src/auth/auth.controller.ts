import { Body, Controller, Get, Headers, Post } from '@nestjs/common';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() body: { username?: string; password?: string }) {
    return this.authService.login(body?.username, body?.password);
  }

  @Post('logout')
  logout() {
    return true;
  }

  @Post('refresh')
  refresh(@Headers('authorization') authorization?: string) {
    const payload = this.authService.verifyAuthorizationHeader(authorization);
    return this.authService.issueToken(payload.username);
  }

  @Get('codes')
  getAccessCodes(@Headers('authorization') authorization?: string) {
    this.authService.verifyAuthorizationHeader(authorization);
    return this.authService.getAccessCodes();
  }
}
