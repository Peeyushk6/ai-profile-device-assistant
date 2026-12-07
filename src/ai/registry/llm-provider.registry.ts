import { Injectable, BadRequestException } from '@nestjs/common';

import { LlmProvider } from '../interfaces/llm-provider.interface';
import { LlmProviderType } from '../enums/llm-provider.enum';

import { GeminiAdapter } from '../providers/gemini/gemini.adapter';
import { OpenAiAdapter } from '../providers/openai/openai.adapter';

@Injectable()
export class LlmProviderRegistry {
  private readonly providers: ReadonlyMap<LlmProviderType, LlmProvider>;

  constructor(
    private readonly geminiAdapter: GeminiAdapter,
    private readonly openAiAdapter: OpenAiAdapter,
  ) {
    this.providers = new Map([
      [LlmProviderType.GEMINI, this.geminiAdapter],
      [LlmProviderType.OPENAI, this.openAiAdapter],
    ]) as ReadonlyMap<LlmProviderType, LlmProvider>;
  }

  getProvider(providerType: LlmProviderType): LlmProvider {
    const provider = this.providers.get(providerType);

    if (!provider) {
      throw new BadRequestException(
        `Unsupported LLM provider: ${providerType}`,
      );
    }

    return provider;
  }
}
