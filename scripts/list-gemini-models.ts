import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';

async function main(): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const ai = new GoogleGenAI({ apiKey });

  const response = await ai.models.list();

  for await (const model of response) {
    console.log({
      name: model.name,
      displayName: model.displayName,
      supportedActions: model.supportedActions,
    });
  }
}

main().catch((error: unknown) => {
  console.error('Failed to list Gemini models:', error);
  process.exitCode = 1;
});
