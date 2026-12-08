export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiToolContext {
  userId: string;
}

export interface AiTool {
  definition: AiToolDefinition;

  execute(
    arguments_: Record<string, unknown>,
    context: AiToolContext,
  ): Promise<unknown>;
}

export interface AiToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface AiToolResponse {
  content: string | null;
  toolCalls: AiToolCall[];
}

export interface AiConversationMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  toolCallId?: string;
  toolCalls?: AiToolCall[];
}
