import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

import { AiService } from './ai.service';
import { ChatRequestDto } from './dto/chat-request.dto';

interface AuthenticatedRequest {
  user: {
    userId: string;
    sessionId: string;
    email: string;
  };
}

@Controller('ai')
@UseGuards(AuthGuard('jwt'))
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  async chat(
    @Req() request: AuthenticatedRequest,
    @Body() dto: ChatRequestDto,
  ) {
    return this.aiService.chat(dto, request.user.userId);
  }
}
