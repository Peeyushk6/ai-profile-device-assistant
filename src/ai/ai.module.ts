import { Module } from '@nestjs/common';

import { AiController } from './ai.controller';
import { AiService } from './ai.service';

import { GeminiAdapter } from './adapters/gemini/gemini.adapter';
import { OpenAiAdapter } from './adapters/openai/openai.adapter';
import { GroqAdapter } from './adapters/groq/groq.adapter';

import { LlmProviderRegistry } from './registry/llm-provider.registry';

import { ProfilesModule } from '../profiles/profiles.module';
import { DevicesModule } from '../devices/devices.module';

import { AccountToolsService } from './tools/account-tools.service';
import { ToolRegistryService } from './tools/tool-registry.service';

@Module({
  imports: [ProfilesModule, DevicesModule],
  controllers: [AiController],
  providers: [
    AiService,
    LlmProviderRegistry,
    GeminiAdapter,
    OpenAiAdapter,
    GroqAdapter,
    AccountToolsService,
    ToolRegistryService,
  ],
  exports: [AiService],
})
export class AiModule {}
