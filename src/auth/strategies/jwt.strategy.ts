import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(configService: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: readFileSync(
        resolve(configService.get<string>('JWT_PUBLIC_KEY_PATH')),
      ),
      algorithms: ['RS256'],
    });
  }

  //The validate() method is not responsible for cryptographic verification. Passport's JWT strategy performs that verification before invoking validate().
  async validate(payload: { sub: string; sid: string; email: string }) {
    return {
      userId: payload.sub,
      sessionId: payload.sid,
      email: payload.email,
    };
  }
}
