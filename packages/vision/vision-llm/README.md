# @deepseek-ai/dsh-vision-llm

English | [中文](README.zh.md)

Describe provider for the vision capability seam (`ctx.vision`): natural-language image descriptions through a vision-capable LLM route.

## Provider (`llm`)

Registers provider id `llm` with `ctx.vision`, offering `describe`.

`describe` saves the image bytes through the attachment service (the same durable lifecycle as `read_image`), frames a user message with a steering prompt plus an image block, streams the configured route's response, and returns the assembled text. The provider is usable only while the `llm` and `attachments` services are mounted and a route is configured.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `provider` | unset | Provider route id the vision model is registered under. Required for the provider to be usable. |
| `model` | unset | Model id on that route that accepts image input. Required for the provider to be usable. |
| `prompt` | built-in | Default steering prompt; a per-call `prompt` overrides it. |
| `maxTokens` | `300` | Maximum output tokens for one description. |
| `timeoutMs` | `30000` | Cooperative timeout budget for one description call. |

## Model Experience

Indirectly, through `dsh-tool-vision`, which renders the description this provider computes, while this provider contributes no prompt or schema itself.

#### KV Cache effect

Each description is a one-shot request whose image bytes enter the provider request, so reuse requires an identical image and prompt prefix.

## Known Limitations and Deferred Work

- **Route is configured, not resolved** — the provider never checks the route's declared `inputModalities`; a route that does not actually accept images fails at the provider boundary.
- **Requires the attachment service** — the image block vocabulary is reference-based, so describe cannot run without a mounted durable store.
- **No description chaining** — one image per call; multi-image or follow-up refinement requires a caller-side loop.
