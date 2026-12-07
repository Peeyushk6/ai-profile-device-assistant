import {
  BadGatewayException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';

import { LlmProvider } from '../../interfaces/llm-provider.interface';
import { RetryExecutor } from '../../../common/resilience/retry/retry-executor.service';
import { BACKEND_ASSISTANT_SYSTEM_PROMPT } from '../../prompts/backend-assistant.prompt';

@Injectable()
export class GeminiAdapter implements LlmProvider {
  private readonly logger = new Logger(GeminiAdapter.name);

  private readonly client: GoogleGenAI;
  private readonly model: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly retryExecutor: RetryExecutor,
  ) {
    const apiKey = this.configService.getOrThrow<string>('GEMINI_API_KEY');

    this.model = this.configService.getOrThrow<string>('GEMINI_MODEL');

    const timeoutMs = Number(
      this.configService.get('GEMINI_TIMEOUT_MS', '60000'),
    );

    this.client = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: timeoutMs,
      },
    });
  }

  async generateResponse(prompt: string): Promise<string> {
    try {
      const response = await this.retryExecutor.execute(
        () =>
          this.client.models.generateContent({
            model: this.model,
            contents: prompt,
          }),
        (error) => this.isRetryableError(error),
        Number(this.configService.get('GEMINI_TIMEOUT_MS', '60000')),
      );
      if (!response.text?.trim()) {
        throw new BadGatewayException(
          'The AI provider returned an empty response',
        );
      }

      return response.text;
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      const status = this.getProviderStatus(error);

      this.logger.error(
        `Gemini API request failed. Upstream status: ${status ?? 'unknown'}`,
        error instanceof Error ? error.stack : undefined,
      );

      switch (status) {
        case 429:
          throw new ServiceUnavailableException(
            'The AI provider is temporarily rate limited',
          );

        case 503:
          throw new ServiceUnavailableException(
            'The AI provider is temporarily unavailable',
          );

        default:
          throw new BadGatewayException('The AI provider request failed');
      }
    }
  }

  private isRetryableError(error: unknown): boolean {
    const status = this.getProviderStatus(error);

    return [500, 502, 503].includes(status ?? 0);
  }

  private getProviderStatus(error: unknown): number | undefined {
    if (typeof error !== 'object' || error === null) {
      return undefined;
    }

    const candidate = error as {
      status?: unknown;
      message?: unknown;
    };

    if (typeof candidate.status === 'number') {
      return candidate.status;
    }

    if (typeof candidate.message === 'string') {
      try {
        const parsed = JSON.parse(candidate.message);

        if (typeof parsed?.error?.code === 'number') {
          return parsed.error.code;
        }
      } catch {
        // The provider error message is not JSON.
      }
    }

    return undefined;
  }
}
