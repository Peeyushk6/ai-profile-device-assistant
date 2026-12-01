import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class JwtGuard extends AuthGuard('jwt') {
  /**
   * We extend Passport's AuthGuard instead of implementing CanActivate ourselves.
   *
   * AuthGuard('jwt') delegates the authentication process to Passport's
   * registered JWT strategy, which handles token extraction, signature
   * verification, expiration checks and invoking the strategy's validate().
   *
   * Implementing CanActivate manually would require us to handle these
   * authentication steps ourselves (or delegate them manually).
   * Since Passport already provides this integration, we reuse it here.
   *
   * If authentication succeeds, Passport populates req.user and allows
   * the request to proceed. If authentication fails, the request is rejected.
   */
}
