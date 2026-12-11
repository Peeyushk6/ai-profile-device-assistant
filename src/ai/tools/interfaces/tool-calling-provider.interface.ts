import {
  AiConversationMessage,
  AiToolDefinition,
  AiToolResponse,
} from './ai-tool.interface';

export interface AiTrace {
  requestId: string;
  iteration: number;
}

export interface AiToolCallOptions {
  // 'none' forbids tool calls for this request (used for the forced final answer).
  toolChoice?: 'auto' | 'none';
}

export interface ToolCallingProvider {
  generateWithTools(
    messages: AiConversationMessage[],
    tools: AiToolDefinition[],
    trace?: AiTrace,
    options?: AiToolCallOptions,
  ): Promise<AiToolResponse>;
}
