import { Global, Module } from '@nestjs/common';

import { RetryExecutor } from './retry/retry-executor.service';
import { RETRY_POLICY } from './retry/retry.constants';
import { ExponentialBackoffPolicy } from './retry/exponential-backoff.policy';

@Global()
@Module({
  providers: [
    {
      provide: RETRY_POLICY,
      useClass: ExponentialBackoffPolicy,
    },
    RetryExecutor,
  ],
  exports: [RetryExecutor],
})
export class ResilienceModule {}
