import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import { AiTool, AiToolContext } from './interfaces/ai-tool.interface';

import { AccountToolsService } from './account-tools.service';

@Injectable()
export class ToolRegistryService {
  private readonly logger = new Logger(ToolRegistryService.name);

  private readonly tools: Map<string, AiTool>;

  constructor(accountToolsService: AccountToolsService) {
    this.tools = new Map(
      accountToolsService.tools.map((tool) => [tool.definition.name, tool]),
    );
  }

  getDefinitions() {
    return Array.from(this.tools.values()).map((tool) => tool.definition);
  }

  async execute(
    name: string,
    arguments_: Record<string, unknown>,
    context: AiToolContext,
  ): Promise<unknown> {
    const tool = this.tools.get(name);

    if (!tool) {
      throw new BadRequestException(`Unsupported AI tool: ${name}`);
    }

    this.logger.log(`Executing AI tool: ${name}`);

    return tool.execute(arguments_, context);
  }
}
