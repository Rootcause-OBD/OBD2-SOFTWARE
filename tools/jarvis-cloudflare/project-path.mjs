// Repository text files only. Credentials are managed through encrypted integrations.
export function projectPath(path) {
  if (typeof path !== 'string' || !path || path.length > 240 || !/^[A-Za-z0-9_.@()[\] /-]+$/.test(path)) return false;
  const parts = path.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.trim() !== p)) return false;
  if (parts.some(p => /^(?:\.git|node_modules|\.venv|target|dist|build|vendor|\.next|\.workshop-dev|\.performance-dev|\.aws|\.ssh|\.codex|\.agents)$/i.test(p))) return false;
  const base = parts.at(-1);
  if (/^\.env(?:\.|$)/i.test(base) && base !== '.env.example') return false;
  if (/(?:credential|private[-_]?key|service[-_]?account)|\.(?:pem|key|p12|pfx|sqlite|db)$/i.test(base)) return false;
  if (/^(?:\.npmrc|\.netrc|\.dev\.vars|\.git-credentials|id_rsa|id_ed25519|secrets?(?:\.|$))/i.test(base)) return false;
  return true;
}
