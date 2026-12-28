export interface Bot { agent: string; owner: string; use: 'search' | 'training'; /** Visit made at a user's request. */ visit?: boolean }

/** "search": feeds cited answers; "training": used to train models. */
export const AI_BOTS: Bot[] = [
  { agent: 'OAI-SearchBot', owner: 'OpenAI (ChatGPT)', use: 'search' },
  { agent: 'ChatGPT-User', owner: 'OpenAI', use: 'search', visit: true },
  { agent: 'Claude-SearchBot', owner: 'Anthropic (Claude)', use: 'search' },
  { agent: 'Claude-User', owner: 'Anthropic', use: 'search', visit: true },
  { agent: 'PerplexityBot', owner: 'Perplexity', use: 'search' },
  { agent: 'Perplexity-User', owner: 'Perplexity', use: 'search', visit: true },
  { agent: 'MistralAI-User', owner: 'Mistral (Le Chat)', use: 'search' },
  { agent: 'GPTBot', owner: 'OpenAI', use: 'training' },
  { agent: 'ClaudeBot', owner: 'Anthropic', use: 'training' },
  { agent: 'Google-Extended', owner: 'Google (Gemini)', use: 'training' },
  { agent: 'Applebot-Extended', owner: 'Apple', use: 'training' },
  { agent: 'meta-externalagent', owner: 'Meta', use: 'training' },
  { agent: 'CCBot', owner: 'Common Crawl', use: 'training' },
  { agent: 'Bytespider', owner: 'ByteDance', use: 'training' },
]
export const SEARCH_BOTS = AI_BOTS.filter((b) => b.use === 'search').map((b) => b.agent)
