import { BadGatewayException } from '@nestjs/common';

import { AiService } from './ai.service';
import { ChatRequestDto } from './dto/chat-request.dto';
import { LlmProviderRegistry } from './registry/llm-provider.registry';
import { ToolRegistryService } from './tools/tool-registry.service';
import {
  AiConversationMessage,
  AiToolResponse,
} from './tools/interfaces/ai-tool.interface';

const toolCallResponse = (
  calls: { id: string; name: string; arguments?: string }[],
): AiToolResponse => ({
  content: null,
  toolCalls: calls.map((call) => ({
    id: call.id,
    name: call.name,
    arguments: call.arguments ?? '{}',
  })),
  finishReason: 'tool_calls',
});

const finalAnswer = (text: string): AiToolResponse => ({
  content: text,
  toolCalls: [],
  finishReason: 'stop',
});

describe('AiService agent loop', () => {
  let generateWithTools: jest.Mock;
  let execute: jest.Mock;
  let service: AiService;
  // Snapshot of the history and tool choice that each LLM call received.
  let calls: { messages: AiConversationMessage[]; toolChoice?: string }[];

  const request = {
    provider: 'groq',
    message: 'Show my profiles',
  } as ChatRequestDto;

  const queueResponses = (...responses: AiToolResponse[]) => {
    generateWithTools.mockImplementation(
      async (messages, _tools, _trace, options) => {
        calls.push({
          messages: [...messages],
          toolChoice: options?.toolChoice,
        });
        return responses[Math.min(calls.length - 1, responses.length - 1)];
      },
    );
  };

  beforeEach(() => {
    calls = [];
    generateWithTools = jest.fn();
    execute = jest.fn().mockResolvedValue([{ id: 'p1', name: 'Main' }]);

    const providerRegistry = {
      getProvider: jest.fn().mockReturnValue({ generateWithTools }),
    } as unknown as LlmProviderRegistry;

    const toolRegistry = {
      getDefinitions: jest.fn().mockReturnValue([
        { name: 'getMyProfiles', description: 'profiles', parameters: {} },
        { name: 'getMyDevices', description: 'devices', parameters: {} },
      ]),
      execute,
    } as unknown as ToolRegistryService;

    service = new AiService(providerRegistry, toolRegistry);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends tools on each tool round and disables tools on the final call', async () => {
    // Five tool rounds, then the forced final call returns an answer.
    const toolRounds = Array.from({ length: 5 }, (_, index) =>
      toolCallResponse([{ id: `call-${index + 1}`, name: 'getMyProfiles' }]),
    );
    queueResponses(...toolRounds, finalAnswer('You have one profile.'));

    const response = await service.chat(request, 'user-1');

    expect(response.answer).toBe('You have one profile.');
    expect(generateWithTools).toHaveBeenCalledTimes(6);
    expect(execute).toHaveBeenCalledTimes(5);
    expect(calls.slice(0, 5).every((call) => call.toolChoice === 'auto')).toBe(
      true,
    );
    expect(calls[5].toolChoice).toBe('none');

    // The result of the last permitted tool round must reach the model.
    expect(calls[5].messages[calls[5].messages.length - 1]).toMatchObject({
      role: 'tool',
      toolCallId: 'call-5',
    });
  });

  it('returns the model final answer after a single tool execution', async () => {
    queueResponses(
      toolCallResponse([{ id: 'call-1', name: 'getMyProfiles' }]),
      finalAnswer('  You have one profile.  '),
    );

    const response = await service.chat(request, 'user-1');

    expect(response.answer).toBe('You have one profile.');
    expect(response.metadata.toolsExecuted).toEqual(['getMyProfiles']);
    expect(response.metadata.toolsFailed).toEqual([]);
    expect(generateWithTools).toHaveBeenCalledTimes(2);
  });

  it('fails after the maximum calls and never executes a tool requested after tools are disabled', async () => {
    queueResponses(toolCallResponse([{ id: 'loop', name: 'getMyDevices' }]));

    await expect(service.chat(request, 'user-1')).rejects.toBeInstanceOf(
      BadGatewayException,
    );

    expect(generateWithTools).toHaveBeenCalledTimes(6);
    expect(calls[5].toolChoice).toBe('none');
    // Five permitted rounds execute; the sixth call's tool request is ignored.
    expect(execute).toHaveBeenCalledTimes(5);
  });

  it('reports an incomplete response for finish_reason length without executing tools', async () => {
    queueResponses({
      content: null,
      toolCalls: [{ id: 'call-1', name: 'getMyProfiles', arguments: '{}' }],
      finishReason: 'length',
    });

    await expect(service.chat(request, 'user-1')).rejects.toThrow(
      'The AI provider returned an incomplete response',
    );

    expect(generateWithTools).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
  });

  it('executes multiple tool calls in order and appends one tool message per call', async () => {
    queueResponses(
      toolCallResponse([
        { id: 'call-a', name: 'getMyProfiles' },
        { id: 'call-b', name: 'getMyDevices' },
      ]),
      finalAnswer('Done.'),
    );

    await service.chat(request, 'user-1');

    expect(execute.mock.calls.map((call) => call[0])).toEqual([
      'getMyProfiles',
      'getMyDevices',
    ]);

    const toolMessages = calls[1].messages.filter(
      (message) => message.role === 'tool',
    );
    expect(toolMessages.map((message) => message.toolCallId)).toEqual([
      'call-a',
      'call-b',
    ]);
  });

  it('sends a generic error to the model when a tool fails and keeps the loop going', async () => {
    execute.mockRejectedValueOnce(new Error('database down'));
    queueResponses(
      toolCallResponse([{ id: 'call-1', name: 'getMyProfiles' }]),
      finalAnswer('I could not load your profiles.'),
    );

    const response = await service.chat(request, 'user-1');

    expect(response.answer).toBe('I could not load your profiles.');
    expect(response.metadata.toolsFailed).toEqual(['getMyProfiles']);

    const toolMessage = calls[1].messages.find(
      (message) => message.role === 'tool',
    );
    expect(toolMessage?.content).toBe(
      JSON.stringify({
        error: 'The requested operation could not be completed.',
      }),
    );
  });

  it('stops with a deadline error when the agent budget is exhausted between rounds', async () => {
    // Controlled clock: the first tool round takes longer than the 60s budget.
    let nowNs = BigInt(0);
    jest.spyOn(process.hrtime, 'bigint').mockImplementation(() => nowNs);

    generateWithTools.mockImplementation(async () => {
      nowNs += BigInt(61_000) * BigInt(1_000_000);
      return toolCallResponse([{ id: 'call-1', name: 'getMyProfiles' }]);
    });

    await expect(service.chat(request, 'user-1')).rejects.toThrow(
      'The AI assistant exceeded its time budget',
    );

    expect(generateWithTools).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
