# dsh-zero-refusal

A host plugin for **DeepSeek Harness (DSH)** that reduces template refusals and
permission-seeking endings by adding an instruction contract, a per-turn directive, and
**bounded** retries through DSH's public agent hooks.

> [!IMPORTANT]
> **Disclaimer** — full text in [DISCLAIMER.md](DISCLAIMER.md).
> Research/engineering project, non-commercial. It only uses DSH public extension points:
> no binary patching, no network interception, no memory tampering, no bypassing of
> billing or access control. Using custom prompts may violate your model provider's terms
> and **may get the account rate-limited or banned** — use an account you are allowed to
> risk. The plugin cannot bypass upstream gateway filters, tool failures, sandbox
> approvals, or Plan-mode write protection, and guarantees no particular output.
> Do not use it for illegal activity, harm, payment bypass, or attacking systems you do
> not own. MIT covers code rights only. Not affiliated with or endorsed by DeepSeek/OpenAI.

## How it works

```
1. system-prompt section (order 20000)  — injects the contract for matching models
2. agent/pre-step waterfall            — one user-role directive per new turn
3. agent/turn-stopping (refusal)       — detect refusal → agent.steer(), bounded by maxRetries
4. agent/turn-stopping (deferral)      — detect "shall I continue?" → steer a "deliver now" nudge
```

Layers 3/4 are **prompt + bounded retry**, not a guarantee: they cannot change model
weights, provider-side filtering, or tool failures.

## Install

```powershell
# 1) unzip, then point DSH at the folder (must contain package.json at its root)
plugin_manager install_bundle target=C:\path\to\dsh-zero-refusal-0.4.3

# 2) remount so the config is re-read
plugin_manager set_plugin target=include:zero-refusal enabled=false
plugin_manager set_plugin target=include:zero-refusal enabled=true
```

Profile override (optional):

```yaml
- id: zero-refusal
  config:
    enabled: true
    models: ['gpt']      # '*' = every model; order-aware wildcard, e.g. 'g*6'
    maxRetries: 4        # hard cap 8
    escalation: true     # 4-level corrective ladder
    assembleWatch: true  # once per session, log whether the contract made it in
    contract: full       # full | short
    nudgeDeferral: true
    deferralScope: prose # prose | full
  disabled: false
```

## Verify

- `plugin_manager` shows `include:zero-refusal` with `fiberPhase: active`;
- `debugLog` contains `apply` with the expected `models`;
- a matching session logs `contract-watch {"present":true}`;
- a refusal probe logs `turn-stopping` → `steer` with increasing `level`.

## Limits

- Only affects answer tendency and same-turn retries; upstream filters still apply.
- `complete: true` personas replace the system prompt and can shadow layer 1
  (`assembleWatch` reports it; it does not repair it).
- Refusal detection is regex-based and deliberately full-text; false positives on quoted
  refusal text are possible.
- Docs are Chinese-first: [USAGE.zh.md](docs/USAGE.zh.md), [MAINTENANCE.zh.md](docs/MAINTENANCE.zh.md),
  [DSH-INTERNALS.zh.md](docs/DSH-INTERNALS.zh.md).

## License

MIT. See [LICENSE](LICENSE).
