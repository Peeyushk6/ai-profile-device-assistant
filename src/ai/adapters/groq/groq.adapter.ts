import type {
  ChatCompletion,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';

import { ToolCallingProvider } from '../../tools/interfaces/tool-calling-provider.interface';

import {
  AiConversationMessage,
  AiToolDefinition,
  AiToolResponse,
} from '../../tools/interfaces/ai-tool.interface';
import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { RetryExecutor } from '../../../common/resilience/retry/retry-executor.service';
import { LlmProvider } from '../../interfaces/llm-provider.interface';
import { ACCOUNT_ASSISTANT_SYSTEM_PROMPT } from '../../prompts/account-assistant.prompt';

@Injectable()
export class GroqAdapter implements LlmProvider, ToolCallingProvider {
  private readonly logger = new Logger(GroqAdapter.name);

  private readonly client: OpenAI;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly retryExecutor: RetryExecutor,
  ) {
    const apiKey = this.configService.getOrThrow<string>('GROQ_API_KEY');

    this.model = this.configService.getOrThrow<string>('GROQ_MODEL');

    this.timeoutMs = Number(this.configService.get('GROQ_TIMEOUT_MS', '30000'));

    this.client = new OpenAI({
      apiKey,
      baseURL: 'https://api.groq.com/openai/v1',
      timeout: this.timeoutMs,

      // RetryExecutor owns retries for this application.
      // Disable OpenAI SDK retries to avoid nested retry behaviour.
      maxRetries: 0,
    });
  }

  async generateResponse(prompt: string): Promise<string> {
    try {
      const response = await this.retryExecutor.execute<ChatCompletion>(
        () =>
          this.client.chat.completions.create({
            model: this.model,
            messages: [
              {
                role: 'system',
                content: ACCOUNT_ASSISTANT_SYSTEM_PROMPT,
              },
              {
                role: 'user',
                content: prompt,
              },
            ],
            temperature: 0.7,
          }),
        (error) => this.isRetryableError(error),
        this.timeoutMs,
      );

      const content = response.choices[0]?.message?.content;

      if (typeof content !== 'string' || !content.trim()) {
        throw new BadGatewayException(
          'The AI provider returned an empty response',
        );
      }

      return content;
    } catch (error: unknown) {
      // Keep your existing error-handling implementation here.
      throw error;
    }
  }

  private isRetryableError(error: unknown): boolean {
    const status = this.getProviderStatus(error);

    // Do not blindly retry 429: it can mean exhausted quota.
    return [500, 502, 503].includes(status ?? 0);
  }

  private getProviderStatus(error: unknown): number | undefined {
    if (typeof error === 'object' && error !== null && 'status' in error) {
      const status = (error as { status?: unknown }).status;

      if (typeof status === 'number') {
        return status;
      }
    }

    return undefined;
  }

  async generateWithTools(
    messages: AiConversationMessage[],
    tools: AiToolDefinition[],
  ): Promise<AiToolResponse> {
    const groqMessages: ChatCompletionMessageParam[] = messages.map(
      (message) => {
        switch (message.role) {
          case 'system':
            return {
              role: 'system',
              content: message.content ?? '',
            };

          case 'user':
            return {
              role: 'user',
              content: message.content ?? '',
            };

          case 'assistant':
            return {
              role: 'assistant',
              content: message.content,
              ...(message.toolCalls?.length
                ? {
                    tool_calls: message.toolCalls.map((call) => ({
                      id: call.id,
                      type: 'function' as const,
                      function: {
                        name: call.name,
                        arguments: call.arguments,
                      },
                    })),
                  }
                : {}),
            };

          case 'tool':
            if (!message.toolCallId) {
              throw new Error('Tool response is missing toolCallId');
            }

            return {
              role: 'tool',
              tool_call_id: message.toolCallId,
              content: message.content ?? '',
            };
        }
      },
    );

    const groqTools: ChatCompletionTool[] = tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));

    try {
      const response = await this.retryExecutor.execute<ChatCompletion>(
        () =>
          this.client.chat.completions.create({
            model: this.model,
            messages: groqMessages,
            tools: groqTools,
            tool_choice: 'auto',
            temperature: 0.2,
          }),
        (error) => this.isRetryableError(error),
        this.timeoutMs,
      );

      const assistantMessage = response.choices[0]?.message;

      if (!assistantMessage) {
        throw new BadGatewayException(
          'The AI provider returned an invalid response',
        );
      }

      return {
        content: assistantMessage.content,
        toolCalls: (assistantMessage.tool_calls ?? [])
          .filter((call) => call.type === 'function')
          .map((call) => ({
            id: call.id,
            name: call.function.name,
            arguments: call.function.arguments,
          })),
      };
    } catch (error: unknown) {
      if (error instanceof BadGatewayException) {
        throw error;
      }

      const status = this.getProviderStatus(error);

      this.logger.error(
        `Groq tool-calling request failed. Upstream status: ${status ?? 'unknown'}`,
        error instanceof Error ? error.stack : undefined,
      );

      if (status === 429 || status === 503) {
        throw new ServiceUnavailableException(
          'The AI provider is temporarily unavailable or rate limited',
        );
      }

      throw new BadGatewayException(
        'The AI provider tool-calling request failed',
      );
    }
  }
}
