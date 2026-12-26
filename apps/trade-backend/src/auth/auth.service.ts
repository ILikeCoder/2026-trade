import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface AuthTokenPayload {
  sub: string;
  username: string;
  roles: string[];
  iat: number;
  exp: number;
}

// 未配置任何签名密钥时只允许本次进程签发的令牌，避免共享固定密钥。
const localSecret = randomBytes(32).toString('hex');
const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

@Injectable()
export class AuthService {
  private getExpectedUsername(): string {
    return (process.env.AUTH_USERNAME || 'admin').trim();
  }

  private getExpectedPassword(): string {
    return (process.env.AUTH_PASSWORD || '123456').trim();
  }

  private getRealName(): string {
    return (process.env.AUTH_REAL_NAME || '复盘').trim();
  }

  private getSecret(): string {
    return process.env.AUTH_SECRET || process.env.LONGPORT_APP_SECRET || localSecret;
  }

  private base64UrlEncode(input: string | Buffer): string {
    return Buffer.from(input)
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  }

  private base64UrlDecode(input: string): string {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (padded.length % 4)) % 4;
    return Buffer.from(padded + '='.repeat(padLength), 'base64').toString('utf8');
  }

  private sign(data: string): string {
    const mac = createHmac('sha256', this.getSecret()).update(data).digest();
    return this.base64UrlEncode(mac);
  }

  issueToken(username: string): string {
    const now = Math.floor(Date.now() / 1000);
    const header = this.base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload: AuthTokenPayload = {
      sub: '1',
      username,
      roles: ['super'],
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    };
    const encodedPayload = this.base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${header}.${encodedPayload}`;
    const signature = this.sign(signingInput);
    return `${signingInput}.${signature}`;
  }

  verifyToken(token: string): AuthTokenPayload {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException('无效的登录凭证，请重新登录');
    }
    const [header, encodedPayload, signature] = parts;
    const expectedSig = this.sign(`${header}.${encodedPayload}`);

    const sigBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
      throw new UnauthorizedException('登录凭证校验失败，请重新登录');
    }

    let payload: AuthTokenPayload;
    try {
      payload = JSON.parse(this.base64UrlDecode(encodedPayload)) as AuthTokenPayload;
    } catch {
      throw new UnauthorizedException('登录凭证解析失败，请重新登录');
    }

    const now = Math.floor(Date.now() / 1000);
    if (!payload || !Number.isFinite(payload.exp) || payload.exp <= now) {
      throw new UnauthorizedException('登录已过期，请重新登录');
    }

    return payload;
  }

  verifyAuthorizationHeader(authHeader?: string): AuthTokenPayload {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('未登录或登录已过期');
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedException('未登录或登录已过期');
    }
    return this.verifyToken(token);
  }

  login(username?: string, password?: string) {
    const inputUser = (username ?? '').trim();
    const inputPass = (password ?? '').trim();

    if (
      !inputUser ||
      !inputPass ||
      inputUser !== this.getExpectedUsername() ||
      inputPass !== this.getExpectedPassword()
    ) {
      throw new UnauthorizedException('用户名或密码错误');
    }

    return {
      accessToken: this.issueToken(inputUser),
    };
  }

  getUserProfile(username?: string) {
    const uname = username || this.getExpectedUsername();
    return {
      id: 1,
      userId: '1',
      username: uname,
      realName: this.getRealName(),
      roles: ['super'],
      homePath: '/demos/orders',
      avatar: '',
      desc: '港美股个人交易复盘与盈亏统计系统',
    };
  }

  getAccessCodes(): string[] {
    return ['AC_100100', 'AC_100110', 'AC_100120', 'AC_100010'];
  }
}
