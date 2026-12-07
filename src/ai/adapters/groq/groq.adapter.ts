import { BadGatewayException, Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import type { ChatCompletion } from 'openai/resources/chat/completions';
import { BACKEND_ASSISTANT_SYSTEM_PROMPT } from '../../prompts/backend-assistant.prompt';
import { RetryExecutor } from '../../../common/resilience/retry/retry-executor.service';
import { LlmProvider } from '../../interfaces/llm-provider.interface';
@Injectable()
export class GroqAdapter implements LlmProvider {
  private readonly logger = new Logger(GroqAdapter.name);

  private readonly client: OpenAI;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly retryExecutor: RetryExecutor,
  ) {
    const apiKey = this.configService.getOrThrow<string>('GROQ_API_KEY');

    this.model = this.configService.getOrThrow<string>('GROQ_MODEL');

    this.timeoutMs = Number(this.configService.get('GROQ_TIMEOUT_MS', '30000'));

    this.client = new OpenAI({
      apiKey,
      baseURL: 'https://api.groq.com/openai/v1',
      timeout: this.timeoutMs,

      // RetryExecutor owns retries for this application.
      // Disable OpenAI SDK retries to avoid nested retry behaviour.
      maxRetries: 0,
    });
  }

  async generateResponse(prompt: string): Promise<string> {
    try {
      const response = await this.retryExecutor.execute<ChatCompletion>(
        () =>
          this.client.chat.completions.create({
            model: this.model,
            messages: [
              {
                role: 'system',
                content: BACKEND_ASSISTANT_SYSTEM_PROMPT,
              },
              {
                role: 'user',
                content: prompt,
              },
            ],
            temperature: 0.7,
          }),
        (error) => this.isRetryableError(error),
        this.timeoutMs,
      );

      const content = response.choices[0]?.message?.content;

      if (typeof content !== 'string' || !content.trim()) {
        throw new BadGatewayException(
          'The AI provider returned an empty response',
        );
      }

      return content;
    } catch (error: unknown) {
      // Keep your existing error-handling implementation here.
      throw error;
    }
  }

  private isRetryableError(error: unknown): boolean {
    const status = this.getProviderStatus(error);

    // Do not blindly retry 429: it can mean exhausted quota.
    return [500, 502, 503].includes(status ?? 0);
  }

  private getProviderStatus(error: unknown): number | undefined {
    if (typeof error === 'object' && error !== null && 'status' in error) {
      const status = (error as { status?: unknown }).status;

      if (typeof status === 'number') {
        return status;
      }
    }

    return undefined;
  }
}
