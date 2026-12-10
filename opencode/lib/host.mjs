/**
 * The host this copy of the plugin ships for. The source tree is Claude Code's
 * plugin; the Copilot CLI build rewrites the one line below and stops when it
 * is not there. The plugin's name is the same on every host, so the name cannot
 * say which host a copy is for.
 */
export const SHIPPED_HOST = 'opencode';

/** The hosts a definition, a flag or a tier may name, in order. */
export const HOSTS = ['claude', 'copilot', 'codex', 'agy', 'opencode'];

/** The variable a session's starter hands the asking session's id in, ahead of the host's own. */
export const MAISTER_SESSION_ID = 'MAISTER_SESSION_ID';

/** The variable each host names its own session in. */
export const OWN_SESSION_VARIABLES = {
  claude: 'CLAUDE_CODE_SESSION_ID',
  copilot: 'COPILOT_AGENT_SESSION_ID',
  codex: 'CODEX_SESSION_ID',
  agy: 'ANTIGRAVITY_CONVERSATION_ID',
  opencode: 'OPENCODE_SESSION_ID',
};

/**
 * The host this session runs under: the one this copy of the plugin ships for.
 * An installed plugin is already in its host's form, so nothing in the
 * environment declares a host.
 */
export function sessionHost() {
  return SHIPPED_HOST;
}

/**
 * How a person types one of this plugin's commands on this copy's host, the
 * prefix before the command's name: `$maister:` on Codex, which takes a skill
 * that way, and `/maister:` on every other host. A message a script prints
 * names a command through it, since no build rewrites a script's strings.
 */
export function commandPrefix() {
  return SHIPPED_HOST === 'codex' ? '$maister:' : '/maister:';
}

/** The hosts as a text names them, `claude, copilot, codex, agy or opencode`, each written by `spell`. */
export function hostsText(spell = host => host) {
  const names = HOSTS.map(spell);
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}
