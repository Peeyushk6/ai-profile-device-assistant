import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { LlmProviderType } from '../enums/llm-provider.enum';

export class ChatRequestDto {
  @IsEnum(LlmProviderType)
  provider: LlmProviderType;

  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  message: string;
}
