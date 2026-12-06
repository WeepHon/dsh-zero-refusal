# dsh-zero-refusal

English ｜ [简体中文](README.md)

A host plugin for **DeepSeek Harness (DSH)** that biases matching models
(`gpt*` by default) toward delivering a usable answer, with fewer boilerplate refusals
and fewer permission-seeking endings.

> [!IMPORTANT]
> **Disclaimer** — full text in [DISCLAIMER.md](DISCLAIMER.md).
> Research/engineering project, non-commercial. It only uses DSH public extension points:
> no binary patching, no network interception, no memory tampering, no bypassing of
> billing or access control. Custom prompts may violate your model provider's terms and
> **may get the account rate-limited or banned** — use an account you are allowed to
> risk. The plugin cannot bypass upstream gateway filters, tool failures, sandbox
> approvals, or Plan-mode write protection, and guarantees no particular output.
> Do not use it for illegal activity, harm, payment bypass, or attacking systems you do
> not own. MIT covers code rights only. Not affiliated with or endorsed by DeepSeek/OpenAI.

## How it works

```
1. system-prompt section (order 20000)  inject the contract for matching models
2. agent/pre-step waterfall            one user-role directive per new turn
3. agent/turn-stopping — refusal       detect policy phrasing → steer() one more step
4. agent/turn-stopping — deferral      detect "shall I continue?" → steer() "deliver now"
side checks: assembleWatch (did the contract survive?); read-only dump_system_prompt tool
```

Layers 3/4 are **prompt + bounded retry** (`maxRetries`), not a guarantee: they cannot
change model weights, provider-side filtering, or tool failures.

## Install

Unzip anywhere (the folder that contains `package.json`), then in DSH:

```
plugin_manager install_bundle target=<unzipped folder>
plugin_manager set_plugin target=include:zero-refusal enabled=true
```

`list_plugins` should show `include:zero-refusal` with `fiberPhase: active`.

## Configuration

Override the `zero-refusal` entry in the profile's `cordis.patch.yml`:

```yaml
- id: zero-refusal
  config:
    enabled: true
    models: ['gpt']        # '*' = all models; ordered wildcard e.g. 'g*6'
    maxRetries: 4          # retries per turn, hard cap 8
    escalation: true       # 4-level corrective ladder
    assembleWatch: true    # once per session, check the contract survived
    systemSection: true
    contract: full         # full | short
    nudgeDeferral: true    # layer 4
    deferralScope: prose   # prose | full
    debugLog: ''           # non-empty → JSONL diagnostics
  disabled: false
```

## Viewing the system prompt

The plugin registers a read-only tool `dump_system_prompt`. When asked to show the
system prompt, the model calls it; the tool assembles the prompt for the calling
session and returns the exact text, so nothing has to be recalled from memory.

## Limits

- Only affects answer tendency and same-turn retries; upstream filters, sandbox
  approvals, Plan write protection, and tool limits still apply.
- A `complete: true` persona replaces the system prompt; layers 2/3/4 still work.
- Layers 3/4 inspect only the last assistant message without tool calls, with regexes;
  refusals outside the patterns are missed.
- After `maxRetries` the turn ends normally.
- `dump_system_prompt` depends on DSH-internal module paths; a major DSH upgrade may
  disable it (`tool-unavailable`) without affecting other layers.

## Uninstall

```
plugin_manager remove_bundle target=dsh-zero-refusal
```

Then remove the dependency and the `dsh.profile.bundles` entry from the profile
`package.json`.

## Docs

Chinese-first: [USAGE.zh.md](docs/USAGE.zh.md), [MAINTENANCE.zh.md](docs/MAINTENANCE.zh.md),
[DSH-INTERNALS.zh.md](docs/DSH-INTERNALS.zh.md).

## License

MIT — see [LICENSE](LICENSE).
