import { randomUUID } from 'node:crypto';
import { BadGatewayException, Injectable, Logger } from '@nestjs/common';

import { ChatRequestDto } from './dto/chat-request.dto';
import { LlmProviderRegistry } from './registry/llm-provider.registry';

import { ToolCallingProvider } from './tools/interfaces/tool-calling-provider.interface';

import {
  AiConversationMessage,
  AiToolContext,
  AiToolResponse,
} from './tools/interfaces/ai-tool.interface';

import { ToolRegistryService } from './tools/tool-registry.service';

import { ACCOUNT_ASSISTANT_SYSTEM_PROMPT } from './prompts/account-assistant.prompt';
import {
  aiLog,
  describeToolResult,
  elapsedMs,
  preview,
  startTimer,
  userRef,
} from './debug/ai-debug';

import {
  AiChatData,
  AiChatResponse,
} from './interfaces/ai-chat-response.interface';

const MAX_TOOL_ROUNDS = 5;

const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : 'UnknownError';

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly providerRegistry: LlmProviderRegistry,
    private readonly toolRegistry: ToolRegistryService,
  ) {}

  async chat(request: ChatRequestDto, userId: string): Promise<AiChatResponse> {
    const requestId = randomUUID();
    const startedAt = startTimer();
    const log = (title: string, lines?: string[]) =>
      aiLog(this.logger, requestId, title, lines);

    log('REQUEST  POST /ai/chat', [
      `provider: ${request.provider}`,
      `user: ${userRef(userId)}`,
      `message: ${preview(request.message, 120)}`,
    ]);

    const provider = this.providerRegistry.getProvider(request.provider);

    log(`PROVIDER  ${request.provider} → ${provider.constructor.name}`, [
      `supports tool calling: ${'generateWithTools' in provider ? 'yes' : 'no'}`,
    ]);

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

    const finish = (
      rounds: number,
      status: 'success' | 'failure',
      reason: string,
    ) =>
      log(`AGENT LOOP done ${status === 'success' ? '✓' : '✗'} ${reason}`, [
        `rounds used: ${rounds}`,
        `duration: ${elapsedMs(startedAt)}ms`,
        `tools succeeded: ${[...toolsExecuted].join(', ') || 'none'}`,
        `tools failed: ${[...toolsFailed].join(', ') || 'none'}`,
      ]);

    log('AGENT LOOP start', [
      `max rounds: ${MAX_TOOL_ROUNDS}`,
      `tools offered to model: ${tools.map((tool) => tool.name).join(', ')}`,
      'history: system prompt + user message',
    ]);

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const iteration = round + 1;
      let result: AiToolResponse;

      try {
        result = await toolProvider.generateWithTools(messages, tools, {
          requestId,
          iteration,
        });
      } catch (error: unknown) {
        log(`ROUND ${iteration} ✗ LLM request failed`, [
          `reason: ${errorName(error)}`,
        ]);
        finish(iteration, 'failure', 'llm_request_failed');

        throw error;
      }

      // The model has returned its final answer.
      if (result.toolCalls.length === 0) {
        if (!result.content?.trim()) {
          finish(iteration, 'failure', 'empty_final_answer');

          throw new BadGatewayException(
            'The AI provider returned an empty response',
          );
        }

        const answer = result.content.trim();

        log(`FINAL ANSWER ✓ from ROUND ${iteration}`, [
          `length: ${answer.length} chars`,
          `text: ${preview(answer, 200)}`,
        ]);
        finish(iteration, 'success', 'final answer');

        return {
          provider: request.provider,
          answer,
          data,
          metadata: {
            toolsExecuted: [...toolsExecuted],
            toolsFailed: [...toolsFailed],
          },
        };
      }

      log(
        `ROUND ${iteration} · MODEL REQUESTED ${result.toolCalls.length} tool call(s)`,
        [
          'read from: choices[0].message.tool_calls[] → id, function.name, function.arguments (JSON string)',
          ...result.toolCalls.map(
            (call, index) =>
              `${index + 1}. ${call.name} · id: ${call.id} · args: ${preview(call.arguments, 120)}`,
          ),
        ],
      );

      // Preserve the assistant's tool calls in conversation history.
      messages.push({
        role: 'assistant',
        content: result.content,
        toolCalls: result.toolCalls,
      });

      for (const toolCall of result.toolCalls) {
        let toolResult: unknown;
        const toolStartedAt = startTimer();

        log(`TOOL ${toolCall.name} ▶ started`, [
          `call id: ${toolCall.id}`,
          `execute(${toolCall.name}, args: ${preview(toolCall.arguments, 120)}, user: ${userRef(userId)})`,
        ]);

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

          log(`TOOL ${toolCall.name} ✓ ${elapsedMs(toolStartedAt)}ms`, [
            `result: ${describeToolResult(toolResult)}`,
          ]);
        } catch (error: unknown) {
          toolsFailed.add(toolCall.name);

          this.logger.warn(`AI tool execution failed: ${toolCall.name}`);

          log(`TOOL ${toolCall.name} ✗ ${elapsedMs(toolStartedAt)}ms`, [
            `reason: ${errorName(error)}`,
            'sent to model instead: generic error message',
          ]);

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

      log(`ROUND ${iteration} · HISTORY UPDATED`, [
        `appended: assistant tool_calls + ${result.toolCalls.length} tool message(s)`,
        `history now: ${messages.length} messages`,
        iteration < MAX_TOOL_ROUNDS
          ? `next: sent back to GROQ in ROUND ${iteration + 1}`
          : '⚠ round limit reached: these results are NOT sent to GROQ',
      ]);
    }

    finish(MAX_TOOL_ROUNDS, 'failure', 'max_rounds_reached');

    throw new BadGatewayException(
      'The AI assistant exceeded the maximum tool execution rounds',
    );
  }
}
