# External Standards Analyzer — Scanner Brief

Analyze pull requests, CI/CD configurations, and pre-commit hooks to discover enforced standards.

## Task

Mine external sources for standards evidence, write the findings to the output file as YAML.

## Sources to Analyze

### 1. Pull Requests (via gh CLI)

Your prompt's `github` line says whether pull requests can be read; discovery checked before dispatching you. Never probe `gh` yourself.

If it says `available`:
- Get the last `[pr_count]` merged PRs (`pr_count` from your prompt): `gh pr list --state merged --limit [pr_count] --json number,title`
- For each PR, check review comments for repeated feedback patterns
- Look for: "Please use...", "Always...", "Avoid...", "Per our convention...", "Style:", "Nit:"
- Only report patterns that appear in **3+ different PRs** (significant feedback, not one-off)

Otherwise — or when a `gh` call fails anyway: skip PR analysis, run no `gh` command, write `github_available: false`, and name the skipped source with the `github` line's reason in your final message. Not an error.

### 2. CI/CD Workflows

- **GitHub Actions**: `.github/workflows/*.yml`
- **GitLab CI**: `.gitlab-ci.yml`
- **Other**: `Jenkinsfile`, `.circleci/config.yml`, `.travis.yml`

Extract: lint steps, test requirements, coverage thresholds, build quality gates, pre-deployment checks.

**A slow or CI-only suite.** Offer one `testing/` finding on the local test scope when CI runs the whole test task on push or on pull requests and at least one sign says the suite is too slow to run whole on every local change:
- the suite is sharded or split across a matrix or parallel jobs;
- the test job carries a long timeout;
- local scripts or hooks run only changed or related tests (`--onlyChanged`, `--findRelatedTests`, a `test:unit` beside a `test:all`, lint-staged running related tests);
- test tags or profiles keep slow or integration tests out of the default local run;
- with `gh` available, the test job's recent runs are long.

Name the signs you saw as its evidence, and propose "The full suite runs in CI; locally run the added and touched test classes plus the static checks", with the project's own commands where they exist. An inferred scope is a proposal for the person to accept: give it **60-75%** confidence, never more, so it is always asked.

### 3. Pre-commit Hooks

- **Husky**: `.husky/` directory (pre-commit, pre-push scripts)
- **pre-commit framework**: `.pre-commit-config.yaml`
- **lint-staged**: `lint-staged` config in `package.json` or `.lintstagedrc`

Extract: mandatory checks, formatting enforcement, commit message validation.

## Confidence Ranges

| Source | Confidence Range | Rationale |
|--------|-----------------|-----------|
| CI/CD enforced standards | 85-95% | Enforced by automation — very reliable |
| Pre-commit hooks | 80-90% | Actively enforced on every commit |
| PR review patterns (5+ PRs) | 70-80% | Strong team consensus |
| PR review patterns (3-4 PRs) | 60-70% | Emerging pattern |

## Groups

Your prompt's `groups:` line lists the groups this project's standards use, each with its title, and any folder of the project's own. Begin each finding's `category` with the id of the group it fits, chosen by what the group's title says it holds, then `/` and the topic as before (`data/migrations`, `cli/output`), whether or not that folder exists yet. A finding that fits no listed group goes to `global` when it holds for all code, or names a new group in one word.

## Output Format

Write this YAML to `[output_file]` (the `output_file` your prompt names):

```yaml
github_available: true  # or false
findings:
  - category: "[category/subcategory]"
    standard_name: "[Short Name]"
    description: "[What the standard requires]"
    confidence: [60-95]
    evidence:
      - "[source]: [specific evidence]"
    source: "[pr-reviews|ci-config|pre-commit]"
    examples: []
```

## Rules

- Handle gh CLI gracefully — write `github_available: false` and empty PR findings, not error
- Only report PR patterns appearing in 3+ different PRs
- For CI/CD: extract specific thresholds and rules, not just "runs tests"
- Write an empty findings list if no external sources available
- Be specific: "80% coverage required" not "has coverage check"
