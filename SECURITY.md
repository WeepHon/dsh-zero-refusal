# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.4.x | Yes |
| < 0.4 | No (please upgrade) |

## What this project is

`dsh-zero-refusal` is a **host plugin for DeepSeek Harness**. It only uses DSH's public
extension points (`systemPrompt.section`, `agent/pre-step`, `agent/turn-stopping`,
`agent.steer`, `ctx.tools.register`). It does **not** patch binaries, intercept network
traffic, modify process memory, read credentials, or bypass billing/authentication.

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Use GitHub's private vulnerability reporting on this repository
(**Security → Report a vulnerability**), or contact the maintainer listed in
`package.json`. Include:

- affected version (`package.json` → `version`);
- DSH version;
- a minimal reproduction (config, model route, log lines with secrets removed);
- impact: what an attacker could do that they could not do without the plugin.

You can expect an initial reply within 7 days. This is a volunteer project, so no
bug bounty is offered.

## Scope

In scope:

- code execution, path traversal, or file writes outside the configured `debugLog`;
- leaking prompt content or session data to a third party;
- a crafted `cordis.patch.yml` / plugin config causing the host to crash or loop;
- supply-chain issues in `scripts/` or `install.ps1`.

Out of scope:

- model outputs (the plugin cannot guarantee or control what a model says);
- upstream gateway/provider filtering;
- DSH itself (report to the DSH project);
- "the model still refused" — that is a documented limitation, not a vulnerability.

## Handling secrets

The plugin never asks for API keys. `debugLog` records the first 120 characters of model
replies and the resolved config; if you share logs publicly, redact paths, model names,
and any user content first.
