import { LlmProviderType } from '../enums/llm-provider.enum';

export interface ProfileSummary {
  name: string;
  profileType: string;
  avatar: string | null;
}

export interface DeviceSummary {
  deviceName: string;
  deviceType: string;
  platform: string | null;
  lastSeenAt: Date | string | null;
}

export interface AiChatData {
  profiles?: ProfileSummary[];
  devices?: DeviceSummary[];
}

export interface AiChatMetadata {
  toolsExecuted: string[];
  toolsFailed: string[];
}

export interface AiChatResponse {
  provider: LlmProviderType;
  answer: string;
  data: AiChatData;
  metadata: AiChatMetadata;
}
