import { Injectable, NotImplementedException } from '@nestjs/common';

import { LlmProvider } from '../../interfaces/llm-provider.interface';

@Injectable()
export class OpenAiAdapter implements LlmProvider {
  async generateResponse(prompt: string): Promise<string> {
    void prompt;
    throw new NotImplementedException(
      'OpenAI integration is not configured yet',
    );
  }
}
