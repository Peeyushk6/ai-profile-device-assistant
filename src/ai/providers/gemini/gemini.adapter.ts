import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';

import { LlmProvider } from '../../interfaces/llm-provider.interface';

@Injectable()
export class GeminiAdapter implements LlmProvider {
  private readonly logger = new Logger(GeminiAdapter.name);
  private readonly client: GoogleGenAI;
  private readonly model: string;

  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.getOrThrow<string>('GEMINI_API_KEY');

    this.model = this.configService.getOrThrow<string>('GEMINI_MODEL');

    this.client = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: Number(this.configService.get('GEMINI_TIMEOUT_MS', '30000')),
      },
    });
  }

  async generateResponse(prompt: string): Promise<string> {
    try {
      const response = await this.client.models.generateContent({
        model: this.model,
        contents: prompt,
      });

      if (!response.text) {
        throw new ServiceUnavailableException(
          'The AI provider returned an empty response',
        );
      }

      return response.text;
    } catch (error: unknown) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }

      this.logger.error(
        'Gemini API request failed',
        error instanceof Error ? error.stack : undefined,
      );

      throw new ServiceUnavailableException(
        'Gemini is temporarily unavailable',
      );
    }
  }
}
