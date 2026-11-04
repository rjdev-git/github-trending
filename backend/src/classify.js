const CATEGORIES = ['AI', 'Security', 'Trading', 'DevTools', 'Education', 'Others'];

const KEYWORDS = {
  AI: [
    'ai', 'ml', 'llm', 'gpt', 'claude', 'neural', 'deep learning', 'deep-learning',
    'machine learning', 'machine-learning',
    'transformer', 'diffusion', 'langchain', 'openai', 'huggingface', 'hugging face',
    'model', 'agent', 'rag', 'embedding', 'chatbot', 'generative', 'stable diffusion',
    'whisper', 'vector', 'pytorch', 'tensorflow', 'computer vision', 'nlp',
    'large language', 'inference', 'training', 'fine-tuning', 'prompt', 'copilot',
  ],
  Security: [
    'security', 'vulnerability', 'exploit', 'pentest', 'malware', 'firewall',
    'encryption', 'oauth', 'cve', 'scanner', 'auth', 'jwt', 'xss', 'sql injection',
    'zero-day', 'threat', 'cyber', 'pentesting', 'hardening', 'secrets',
  ],
  Trading: [
    'trading', 'crypto', 'finance', 'stock', 'market', 'defi', 'blockchain',
    'bitcoin', 'ethereum', 'exchange', 'portfolio', 'forex', 'algorithmic trading',
    'quant', 'wallet', 'token', 'nft', 'binance', 'web3', 'solana', 'arbitrage',
  ],
  DevTools: [
    'cli', 'devtool', 'devtools', 'developer tool', 'linter', 'formatter', 'build tool',
    'bundler', 'compiler', 'debugger', 'ide', 'plugin', 'extension', 'vscode', 'neovim',
    'terminal', 'git', 'docker', 'kubernetes', 'ci/cd', 'testing', 'test framework',
    'package manager', 'monorepo', 'scaffold', 'boilerplate', 'template', 'lint',
    'prettier', 'eslint',
  ],
  Education: [
    'education', 'tutorial', 'course', 'learn', 'teach', 'school', 'university',
    'curriculum', 'study', 'lesson', 'training course',
  ],
};

// Whole-word matching on purpose: substring matching made 'ai' hit "maintain",
// 'git' hit "github", and 'ml' hit "html" — fatal once READMEs are scanned.
const MATCHERS = Object.fromEntries(
  Object.entries(KEYWORDS).map(([cat, words]) => [
    cat,
    words.map((kw) => new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`)),
  ])
);

function classify(repo) {
  const text = [repo.name, repo.full_name, repo.description, ...(repo.topics || []), repo.readme]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  for (const cat of CATEGORIES) {
    if (cat === 'Others') continue;
    if (MATCHERS[cat].some((re) => re.test(text))) return cat;
  }
  return 'Others';
}

module.exports = { CATEGORIES, classify };
