import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { performance } from 'node:perf_hooks';

import { RETRY_POLICY } from './retry.constants';
import { RetryPolicy } from './retry-policy.interface';
import { RetryDeadlineExceededError } from './retry-deadline-exceeded.exception';

@Injectable()
export class RetryExecutor {
  private readonly logger = new Logger(RetryExecutor.name);
  private readonly overallDeadlineMs: number;

  constructor(
    @Inject(RETRY_POLICY)
    private readonly retryPolicy: RetryPolicy,
    private readonly configService: ConfigService,
  ) {
    this.overallDeadlineMs = Number(
      this.configService.get('AI_REQUEST_DEADLINE_MS', '45000'),
    );
  }

  async execute<T>(
    operation: () => Promise<T>,
    shouldRetry: (error: unknown) => boolean,
    attemptTimeoutMs: number,
  ): Promise<T> {
    const deadline = performance.now() + this.overallDeadlineMs;

    for (let attempt = 0; ; attempt++) {
      const remainingMs = deadline - performance.now();

      if (remainingMs < attemptTimeoutMs) {
        throw new RetryDeadlineExceededError();
      }

      const attemptStartTime = performance.now();

      try {
        const result = await operation();

        const durationMs = performance.now() - attemptStartTime;

        this.logger.log(
          `Operation succeeded on attempt ${attempt + 1} ` +
            `in ${durationMs.toFixed(2)}ms`,
        );

        return result;
      } catch (error: unknown) {
        const durationMs = performance.now() - attemptStartTime;

        this.logger.warn(
          `Operation failed on attempt ${attempt + 1} ` +
            `after ${durationMs.toFixed(2)}ms`,
        );

        const retriesExhausted = attempt >= this.retryPolicy.maxRetries;

        if (retriesExhausted || !shouldRetry(error)) {
          throw error;
        }

        const delay = this.retryPolicy.calculateDelay(attempt);

        const remainingAfterFailure = deadline - performance.now();

        if (delay + attemptTimeoutMs > remainingAfterFailure) {
          throw new RetryDeadlineExceededError();
        }

        this.logger.warn(
          `Retrying operation (${attempt + 1}/` +
            `${this.retryPolicy.maxRetries}) in ${delay}ms`,
        );

        await this.wait(delay);
      }
    }
  }

  private wait(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    });
  }
}
