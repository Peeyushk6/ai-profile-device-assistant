import {
  AiConversationMessage,
  AiToolDefinition,
  AiToolResponse,
} from './ai-tool.interface';

export interface AiTrace {
  requestId: string;
  iteration: number;
}

export interface ToolCallingProvider {
  generateWithTools(
    messages: AiConversationMessage[],
    tools: AiToolDefinition[],
    trace?: AiTrace,
  ): Promise<AiToolResponse>;
}
