import { Injectable } from '@nestjs/common';

import { LlmProvider } from '../interfaces/llm-provider.interface';
import { LlmProviderType } from '../enums/llm-provider.enum';

import { GeminiAdapter } from '../adapters/gemini/gemini.adapter';
import { OpenAiAdapter } from '../adapters/openai/openai.adapter';
import { GroqAdapter } from '../adapters/groq/groq.adapter';

@Injectable()
export class LlmProviderRegistry {
  private readonly providers: Map<LlmProviderType, LlmProvider>;

  constructor(
    private readonly geminiAdapter: GeminiAdapter,
    private readonly openAiAdapter: OpenAiAdapter,
    private readonly groqAdapter: GroqAdapter,
  ) {
    this.providers = new Map<LlmProviderType, LlmProvider>([
      [LlmProviderType.GEMINI, this.geminiAdapter],
      [LlmProviderType.OPENAI, this.openAiAdapter],
      [LlmProviderType.GROQ, this.groqAdapter],
    ]);
  }

  getProvider(providerType: LlmProviderType): LlmProvider {
    const provider = this.providers.get(providerType);

    if (!provider) {
      throw new Error(`Unsupported LLM provider: ${providerType}`);
    }

    return provider;
  }
}
