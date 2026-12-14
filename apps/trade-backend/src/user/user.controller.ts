import { Controller, Get, Headers } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';

@Controller('user')
export class UserController {
  constructor(private readonly authService: AuthService) {}

  @Get('info')
  getUserInfo(@Headers('authorization') authorization?: string) {
    const payload = this.authService.verifyAuthorizationHeader(authorization);
    return this.authService.getUserProfile(payload.username);
  }
}
