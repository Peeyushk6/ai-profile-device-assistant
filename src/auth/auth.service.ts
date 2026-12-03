import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { DataSource, IsNull, Repository } from 'typeorm';
import { randomUUID } from 'crypto';

import { User } from '../users/entities/user.entity';
import { Profile, ProfileType } from '../profiles/entities/profile.entity';
import { GoogleUser } from './interfaces/google-user.interface';
import { AuthSession } from './entities/auth-session.entity';
import { RefreshToken } from './entities/refresh-token.entity';

import { SESSION_TTL_DAYS } from './constants/auth.constants';

import {
  generateRefreshToken,
  hashRefreshToken,
} from './utils/refresh-token.util';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly jwtService: JwtService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Google authentication:
   * 1. Find or create the user.
   * 2. Ensure the user has a ROOT profile.
   * 3. Create a session.
   * 4. Create an opaque refresh token.
   * 5. Issue an access JWT.
   *
   * User + ROOT profile + session + refresh token
   * are persisted in one database transaction.
   */
  async validateGoogleUser(googleUser: GoogleUser) {
    const sessionId = randomUUID();
    const now = new Date();

    const sessionExpiresAt = new Date(
      now.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const rawRefreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);

    const result = await this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const profileRepository = manager.getRepository(Profile);
      const sessionRepository = manager.getRepository(AuthSession);
      const refreshTokenRepository = manager.getRepository(RefreshToken);

      // Find user using Google ID.
      let user = await userRepository.findOne({
        where: { googleId: googleUser.googleId },
      });

      // Find or create/link the user.
      if (!user) {
        const existingEmailUser = await userRepository.findOne({
          where: { email: googleUser.email },
        });

        if (existingEmailUser) {
          if (existingEmailUser.googleId) {
            throw new UnauthorizedException(
              'Email is already associated with another Google account',
            );
          }

          existingEmailUser.googleId = googleUser.googleId;
          existingEmailUser.name = googleUser.name;

          user = await userRepository.save(existingEmailUser);
        } else {
          user = userRepository.create({
            googleId: googleUser.googleId,
            email: googleUser.email,
            name: googleUser.name,
          });

          user = await userRepository.save(user);
        }
      }

      // Ensure a ROOT profile exists for this account.
      const existingRootProfile = await profileRepository.findOne({
        where: {
          user: { id: user.id },
          profileType: ProfileType.ROOT,
        },
      });

      if (!existingRootProfile) {
        const rootProfile = profileRepository.create({
          user,
          name: 'Main',
          profileType: ProfileType.ROOT,
          avatar: null,
        });

        await profileRepository.save(rootProfile);
      }

      // Create session.
      const session = sessionRepository.create({
        id: sessionId,
        userId: user.id,
        expiresAt: sessionExpiresAt,
      });

      await sessionRepository.save(session);

      // Create refresh token record.
      const refreshTokenRecord = refreshTokenRepository.create({
        sessionId,
        tokenHash: refreshTokenHash,
        expiresAt: sessionExpiresAt,
      });

      await refreshTokenRepository.save(refreshTokenRecord);

      return user;
    });

    // Issue JWT after the transaction commits.
    const accessToken = await this.jwtService.signAsync({
      sub: result.id,
      sid: sessionId,
      email: result.email,
    });

    return {
      user: result,
      accessToken,
      refreshToken: rawRefreshToken,
    };
  }

  /**
   * Return the currently authenticated user's details.
   */
  async getMe(userId: string) {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  /**
   * Refresh access token and rotate the refresh token.
   *
   * Every refresh token is single-use.
   * The session has a fixed absolute expiry.
   */
  async refreshSession(rawRefreshToken: string) {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const tokenHash = hashRefreshToken(rawRefreshToken);

    // Preliminary lookup to identify the session.
    const existingToken = await this.dataSource
      .getRepository(RefreshToken)
      .findOne({
        where: { tokenHash },
        select: {
          id: true,
          sessionId: true,
        },
      });

    if (!existingToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const now = new Date();

    const result = await this.dataSource.transaction(async (manager) => {
      const sessionRepository = manager.getRepository(AuthSession);
      const refreshTokenRepository = manager.getRepository(RefreshToken);
      const userRepository = manager.getRepository(User);

      // Lock session first.
      const session = await sessionRepository.findOne({
        where: { id: existingToken.sessionId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!session) {
        return { error: 'invalid' as const };
      }

      // Lock and re-read refresh token.
      const tokenRecord = await refreshTokenRepository.findOne({
        where: { tokenHash },
        lock: { mode: 'pessimistic_write' },
      });

      if (!tokenRecord || tokenRecord.sessionId !== session.id) {
        return { error: 'invalid' as const };
      }

      // Refresh token reuse detection.
      if (tokenRecord.revokedAt && tokenRecord.replacedByTokenId) {
        session.revokedAt = now;
        await sessionRepository.save(session);

        await refreshTokenRepository.update(
          {
            sessionId: session.id,
            revokedAt: IsNull(),
          },
          {
            revokedAt: now,
          },
        );

        return { error: 'reuse' as const };
      }

      // Reject revoked or expired tokens/sessions.
      if (
        tokenRecord.revokedAt ||
        tokenRecord.expiresAt <= now ||
        session.revokedAt ||
        session.expiresAt <= now
      ) {
        return { error: 'invalid' as const };
      }

      // Retrieve user to include email in the new JWT.
      const user = await userRepository.findOne({
        where: { id: session.userId },
        select: {
          id: true,
          email: true,
        },
      });

      if (!user) {
        return { error: 'invalid' as const };
      }

      // Generate replacement refresh token.
      const newRawToken = generateRefreshToken();
      const newTokenHash = hashRefreshToken(newRawToken);

      const newRefreshToken = refreshTokenRepository.create({
        sessionId: session.id,
        tokenHash: newTokenHash,
        expiresAt: session.expiresAt,
      });

      await refreshTokenRepository.save(newRefreshToken);

      // Revoke and link previous token.
      tokenRecord.revokedAt = now;
      tokenRecord.replacedByTokenId = newRefreshToken.id;

      await refreshTokenRepository.save(tokenRecord);

      // Generate new access token with consistent claims.
      const accessToken = await this.jwtService.signAsync({
        sub: user.id,
        sid: session.id,
        email: user.email,
      });

      return {
        error: null,
        accessToken,
        refreshToken: newRawToken,
      };
    });

    // Throw outside transaction so reuse revocation commits.
    if (result.error === 'reuse') {
      throw new UnauthorizedException(
        'Refresh token reuse detected. Session revoked.',
      );
    }

    if (result.error === 'invalid') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    };
  }

  /**
   * Logout the current session.
   */
  async logout(sessionId: string) {
    const now = new Date();

    await this.dataSource.transaction(async (manager) => {
      const sessionRepository = manager.getRepository(AuthSession);
      const refreshTokenRepository = manager.getRepository(RefreshToken);

      // Lock session first.
      const session = await sessionRepository.findOne({
        where: { id: sessionId },
        lock: { mode: 'pessimistic_write' },
      });

      // Idempotent logout.
      if (!session || session.revokedAt) {
        return;
      }

      session.revokedAt = now;
      await sessionRepository.save(session);

      // Revoke active refresh tokens only.
      await refreshTokenRepository.update(
        {
          sessionId,
          revokedAt: IsNull(),
        },
        {
          revokedAt: now,
        },
      );
    });

    return {
      message: 'Logged out successfully',
    };
  }
}
