import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

/**
 * Single home for AI provider configuration. Callers use Anthropic when it is
 * configured, fall back to OpenAI, and degrade gracefully when neither is.
 */
export function getAnthropic(): Anthropic | null {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || key.startsWith('sk-ant-your')) return null;
  return new Anthropic({ apiKey: key });
}

export function getOpenAI(): OpenAI | null {
  const key = process.env.OPENAI_API_KEY;
  if (!key || key.startsWith('sk-your')) return null;
  return new OpenAI({ apiKey: key });
}
