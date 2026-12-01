import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { DataSource, IsNull, Repository } from 'typeorm';
import { randomUUID } from 'crypto';

import { User } from '../users/entities/user.entity';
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
   * 2. Create a new session.
   * 3. Create an opaque refresh token.
   * 4. Issue an access JWT.
   */
  async validateGoogleUser(googleUser: GoogleUser) {
    let user = await this.userRepository.findOne({
      where: { googleId: googleUser.googleId },
    });

    // Find or create/link the user.
    if (!user) {
      const existingEmailUser = await this.userRepository.findOne({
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

        user = await this.userRepository.save(existingEmailUser);
      } else {
        user = this.userRepository.create({
          googleId: googleUser.googleId,
          email: googleUser.email,
          name: googleUser.name,
        });

        user = await this.userRepository.save(user);
      }
    }

    // Create a new session.
    const sessionId = randomUUID();
    const now = new Date();

    const sessionExpiresAt = new Date(
      now.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    // Refresh token has the same absolute expiry as the session.
    const refreshTokenExpiresAt = sessionExpiresAt;

    const rawRefreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);

    // Keep JWT claims minimal and consistent.
    const payload = {
      sub: user.id,
      sid: sessionId,
    };

    const accessToken = await this.jwtService.signAsync(payload);

    // Persist session and refresh token atomically.
    await this.dataSource.transaction(async (manager) => {
      const sessionRepository = manager.getRepository(AuthSession);
      const refreshTokenRepository = manager.getRepository(RefreshToken);

      const session = sessionRepository.create({
        id: sessionId,
        userId: user.id,
        expiresAt: sessionExpiresAt,
      });

      await sessionRepository.save(session);

      const refreshTokenRecord = refreshTokenRepository.create({
        sessionId,
        tokenHash: refreshTokenHash,
        expiresAt: refreshTokenExpiresAt,
      });

      await refreshTokenRepository.save(refreshTokenRecord);
    });

    return {
      user,
      accessToken,
      refreshToken: rawRefreshToken,
    };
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

    /**
     * Preliminary lookup to identify the session.
     *
     * This lookup is intentionally outside the transaction and does not lock.
     * The session and token are re-read and locked inside the transaction.
     */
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

      /**
       * Lock the session first.
       *
       * Both refresh and logout use the same lock ordering:
       * Session -> Refresh Token
       *
       * This helps avoid deadlocks between these operations.
       */
      const session = await sessionRepository.findOne({
        where: { id: existingToken.sessionId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!session) {
        return { error: 'invalid' as const };
      }

      // Lock and re-read the refresh token after locking the session.
      const tokenRecord = await refreshTokenRepository.findOne({
        where: { tokenHash },
        lock: { mode: 'pessimistic_write' },
      });

      if (!tokenRecord || tokenRecord.sessionId !== session.id) {
        return { error: 'invalid' as const };
      }

      /**
       * Reuse detection:
       *
       * A revoked token linked to a replacement token means it was
       * already rotated and is being presented again.
       */
      if (tokenRecord.revokedAt && tokenRecord.replacedByTokenId) {
        session.revokedAt = now;

        await sessionRepository.save(session);

        // Revoke only currently active refresh tokens.
        // Existing historical revocation timestamps remain untouched.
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

      // Reject revoked or expired tokens and sessions.
      if (
        tokenRecord.revokedAt ||
        tokenRecord.expiresAt <= now ||
        session.revokedAt ||
        session.expiresAt <= now
      ) {
        return { error: 'invalid' as const };
      }

      // Generate a replacement refresh token.
      const newRawToken = generateRefreshToken();
      const newTokenHash = hashRefreshToken(newRawToken);

      const newRefreshToken = refreshTokenRepository.create({
        sessionId: session.id,
        tokenHash: newTokenHash,
        expiresAt: session.expiresAt,
      });

      await refreshTokenRepository.save(newRefreshToken);

      // Revoke and link the previous refresh token.
      tokenRecord.revokedAt = now;
      tokenRecord.replacedByTokenId = newRefreshToken.id;

      await refreshTokenRepository.save(tokenRecord);

      // Issue a new access token.
      const accessToken = await this.jwtService.signAsync({
        sub: session.userId,
        sid: session.id,
      });

      return {
        error: null,
        accessToken,
        refreshToken: newRawToken,
      };
    });

    /**
     * Throw outside the transaction.
     *
     * This ensures the reuse-detection revocation transaction
     * commits before the UnauthorizedException is thrown.
     */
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
   *
   * The session ID must come from the validated JWT,
   * not from the request body.
   */
  async logout(sessionId: string) {
    const now = new Date();

    await this.dataSource.transaction(async (manager) => {
      const sessionRepository = manager.getRepository(AuthSession);
      const refreshTokenRepository = manager.getRepository(RefreshToken);

      // Lock the session first to maintain consistent lock ordering.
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

      // Revoke only currently active refresh tokens.
      // Preserve previously revoked token timestamps.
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
