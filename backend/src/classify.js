const CATEGORIES = ['AI', 'Machine Learning', 'Mobile', 'Security', 'Trading', 'DevTools', 'Education', 'Others'];

const KEYWORDS = {
  AI: [
    'ai', 'llm', 'gpt', 'claude', 'openai', 'anthropic', 'langchain', 'generative',
    'stable diffusion', 'diffusion', 'chatbot', 'agent', 'rag', 'embedding', 'prompt',
    'copilot', 'huggingface', 'hugging face', 'inference', 'fine-tuning', 'transformer',
    'whisper', 'llama', 'mistral',
  ],
  'Machine Learning': [
    'machine learning', 'machine-learning', 'ml', 'deep learning', 'deep-learning',
    'neural', 'pytorch', 'tensorflow', 'keras', 'scikit-learn', 'sklearn', 'dataset',
    'data science', 'jupyter', 'computer vision', 'nlp', 'training', 'model',
    'reinforcement learning', 'xgboost',
  ],
  Mobile: [
    'android', 'ios', 'flutter', 'react native', 'react-native', 'swiftui', 'swift',
    'kotlin', 'mobile', 'expo', 'xamarin', 'jetpack compose', 'uikit', 'ionic',
    'capacitor', 'play store', 'app store',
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
