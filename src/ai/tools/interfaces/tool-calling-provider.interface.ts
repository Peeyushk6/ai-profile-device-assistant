import {
  AiConversationMessage,
  AiToolDefinition,
  AiToolResponse,
} from './ai-tool.interface';

export interface ToolCallingProvider {
  generateWithTools(
    messages: AiConversationMessage[],
    tools: AiToolDefinition[],
  ): Promise<AiToolResponse>;
}
