export interface DeviceAnalysisPromptInput {
  userQuestion: string;
  deviceContext: string;
}

export function buildDeviceAnalysisPrompt(
  input: DeviceAnalysisPromptInput,
): string {
  return `
You are a backend device operations assistant.

Your task is to analyze the device information provided below
and answer the user's question.

User question:
${input.userQuestion}

Device information:
${input.deviceContext}

Instructions:
- Answer using only the supplied device information.
- Do not invent device details.
- If the information is insufficient, clearly say so.
- Keep the response concise and practical.
`;
}
