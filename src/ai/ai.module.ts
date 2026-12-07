import { Module } from '@nestjs/common';

import { AiController } from './ai.controller';
import { AiService } from './ai.service';

import { GeminiAdapter } from './adapters/gemini/gemini.adapter';
import { OpenAiAdapter } from './adapters/openai/openai.adapter';
import { GroqAdapter } from './adapters/groq/groq.adapter';

import { LlmProviderRegistry } from './registry/llm-provider.registry';

@Module({
  controllers: [AiController],
  providers: [
    AiService,
    LlmProviderRegistry,
    GeminiAdapter,
    OpenAiAdapter,
    GroqAdapter,
  ],
  exports: [AiService],
})
export class AiModule {}
