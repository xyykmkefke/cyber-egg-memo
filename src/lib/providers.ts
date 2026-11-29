/** 平台 slug 归一：小写、空格转连字符、去掉非法字符。 */
export function normalizeProvider(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** 常见别名 → 规范 slug；用于合并同一平台的不同写法，不做联网查询。 */
export const PROVIDER_ALIASES: Record<string, string> = {
  'open-ai': 'openai',
  chatgpt: 'openai',
  claude: 'anthropic',
  'anthropic-ai': 'anthropic',
  'google-ai': 'google',
  gemini: 'google',
  bard: 'google',
  'deep-seek': 'deepseek',
  'mistral-ai': 'mistral',
  alibaba: 'qwen',
  dashscope: 'qwen',
  bigmodel: 'zhipu',
  glm: 'zhipu',
  kimi: 'moonshot',
  'silicon-flow': 'siliconflow',
  'together-ai': 'together',
  'github-copilot': 'github',
  copilot: 'github',
  'workers-ai': 'cloudflare',
  v0: 'vercel',
  grok: 'xai',
  hf: 'huggingface'
};

export function canonicalProvider(input: string): string {
  const slug = normalizeProvider(input);
  return PROVIDER_ALIASES[slug] ?? slug;
}

/**
 * 需要归一的目标 slug；已是规范写法、或是非 slug 原文（如中文平台名）时返回 null。
 * 空 slug 不能当作「归一结果」，否则会把中文平台名写成空串。
 */
export function providerAliasTarget(provider: string): string | null {
  const canonical = canonicalProvider(provider);
  return canonical && canonical !== provider ? canonical : null;
}
