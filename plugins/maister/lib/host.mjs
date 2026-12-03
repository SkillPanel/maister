/**
 * The host this copy of the plugin ships for. The source tree is Claude Code's
 * plugin; the Copilot CLI build rewrites the one line below and stops when it
 * is not there. The plugin's name is the same on every host, so the name cannot
 * say which host a copy is for.
 */
export const SHIPPED_HOST = 'claude';

/** The hosts a definition, a flag or a tier may name, in order. */
export const HOSTS = ['claude', 'copilot'];

/** The variable a session declares its host in, when the copy it runs cannot tell. */
export const MAISTER_HOST = 'MAISTER_HOST';

/** The variable a session's starter hands the asking session's id in, ahead of the host's own. */
export const MAISTER_SESSION_ID = 'MAISTER_SESSION_ID';

/** The variable each host names its own session in. */
export const OWN_SESSION_VARIABLES = {
  claude: 'CLAUDE_CODE_SESSION_ID',
  copilot: 'CLAUDE_CODE_SESSION_ID',
  codex: 'CODEX_SESSION_ID',
};

/**
 * The host `env` declares in `MAISTER_HOST`, or null when it declares none: an
 * absent or empty value, or one that names no host, declares nothing. The names
 * it accepts are the own-variable map's keys.
 */
export function declaredHost(env = process.env) {
  const value = env[MAISTER_HOST];
  return typeof value === 'string' && Object.hasOwn(OWN_SESSION_VARIABLES, value) ? value : null;
}

/** The host this session runs under: the one it declares, else the one this copy ships for. */
export function sessionHost(env = process.env) {
  return declaredHost(env) ?? SHIPPED_HOST;
}
