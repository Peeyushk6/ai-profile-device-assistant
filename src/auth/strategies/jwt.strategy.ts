import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface JwtPayload {
  sub: string;
  sid: string;
  email: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(configService: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: readFileSync(
        resolve(configService.get<string>('JWT_PUBLIC_KEY_PATH')!),
      ),
      algorithms: ['RS256'],
    });
  }

  async validate(payload: JwtPayload) {
    return {
      userId: payload.sub,
      sessionId: payload.sid,
      email: payload.email,
    };
  }
}
