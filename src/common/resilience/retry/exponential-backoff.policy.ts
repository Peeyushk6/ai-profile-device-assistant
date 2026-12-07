import { Injectable } from '@nestjs/common';

import { RetryPolicy } from './retry-policy.interface';

@Injectable()
export class ExponentialBackoffPolicy implements RetryPolicy {
  readonly maxRetries = 2;

  private readonly baseDelayMs = 500;
  private readonly maxDelayMs = 4000;

  calculateDelay(retryAttempt: number): number {
    const exponentialDelay = Math.min(
      this.baseDelayMs * 2 ** retryAttempt,
      this.maxDelayMs,
    );

    // Full jitter: random value between 0 and exponentialDelay.
    return Math.floor(Math.random() * exponentialDelay);
  }
}
