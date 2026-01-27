import { Controller, Get } from '@nestjs/common';

@Controller('user')
export class UserController {
  @Get('info')
  getUserInfo() {
    return {
      id: 0,
      realName: 'Vben',
      roles: ['super'],
      username: 'vben',
    };
  }
}
