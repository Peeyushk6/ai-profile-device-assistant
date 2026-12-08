import { AiToolDefinition } from '../interfaces/ai-tool.interface';

export const GET_MY_PROFILES_TOOL: AiToolDefinition = {
  name: 'getMyProfiles',
  description:
    'Fetch all profiles belonging to the authenticated user. Use this when the user asks about their profiles, profile count, child profiles, or profile information.',
  parameters: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
};

export const GET_MY_DEVICES_TOOL: AiToolDefinition = {
  name: 'getMyDevices',
  description:
    'Fetch all devices registered to the authenticated user. Use this when the user asks about their registered devices, device count, or device information.',
  parameters: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
};
