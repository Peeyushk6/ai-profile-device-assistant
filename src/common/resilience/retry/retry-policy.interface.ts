export interface RetryPolicy {
  readonly maxRetries: number;

  calculateDelay(retryAttempt: number): number;
}
