// Allow-listed named tasks for the JARVIS GitHub Actions runner.
//
// The runner never executes free-form shell. An owner "run task:" request (or a
// legacy "run command:" request) must name one of the tasks below, optionally
// followed by a small number of validated arguments. Every task expands to fixed
// argv arrays that are spawned WITHOUT a shell, so quoting, pipes, redirects,
// substitutions and option injection are impossible. The Worker validates a task
// when it is queued and the runner validates it again before executing it.

const PNPM_INSTALL = ['pnpm', ['install', '--frozen-lockfile']];
const JARVIS_TESTS = 'tools/jarvis-cloudflare/tests';

// Argument validators. Values may never start with '-' (no option injection) and
// may never contain '..' path segments.
const ARG = {
  count: {pattern: /^\d{1,3}$/, check: v => Number(v) >= 1 && Number(v) <= 100, hint: 'a number from 1 to 100'},
  crate: {pattern: /^[a-z][a-z0-9_-]{0,63}$/, hint: 'a Cargo package name'},
  pytest: {pattern: /^(?:tests|app)\/[A-Za-z0-9_/.-]{1,180}\.py(?:::[A-Za-z0-9_]{1,80}){0,2}$/, hint: 'a test file such as tests/test_billing.py or tests/test_billing.py::test_name'},
};

// name -> {summary, args: [{name, type, optional}], steps(args) -> [[command, argv, cwd?]]}
export const TASKS = Object.freeze({
  'git-status': {summary: 'Show changed files (git status --short).', args: [], steps: () => [['git', ['status', '--short']]]},
  'git-log': {summary: 'Show recent commits (git log --oneline -n N, default 20).', args: [{name: 'count', type: 'count', optional: true}], steps: ([n = '20']) => [['git', ['log', '--oneline', '-n', n]]]},
  'git-diff-check': {summary: 'Check for whitespace errors (git diff --check).', args: [], steps: () => [['git', ['diff', '--check']]]},
  'bootstrap': {summary: 'Install all workspace dependencies (just bootstrap).', args: [], steps: () => [['just', ['bootstrap']]]},
  'lint': {summary: 'Run every linter (just lint).', args: [], steps: () => [['just', ['lint']]]},
  'test': {summary: 'Run every test suite (just test).', args: [], steps: () => [['just', ['test']]]},
  'build': {summary: 'Build everything (just build).', args: [], steps: () => [['just', ['build']]]},
  'infra-gate': {summary: 'Start and health-check local test infrastructure (just infra-gate).', args: [], steps: () => [['just', ['infra-gate']]]},
  'web-typecheck': {summary: 'Type-check the web app.', args: [], steps: () => [PNPM_INSTALL, ['pnpm', ['--dir', 'apps/web', 'typecheck']]]},
  'web-test': {summary: 'Run the web app unit tests.', args: [], steps: () => [PNPM_INSTALL, ['pnpm', ['--dir', 'apps/web', 'test']]]},
  'web-lint': {summary: 'Lint the web app.', args: [], steps: () => [PNPM_INSTALL, ['pnpm', ['--dir', 'apps/web', 'lint']]]},
  'web-build': {summary: 'Build the web app.', args: [], steps: () => [PNPM_INSTALL, ['pnpm', ['--dir', 'apps/web', 'build']]]},
  'core-test': {summary: 'Type-check and test packages/core.', args: [], steps: () => [PNPM_INSTALL, ['pnpm', ['typecheck'], 'packages/core'], ['pnpm', ['test'], 'packages/core']]},
  'mobile-test': {summary: 'Type-check and test the Android app.', args: [], steps: () => [PNPM_INSTALL, ['pnpm', ['typecheck'], 'apps/mobile'], ['pnpm', ['test', '--runInBand'], 'apps/mobile']]},
  'api-test': {summary: 'Run cloud API tests, optionally one file or test.', args: [{name: 'target', type: 'pytest', optional: true}], steps: ([target]) => [['uv', ['sync', '--frozen'], 'services/cloud-api'], ['uv', ['run', 'pytest', '-q', ...(target ? [target] : [])], 'services/cloud-api']]},
  'ai-worker-test': {summary: 'Run AI worker tests, optionally one file or test.', args: [{name: 'target', type: 'pytest', optional: true}], steps: ([target]) => [['uv', ['sync', '--frozen'], 'services/ai-worker'], ['uv', ['run', 'pytest', '-q', ...(target ? [target] : [])], 'services/ai-worker']]},
  'cargo-test': {summary: 'Run Rust tests for the workspace or one package.', args: [{name: 'package', type: 'crate', optional: true}], steps: ([crate]) => [['cargo', ['test', '--locked', ...(crate ? ['-p', crate] : ['--workspace'])]]]},
  'cargo-fmt-check': {summary: 'Check Rust formatting.', args: [], steps: () => [['cargo', ['fmt', '--all', '--', '--check']]]},
  'jarvis-test': {summary: 'Run the JARVIS regression tests.', args: [], steps: () => [['node', ['--test', JARVIS_TESTS + '/*.test.mjs']]]},
});

// Exact legacy commands JARVIS used to send as "run command: ..." keep working.
const ALIASES = Object.freeze({
  'git status': 'git-status', 'git status --short': 'git-status', 'git diff --check': 'git-diff-check',
  'just bootstrap': 'bootstrap', 'just lint': 'lint', 'just test': 'test', 'just build': 'build', 'just infra-gate': 'infra-gate',
  'cargo test --workspace --locked': 'cargo-test', 'cargo fmt --all -- --check': 'cargo-fmt-check',
});

export class TaskError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

export function taskList() {
  return Object.entries(TASKS).map(([name, t]) => name + (t.args.length ? ' ' + t.args.map(a => a.optional ? '[' + a.name + ']' : '<' + a.name + '>').join(' ') : '')).join(', ');
}

// Parse and validate one task request. Returns {name, args, canonical, steps}.
export function parseTask(input) {
  if (typeof input !== 'string') throw new TaskError('Name one allow-listed task.');
  const text = input.trim().replace(/[ \t]+/g, ' ');
  if (!text || text.length > 240 || /[^\x20-\x7e]/.test(text)) throw new TaskError('Name one allow-listed task (printable text, up to 240 characters).');
  const words = (Object.hasOwn(ALIASES, text) ? ALIASES[text] : text).split(' ');
  const [name, ...args] = words;
  const task = Object.hasOwn(TASKS, name) ? TASKS[name] : null;
  if (!task) throw new TaskError('Unknown task "' + name.slice(0, 40) + '". JARVIS can only run these named tasks: ' + taskList() + '.');
  const required = task.args.filter(a => !a.optional).length;
  if (args.length < required || args.length > task.args.length) throw new TaskError('Task ' + name + ' takes ' + (task.args.length ? task.args.map(a => (a.optional ? 'optional ' : '') + a.name).join(', ') : 'no arguments') + '.');
  args.forEach((value, i) => {
    const spec = task.args[i], rule = ARG[spec.type];
    if (value.startsWith('-') || value.split(/[/:]/).includes('..') || !rule.pattern.test(value) || (rule.check && !rule.check(value))) throw new TaskError('Invalid ' + spec.name + ' for ' + name + ': use ' + rule.hint + '.');
  });
  return {name, args, canonical: [name, ...args].join(' '), steps: task.steps(args)};
}
