import { Module } from '@nestjs/common';

import { AiController } from './ai.controller';
import { AiService } from './ai.service';

import { GeminiAdapter } from './providers/gemini/gemini.adapter';
import { OpenAiAdapter } from './providers/openai/openai.adapter';

import { LlmProviderRegistry } from './registry/llm-provider.registry';

@Module({
  controllers: [AiController],
  providers: [AiService, GeminiAdapter, OpenAiAdapter, LlmProviderRegistry],
})
export class AiModule {}
