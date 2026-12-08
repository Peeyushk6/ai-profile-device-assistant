import { Injectable } from '@nestjs/common';

import { ProfilesService } from '../../profiles/profiles.service';
import { DevicesService } from '../../devices/devices.service';

import { AiTool, AiToolContext } from './interfaces/ai-tool.interface';

import {
  GET_MY_PROFILES_TOOL,
  GET_MY_DEVICES_TOOL,
} from './definitions/account-tools.definition';

@Injectable()
export class AccountToolsService {
  constructor(
    private readonly profilesService: ProfilesService,
    private readonly devicesService: DevicesService,
  ) {}

  readonly tools: AiTool[] = [
    {
      definition: GET_MY_PROFILES_TOOL,

      execute: async (
        _arguments: Record<string, unknown>,
        context: AiToolContext,
      ) => {
        const profiles = await this.profilesService.findAll(context.userId);

        return profiles.map((profile) => ({
          name: profile.name,
          profileType: profile.profileType,
          avatar: profile.avatar,
        }));
      },
    },

    {
      definition: GET_MY_DEVICES_TOOL,

      execute: async (
        _arguments: Record<string, unknown>,
        context: AiToolContext,
      ) => {
        const devices = await this.devicesService.findAll(context.userId);

        return devices.map((device) => ({
          deviceName: device.deviceName,
          deviceType: device.deviceType,
          platform: device.platform,
          lastSeenAt: device.lastSeenAt,
        }));
      },
    },
  ];
}
