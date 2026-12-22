const CATEGORIES = ['AI', 'Mobile', 'Security', 'Trading', 'DevTools', 'Education', 'Others'];

// `words` count anywhere. `topics` are too vague in a sentence ("security built in",
// "deployed with docker") and count only when the owner tagged the repo with them.
const RULES = {
    AI: {
        words: [
            'ai', 'artificial intelligence', 'agi', 'llm', 'large language model', 'gpt', 'chatgpt', 'claude',
            'anthropic', 'openai', 'codex', 'gemini', 'deepseek', 'qwen', 'llama', 'ollama', 'mistral', 'copilot',
            'langchain', 'langgraph', 'genai', 'generative', 'stable diffusion', 'diffusion model', 'chatbot',
            'agentic', 'multi agent', 'coding agent', 'language model', 'rag', 'prompt engineering', 'huggingface', 'hugging face', 'fine tuning',
            'machine learning', 'ml', 'mlops', 'deep learning', 'neural', 'pytorch', 'tensorflow', 'keras',
            'scikit learn', 'computer vision', 'nlp', 'natural language processing', 'reinforcement learning',
            'xgboost', 'vector database', 'text to speech', 'speech recognition',
        ],
        topics: ['agent', 'mcp', 'tts', 'transformer', 'inference', 'embedding', 'whisper', 'data science'],
    },
    Mobile: {
        words: [
            'android', 'ios', 'iphone', 'ipad', 'flutter', 'react native', 'swiftui', 'uikit', 'jetpack compose',
            'xamarin', 'ionic', 'mobile app', 'mobile application', 'mobile development', 'mobile security',
        ],
        topics: ['mobile', 'expo', 'capacitor', 'kotlin multiplatform', 'apk'],
    },
    Security: {
        words: [
            'cybersecurity', 'cyber security', 'infosec', 'information security', 'appsec', 'application security',
            'web security', 'network security', 'mobile security', 'offensive security', 'security research',
            'security researcher', 'security audit', 'security testing', 'security scanner', 'security tool',
            'security skill', 'pentest', 'pentester', 'pentesting', 'penetration testing', 'penetration test',
            'hacking', 'red team', 'red teaming', 'blue team', 'vulnerability', 'vulnerabilities', 'exploit',
            'exploitation', 'exploiting', 'malware', 'ransomware', 'reverse engineering', 'forensic', 'osint',
            'ctf', 'bug bounty', 'owasp', 'xss', 'sql injection', 'threat intelligence', 'threat detection',
            'intrusion detection', 'siem', 'antivirus', 'metasploit', 'zero day', 'password manager',
        ],
        topics: ['security', 'cve', 'waf', 'fuzzing', 'secrets management', 'hacker'],
    },
    Trading: {
        words: [
            'trading', 'quantitative finance', 'quantitative trading', 'cryptocurrency', 'cryptocurrencies', 'bitcoin',
            'ethereum', 'defi', 'blockchain', 'solana', 'binance', 'forex', 'stock market', 'backtesting', 'nft',
            'web3', 'fintech',
        ],
        topics: ['crypto', 'finance', 'stock', 'quant', 'investment', 'wallet'],
    },
    DevTools: {
        words: [
            'developer tool', 'dev tool', 'devtool', 'command line', 'terminal emulator', 'linter', 'code formatter', 'bundler',
            'compiler', 'debugger', 'ide', 'code editor', 'vscode', 'vs code', 'neovim', 'ci cd', 'ci/cd',
            'continuous integration', 'test framework', 'testing framework', 'package manager', 'version manager',
            'monorepo', 'build tool', 'build system', 'boilerplate', 'eslint', 'prettier', 'devops',
        ],
        topics: ['cli', 'terminal', 'shell', 'git', 'docker', 'kubernetes', 'vim', 'testing', 'lint', 'sdk'],
    },
    Education: {
        words: [
            'tutorial', 'course', 'curriculum', 'education', 'educational', 'lesson', 'textbook', 'cheatsheet',
            'cheat sheet', 'for beginners', 'interview', 'study plan', 'learning resource', 'programming book',
            'leetcode', 'learn how to', 'roadmap',
        ],
        topics: ['learning', 'computer science', 'book', 'teaching', 'study', 'learn', 'beginner'],
    },
};

// Whole words only ('ai' must not match "maintain"); a space also matches a hyphen, and a plural s is fine.
function matcher(words) {
    const any = words.map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/ /g, '[\\s-]+')).join('|');
    return new RegExp(`\\b(?:${any})s?\\b`, 'g');
}

const NAMED = CATEGORIES.filter((c) => c !== 'Others');
const WORDS = Object.fromEntries(NAMED.map((c) => [c, matcher(RULES[c].words)]));
const TOPICS = Object.fromEntries(NAMED.map((c) => [c, new RegExp(`^${matcher(RULES[c].topics).source}$`)]));

// Every category the repo fits, or ['Others'].
function classify(repo) {
    const topics = repo.topics || [];
    const text = [repo.name, repo.description, ...topics].filter(Boolean).join('\n').toLowerCase();
    const fits = NAMED.filter((c) => text.search(WORDS[c]) !== -1 || topics.some((t) => TOPICS[c].test(t)));
    if (fits.length > 0) return fits;

    // A README mentions many things in passing, so it only gives the single best match.
    const readme = (repo.readme || '').toLowerCase();
    const hits = NAMED.map((c) => (readme.match(WORDS[c]) || []).length);
    const best = Math.max(...hits);
    return best > 0 ? [NAMED[hits.indexOf(best)]] : ['Others'];
}

module.exports = { CATEGORIES, classify };
