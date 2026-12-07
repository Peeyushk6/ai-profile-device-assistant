export class RetryDeadlineExceededError extends Error {
  constructor() {
    super('The overall retry deadline was exceeded');
    this.name = RetryDeadlineExceededError.name;
  }
}
