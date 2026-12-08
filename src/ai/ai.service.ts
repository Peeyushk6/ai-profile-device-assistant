import { BadGatewayException, Injectable, Logger } from '@nestjs/common';

import { ChatRequestDto } from './dto/chat-request.dto';
import { LlmProviderRegistry } from './registry/llm-provider.registry';

import { ToolCallingProvider } from './tools/interfaces/tool-calling-provider.interface';

import {
  AiConversationMessage,
  AiToolContext,
} from './tools/interfaces/ai-tool.interface';

import { ToolRegistryService } from './tools/tool-registry.service';

import { ACCOUNT_ASSISTANT_SYSTEM_PROMPT } from './prompts/account-assistant.prompt';

import {
  AiChatData,
  AiChatResponse,
} from './interfaces/ai-chat-response.interface';

const MAX_TOOL_ROUNDS = 5;

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly providerRegistry: LlmProviderRegistry,
    private readonly toolRegistry: ToolRegistryService,
  ) {}

  async chat(request: ChatRequestDto, userId: string): Promise<AiChatResponse> {
    const provider = this.providerRegistry.getProvider(request.provider);

    if (!('generateWithTools' in provider)) {
      throw new BadGatewayException(
        'The selected provider does not support tool calling yet',
      );
    }

    const toolProvider = provider as typeof provider & ToolCallingProvider;

    const context: AiToolContext = { userId };

    const messages: AiConversationMessage[] = [
      {
        role: 'system',
        content: ACCOUNT_ASSISTANT_SYSTEM_PROMPT,
      },
      {
        role: 'user',
        content: request.message,
      },
    ];

    const tools = this.toolRegistry.getDefinitions();

    const data: AiChatData = {};
    const toolsExecuted = new Set<string>();
    const toolsFailed = new Set<string>();

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const result = await toolProvider.generateWithTools(messages, tools);

      // The model has returned its final answer.
      if (result.toolCalls.length === 0) {
        if (!result.content?.trim()) {
          throw new BadGatewayException(
            'The AI provider returned an empty response',
          );
        }

        return {
          provider: request.provider,
          answer: result.content.trim(),
          data,
          metadata: {
            toolsExecuted: [...toolsExecuted],
            toolsFailed: [...toolsFailed],
          },
        };
      }

      // Preserve the assistant's tool calls in conversation history.
      messages.push({
        role: 'assistant',
        content: result.content,
        toolCalls: result.toolCalls,
      });

      for (const toolCall of result.toolCalls) {
        let toolResult: unknown;

        try {
          const parsedArguments: unknown = JSON.parse(toolCall.arguments);

          if (
            typeof parsedArguments !== 'object' ||
            parsedArguments === null ||
            Array.isArray(parsedArguments)
          ) {
            throw new Error('Tool arguments must be a JSON object');
          }

          toolResult = await this.toolRegistry.execute(
            toolCall.name,
            parsedArguments as Record<string, unknown>,
            context,
          );

          toolsExecuted.add(toolCall.name);

          // Preserve structured results independently of the LLM.
          switch (toolCall.name) {
            case 'getMyProfiles':
              data.profiles = toolResult as AiChatData['profiles'];
              break;

            case 'getMyDevices':
              data.devices = toolResult as AiChatData['devices'];
              break;
          }
        } catch (error: unknown) {
          toolsFailed.add(toolCall.name);

          this.logger.warn(`AI tool execution failed: ${toolCall.name}`);

          toolResult = {
            error: 'The requested operation could not be completed.',
          };
        }

        // Send the tool result back to the model.
        messages.push({
          role: 'tool',
          toolCallId: toolCall.id,
          content: JSON.stringify(toolResult),
        });
      }
    }

    throw new BadGatewayException(
      'The AI assistant exceeded the maximum tool execution rounds',
    );
  }
}
