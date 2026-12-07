import { Body, Controller, Post } from '@nestjs/common';

import { AiService } from './ai.service';
import { ChatRequestDto } from './dto/chat-request.dto';

@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('chat')
  async chat(@Body() request: ChatRequestDto) {
    return this.aiService.chat(request);
  }
}
