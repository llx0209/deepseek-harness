# Computer Vision

English | [中文](vision.zh.md)

The computer vision seam — a [capability seam](../../.agents/notes/implemented/feature/2026-08-13-vision-capability-family.md) that spans **four operations** (inspect, ocr, describe, and screenshot) on one `ctx.vision` service, split across packages: Service Definition ([dsh-vision](../../packages/vision/vision), `ctx.vision` + the provider registry), Service Providers ([dsh-vision-local](../../packages/vision/vision-local), [dsh-vision-llm](../../packages/vision/vision-llm), [dsh-vision-browser](../../packages/vision/vision-browser)), and Consumer ([dsh-tool-vision](../../packages/vision/tool-vision), the `image_info`/`image_ocr`/`image_describe`/`screenshot` tool schemas). Vision is **one optional capability**, not part of the agent-loop spine — so its vocabulary lives here, not in [core.md](core.md). A provider swap does not change how the model asks for an image analysis.

Source: [`packages/vision/vision/src/types.ts`](../../packages/vision/vision/src/types.ts)

## One seam, four operations

Inspect, ocr, describe, and screenshot share one provider registry and one per-operation selection rule. A provider offers an operation by implementing its method; selection never considers a provider for an operation it does not implement. Requests carry raw raster bytes and results carry text or raw raster bytes, never attachment references, so the seam stays free of persistence concerns — the tool layer commits screenshot captures through the attachment service, and the LLM describe provider does the same internally.

The text-first contract is deliberate: `image_info`, `image_ocr`, and `image_describe` return plain text, so a text-only model route — including the DeepSeek adapter, whose serializer rejects image blocks — can consume images. `screenshot` emits an image block only when the calling route declares image input, and otherwise returns capture metadata.

## Requests

```ts type-equiv
/**
 * One image to analyze. The media type is the caller's declaration; a provider may verify it against the bytes.
 */
interface VisionInspectRequest {
  readonly bytes: Uint8Array
  readonly mediaType: ImageMediaType
}
```

```ts type-equiv
/**
 * One image to run OCR on. `lang` overrides the provider's configured default language.
 */
interface VisionOcrRequest {
  readonly bytes: Uint8Array
  readonly mediaType: ImageMediaType
  readonly lang?: string
}
```

```ts type-equiv
/**
 * One image to describe in natural language through a vision-capable route.
 */
interface VisionDescribeRequest {
  readonly bytes: Uint8Array
  readonly mediaType: ImageMediaType
  /** Optional caller instruction steering what the description emphasizes. */
  readonly prompt?: string
}
```

```ts type-equiv
/**
 * One rendered page to capture. Dimensions default to the provider's viewport.
 */
interface VisionScreenshotRequest {
  readonly url: string
  /** Capture the whole scrollable page instead of the viewport. */
  readonly fullPage?: boolean
  /** Viewport width in pixels; must be a positive integer when given. */
  readonly width?: number
  /** Viewport height in pixels; must be a positive integer when given. */
  readonly height?: number
}
```

## Results and operation names

```ts type-equiv
/** The four operations a vision provider can offer. */
type VisionOperation = 'inspect' | 'ocr' | 'describe' | 'screenshot'
```

`inspect` returns `VisionInspectResult` (format, dimensions, byte length, animation, color, bit depth, frame count); `ocr` returns `VisionOcrResult` (joined transcript, confidence, region blocks); `describe` returns `VisionDescribeResult` (one description); `screenshot` returns `VisionScreenshotResult` (PNG bytes plus the viewport dimensions the capture used). The result vocabulary lives with the requests in [`packages/vision/vision/src/types.ts`](../../packages/vision/vision/src/types.ts).

## Provider availability and selection

A provider's `available(): boolean` is a cheap LOCAL check (browser executable present, traineddata file present, services and route configured) and **must not make network calls**. It is an input to execution-time selection, not a health system: `inspect()`/`ocr()`/`describe()`/`screenshot()` read it to pick a usable provider, and a selection failure surfaces as the structured `VisionError` the caller routes on.

```ts type-equiv
/**
 * A vision-capable backend. Registered with `ctx.vision.registerProvider`. `id`
 * is a stable string, unique across all operations. A provider offers an
 * operation by implementing its method; selection never considers a provider
 * for an operation it does not implement.
 */
interface VisionProvider {
  readonly id: string
  /** Cheap local usability check; must not make network calls. */
  available(): boolean
  /** Structural image analysis; offered by local backends. */
  inspect?(request: VisionInspectRequest, signal?: AbortSignal): Promise<VisionInspectResult>
  /** Text recognition; offered by local backends. */
  ocr?(request: VisionOcrRequest, signal?: AbortSignal): Promise<VisionOcrResult>
  /** Natural-language description; offered by LLM-backed backends. */
  describe?(request: VisionDescribeRequest, signal?: AbortSignal): Promise<VisionDescribeResult>
  /** Headless-browser capture; offered by browser backends. */
  screenshot?(request: VisionScreenshotRequest, signal?: AbortSignal): Promise<VisionScreenshotResult>
}
```

