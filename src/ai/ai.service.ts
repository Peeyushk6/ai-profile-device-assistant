import { Injectable } from '@nestjs/common';

import { ChatRequestDto } from './dto/chat-request.dto';
import { LlmProviderRegistry } from './registry/llm-provider.registry';

@Injectable()
export class AiService {
  constructor(private readonly providerRegistry: LlmProviderRegistry) {}

  async chat(request: ChatRequestDto) {
    const provider = this.providerRegistry.getProvider(request.provider);

    const answer = await provider.generateResponse(request.message);

    return {
      provider: request.provider,
      answer,
    };
  }
}
