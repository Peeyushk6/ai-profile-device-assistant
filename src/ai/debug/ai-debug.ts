import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

// Temporary debug helpers for tracing the AI agent loop.
// Enable with AI_DEBUG_LOGS=true. Remove this folder and its call sites when done.

export const isAiDebugEnabled = (): boolean =>
  process.env.AI_DEBUG_LOGS === 'true';

// Full prompt and tool payloads may contain account data. Requires AI_DEBUG_LOGS=true too.
export const isAiPayloadDebugEnabled = (): boolean =>
  isAiDebugEnabled() && process.env.AI_DEBUG_SHOW_PAYLOADS === 'true';

export const startTimer = (): bigint => process.hrtime.bigint();

export const elapsedMs = (start: bigint): number =>
  Math.round(Number(process.hrtime.bigint() - start) / 1e6);

export const userRef = (userId: string): string =>
  createHash('sha256').update(userId).digest('hex').slice(0, 8);

export const preview = (text: string | null | undefined, max = 100): string => {
  if (!text?.trim()) {
    return '(empty)';
  }

  const oneLine = text.replace(/\s+/g, ' ').trim();

  return oneLine.length > max ? `"${oneLine.slice(0, max)}…"` : `"${oneLine}"`;
};

// Shows the shape of a tool result (counts and field names only), never its values.
export const describeToolResult = (result: unknown): string => {
  if (Array.isArray(result)) {
    return `list of ${result.length} item(s)`;
  }

  if (result && typeof result === 'object') {
    return `object with fields: ${Object.keys(result).join(', ')}`;
  }

  return typeof result;
};

// Full message text for debugging. Printed with console.log. Requires AI_DEBUG_SHOW_PAYLOADS=true.
export const printPayload = (
  requestId: string | undefined,
  title: string,
  lines: string[],
): void => {
  if (!isAiPayloadDebugEnabled()) {
    return;
  }

  const tag = `[AI ${requestId ? requestId.slice(0, 8) : '--------'}]`;

  console.log([`${tag} ${title}`, ...lines, ''].join('\n'));
};

// Prints one readable block. The trailing newline leaves a blank line after it.
export const aiLog = (
  logger: Logger,
  requestId: string | undefined,
  title: string,
  lines: string[] = [],
): void => {
  if (!isAiDebugEnabled()) {
    return;
  }

  const tag = `[AI ${requestId ? requestId.slice(0, 8) : '--------'}]`;

  logger.debug(
    [`${tag} ${title}`, ...lines.map((line) => `    ${line}`), ''].join('\n'),
  );
};