Selection never depends on registration, config, or HMR order: an operation has an explicit provider id (config `inspectProvider`/`ocrProvider`/`describeProvider`/`screenshotProvider`), or auto-selects when exactly one usable provider offers the operation; multiple usable providers with no configured id is `VISION_PROVIDER_AMBIGUOUS`, not first-wins.

## Errors

`VisionError extends HarnessError` ([core.md](core.md) error taxonomy) with a `code: string` (open, like every other seam's error), not a closed union: a provider may raise its own codes without editing `dsh-vision`, and consumers must tolerate an unknown code. Seam-neutral codes are raised by the shared `VisionRuntime` contract: `VISION_PROVIDER_UNAVAILABLE`, `VISION_PROVIDER_CONFIGURED_MISSING`, `VISION_PROVIDER_CONFIGURED_UNAVAILABLE`, `VISION_PROVIDER_AMBIGUOUS`, `VISION_DUPLICATE_PROVIDER`, and `VISION_PROVIDER_NO_OPERATION` (a registration-time programming error). Format, truncation, OCR-data, route-configuration, and browser-launch codes are owned by the providers: `VISION_UNSUPPORTED_IMAGE`, `VISION_IMAGE_EMPTY`, `VISION_IMAGE_TRUNCATED`, `VISION_IMAGE_MALFORMED`, `VISION_IMAGE_TYPE_MISMATCH`, `VISION_OCR_LANG_INVALID`, `VISION_OCR_DATA_UNAVAILABLE`, `VISION_DESCRIBE_UNMOUNTED`, `VISION_DESCRIBE_ROUTE_UNCONFIGURED`, `VISION_DESCRIBE_PROMPT_INVALID`, `VISION_DESCRIBE_EMPTY`, `VISION_SCREENSHOT_INVALID_URL`, and `VISION_SCREENSHOT_INVALID_VIEWPORT`.

## The service

`VisionRuntime` registers providers, rejects duplicate ids with `VISION_DUPLICATE_PROVIDER` and operation-less providers with `VISION_PROVIDER_NO_OPERATION`, and resolves providers per operation at execution time with structured selection errors. The local provider parses raster headers in-process and runs tesseract.js for OCR; the LLM provider frames an image block plus a steering prompt to a configured vision route; the browser provider captures pages through a cached headless Chromium.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxvision--visionruntime"></a>

### `ctx.vision` — `VisionRuntime`

The vision service. Registered as `ctx.vision` (one instance per context).

Selection semantics (resolved at execution time, never order-dependent):

- A configured id that is registered, offers the operation, and `available()` → that provider.
- A configured id not registered → `VISION_PROVIDER_CONFIGURED_MISSING`.
- A configured id registered but unavailable, or registered without the requested operation → `VISION_PROVIDER_CONFIGURED_UNAVAILABLE`.
- No id configured, exactly one registered usable provider offering the operation → that provider.
- No id configured, multiple usable providers → `VISION_PROVIDER_AMBIGUOUS`.
- No id configured, no usable provider → `VISION_PROVIDER_UNAVAILABLE`.

```ts cordis-catalog
/**
 * Register a provider. Throws {@link VisionError} `VISION_DUPLICATE_PROVIDER`
 * if its id is already registered, or `VISION_PROVIDER_NO_OPERATION` if it
 * implements none of the four operations. Returns a disposer; disposed with
 * the calling fiber.
 * @param provider - the provider; its `id` is the registry key.
 * @returns the disposer that unregisters the provider.
 */
registerProvider(provider: VisionProvider): () => void

/**
 * Analyze one image's structure through the selected inspect provider.
 * @param request - the raster bytes and declared media type.
 * @param signal - optional cancellation signal forwarded to the provider.
 * @returns the structural facts; throws {@link VisionError} when no provider can run.
 */
async inspect(request: VisionInspectRequest, signal?: AbortSignal): Promise<VisionInspectResult>

/**
 * Recognize text in one image through the selected ocr provider.
 * @param request - the raster bytes, declared media type, and optional language override.
 * @param signal - optional cancellation signal forwarded to the provider.
 * @returns the recognized text and regions; throws {@link VisionError} when no provider can run.
 */
async ocr(request: VisionOcrRequest, signal?: AbortSignal): Promise<VisionOcrResult>

/**
 * Describe one image in natural language through the selected describe provider.
 * @param request - the raster bytes, declared media type, and optional steering prompt.
 * @param signal - optional cancellation signal forwarded to the provider.
 * @returns the description; throws {@link VisionError} when no provider can run.
 */
async describe(request: VisionDescribeRequest, signal?: AbortSignal): Promise<VisionDescribeResult>

/**
 * Capture one rendered page through the selected screenshot provider.
 * @param request - the URL and optional viewport/capture controls.
 * @param signal - optional cancellation signal forwarded to the provider.
 * @returns the captured raster bytes; throws {@link VisionError} when no provider can run.
 */
async screenshot(request: VisionScreenshotRequest, signal?: AbortSignal): Promise<VisionScreenshotResult>
```

Source: [`packages/vision/vision/src/index.ts:83`](../../packages/vision/vision/src/index.ts)
<!-- END GENERATED cordis-surface -->
