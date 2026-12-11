import Groq, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
} from 'groq-sdk';

import {
  AiToolCallOptions,
  AiTrace,
  ToolCallingProvider,
} from '../../tools/interfaces/tool-calling-provider.interface';

import {
  AiConversationMessage,
  AiFinishReason,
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

type ChatCompletion = Groq.Chat.ChatCompletion;
type ChatCompletionMessageParam = Groq.Chat.ChatCompletionMessageParam;
type ChatCompletionTool = Groq.Chat.ChatCompletionTool;

// Maps Groq's finish_reason to our provider-independent value.
// 'function_call' is deprecated and not used by our tool definitions, so it is 'unknown'.
const mapFinishReason = (reason: string | null | undefined): AiFinishReason => {
  switch (reason) {
    case 'stop':
    case 'tool_calls':
    case 'length':
    case 'content_filter':
      return reason;

    default:
      return 'unknown';
  }
};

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

  private readonly client: Groq;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly retryExecutor: RetryExecutor,
  ) {
    const apiKey = this.configService.getOrThrow<string>('GROQ_API_KEY');

    this.model = this.configService.getOrThrow<string>('GROQ_MODEL');

    this.timeoutMs = Number(this.configService.get('GROQ_TIMEOUT_MS', '30000'));

    this.client = new Groq({
      apiKey,
      timeout: this.timeoutMs,

      // RetryExecutor owns retries for this application.
      // Disable Groq SDK retries to avoid nested retry behaviour.
      maxRetries: 0,
    });
  }

  async generateResponse(prompt: string): Promise<string> {
    let response: ChatCompletion;

    try {
      response = await this.retryExecutor.execute<ChatCompletion>(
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
    } catch (error: unknown) {
      throw this.mapProviderError(error);
    }

    const choice = response.choices?.[0];

    if (choice && this.isIncompleteFinish(choice.finish_reason)) {
      throw new BadGatewayException(
        'The AI provider returned an incomplete response',
      );
    }

    const content = choice?.message?.content;

    if (typeof content !== 'string' || !content.trim()) {
      throw new BadGatewayException(
        'The AI provider returned an empty response',
      );
    }

    return content;
  }

  private isIncompleteFinish(reason: string | null | undefined): boolean {
    const mapped = mapFinishReason(reason);

    return mapped === 'length' || mapped === 'content_filter';
  }

  private isRetryableError(error: unknown): boolean {
    // A timeout already consumed the attempt timeout, so retrying cannot fit in the deadline.
    if (error instanceof APIConnectionTimeoutError) {
      return false;
    }

    // Network failures (DNS, reset, refused) are transient.
    if (error instanceof APIConnectionError) {
      return true;
    }

    // Do not blindly retry 429: it can mean exhausted quota.
    const status = this.getProviderStatus(error);

    return [500, 502, 503].includes(status ?? 0);
  }

  private getProviderStatus(error: unknown): number | undefined {
    if (error instanceof APIError && typeof error.status === 'number') {
      return error.status;
    }

    return undefined;
  }

  // One place for upstream error mapping, so generateResponse and generateWithTools behave the same.
  private mapProviderError(error: unknown): Error {
    if (
      error instanceof BadGatewayException ||
      error instanceof ServiceUnavailableException
    ) {
      return error;
    }

    const status = this.getProviderStatus(error);

    this.logger.error(
      `Groq request failed. Upstream status: ${status ?? 'network/timeout'}`,
      error instanceof Error ? error.stack : undefined,
    );

    if (status === 429) {
      // Retry-After is logged for diagnosis only. RetryExecutor does not honour it.
      const retryAfter =
        error instanceof APIError ? error.headers?.get('retry-after') : null;

      this.logger.warn(
        `Groq rate limit hit. Retry-After: ${retryAfter ?? 'not sent'}`,
      );
    }

    if (
      status === 429 ||
      status === 503 ||
      error instanceof APIConnectionError
    ) {
      return new ServiceUnavailableException(
        'The AI provider is temporarily unavailable or rate limited',
      );
    }

    return new BadGatewayException('The AI provider request failed');
  }

  async generateWithTools(
    messages: AiConversationMessage[],
    tools: AiToolDefinition[],
    trace?: AiTrace,
    options?: AiToolCallOptions,
  ): Promise<AiToolResponse> {
    const toolChoice = options?.toolChoice ?? 'auto';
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
        `tool_choice: ${toolChoice} · temperature: 0.2`,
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
      tool_choice: toolChoice,
      temperature: 0.2,
    };

    printPayload(
      trace?.requestId,
      `${iterationTitle} → GROQ  FULL MESSAGES SENT`,
      [
        `model: ${this.model} · tool_choice: ${toolChoice} · temperature: 0.2`,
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

      const choice = response.choices?.[0];
      const assistantMessage = choice?.message;

      if (!choice || !assistantMessage) {
        this.logger.error('Groq response has no choices[0].message');

        throw new BadGatewayException(
          'The AI provider returned an invalid response',
        );
      }

      const invalidToolCall = (assistantMessage.tool_calls ?? []).find(
        (call) => !call.id || !call.function?.name,
      );

      if (invalidToolCall) {
        this.logger.error(
          'Groq response contained a tool call without id or name',
        );

        throw new BadGatewayException(
          'The AI provider returned an invalid tool call',
        );
      }

      printPayload(
        trace?.requestId,
        `${iterationTitle} ← GROQ  FULL RESPONSE`,
        [
          `finish: ${choice.finish_reason ?? 'unknown'}`,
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
        `${iterationTitle} ← GROQ  finish=${choice.finish_reason ?? 'unknown'} · ${elapsedMs(startedAt)}ms`,
        [
          `response id: ${response.id}`,
          `tokens in/out: ${response.usage?.prompt_tokens ?? '?'}/${response.usage?.completion_tokens ?? '?'}`,
          `raw tool calls: ${toolCalls.length} · text: ${preview(assistantMessage.content)}`,
        ],
      );

      return {
        content: assistantMessage.content,
        toolCalls,
        finishReason: mapFinishReason(choice.finish_reason),
      };
    } catch (error: unknown) {
      throw this.mapProviderError(error);
    }
  }
}
