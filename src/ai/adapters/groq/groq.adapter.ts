import type {
  ChatCompletion,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';

import {
  AiTrace,
  ToolCallingProvider,
} from '../../tools/interfaces/tool-calling-provider.interface';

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
import {
  aiLog,
  printPayload,
  elapsedMs,
  preview,
  startTimer,
} from '../../debug/ai-debug';

// Shows what is actually sent to Groq for one message, without the full system prompt.
const describeWireMessage = (message: ChatCompletionMessageParam): string => {
  const text = typeof message.content === 'string' ? message.content : '';

  switch (message.role) {
    case 'system':
      return `system     ${text.length} chars (prompt, not shown)`;

    case 'user':
      return `user       ${preview(text)}`;

    case 'assistant': {
      const calls = (message.tool_calls ?? []).map((call) =>
        call.type === 'function'
          ? `${call.function.name}(${call.id})`
          : call.type,
      );

      return calls.length
        ? `assistant  tool_calls: ${calls.join(', ')}`
        : `assistant  ${preview(text)}`;
    }

    case 'tool':
      return `tool       ${message.tool_call_id} → ${text.length} chars`;
  }
};

const indent = (text: string): string[] =>
  text.split('\n').map((line) => `    ${line}`);

// Full text of one wire message, for the FULL MESSAGES SENT block.
const formatWireMessageFull = (
  message: ChatCompletionMessageParam,
  index: number,
): string[] => {
  const header = `[${index + 1}] ${message.role}`;

  switch (message.role) {
    case 'tool':
      return [
        `${header} for ${message.tool_call_id}`,
        ...indent(String(message.content ?? '')),
      ];

    case 'assistant':
      return [
        header,
        ...(message.content ? indent(String(message.content)) : []),
        ...(message.tool_calls ?? []).flatMap((call) =>
          call.type === 'function'
            ? [
                `  [tool_call] ${call.function.name}(${call.id})`,
                ...indent(`arguments: ${call.function.arguments}`),
              ]
            : [],
        ),
      ];

    default:
      return [header, ...indent(String(message.content ?? ''))];
  }
};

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
    trace?: AiTrace,
  ): Promise<AiToolResponse> {
    const iterationTitle = `ROUND ${trace?.iteration ?? '?'}`;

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

    const startedAt = startTimer();

    aiLog(
      this.logger,
      trace?.requestId,
      `${iterationTitle} → GROQ  ${this.model}`,
      [
        `tools offered: ${tools.map((tool) => tool.name).join(', ')}`,
        `tool_choice: auto · temperature: 0.2`,
        `messages sent (${groqMessages.length}):`,
        ...groqMessages.map(
          (message, index) => `${index + 1}. ${describeWireMessage(message)}`,
        ),
      ],
    );

    const requestBody = {
      model: this.model,
      messages: groqMessages,
      tools: groqTools,
      tool_choice: 'auto' as const,
      temperature: 0.2,
    };

    printPayload(
      trace?.requestId,
      `${iterationTitle} → GROQ  FULL MESSAGES SENT`,
      [
        `model: ${this.model} · tool_choice: auto · temperature: 0.2`,
        `tools: ${tools.map((tool) => tool.name).join(', ') || '(none)'}`,
        ...groqMessages.flatMap((message, index) =>
          formatWireMessageFull(message, index),
        ),
      ],
    );

    try {
      const response = await this.retryExecutor.execute<ChatCompletion>(
        () => this.client.chat.completions.create(requestBody),
        (error) => this.isRetryableError(error),
        this.timeoutMs,
      );

      const assistantMessage = response.choices[0]?.message;

      if (!assistantMessage) {
        throw new BadGatewayException(
          'The AI provider returned an invalid response',
        );
      }

      printPayload(
        trace?.requestId,
        `${iterationTitle} ← GROQ  FULL RESPONSE`,
        [
          `finish: ${response.choices[0]?.finish_reason ?? 'unknown'}`,
          '[content]',
          ...indent(
            assistantMessage.content ?? '(none: model requested tools)',
          ),
          ...(assistantMessage.tool_calls ?? []).flatMap((call) =>
            call.type === 'function'
              ? [
                  `[tool_call] ${call.function.name}(${call.id})`,
                  ...indent(`arguments: ${call.function.arguments}`),
                ]
              : [],
          ),
        ],
      );

      const toolCalls = (assistantMessage.tool_calls ?? [])
        .filter((call) => call.type === 'function')
        .map((call) => ({
          id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        }));

      aiLog(
        this.logger,
        trace?.requestId,
        `${iterationTitle} ← GROQ  finish=${response.choices[0]?.finish_reason ?? 'unknown'} · ${elapsedMs(startedAt)}ms`,
        [
          `response id: ${response.id}`,
          `tokens in/out: ${response.usage?.prompt_tokens ?? '?'}/${response.usage?.completion_tokens ?? '?'}`,
          `raw tool calls: ${toolCalls.length} · text: ${preview(assistantMessage.content)}`,
        ],
      );

      return {
        content: assistantMessage.content,
        toolCalls,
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
