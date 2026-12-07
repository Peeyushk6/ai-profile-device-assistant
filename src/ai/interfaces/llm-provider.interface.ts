export interface LlmProvider {
  generateResponse(prompt: string): Promise<string>;
}
