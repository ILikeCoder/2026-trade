import { Controller, Get, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { AuthService } from '../auth/auth.service';

@Controller('user')
export class UserController {
  constructor(private readonly authService: AuthService) {}

  @Get('info')
  getUserInfo(@Req() request: AuthenticatedRequest) {
    return this.authService.getUserProfile(request.user.username);
  }
}
