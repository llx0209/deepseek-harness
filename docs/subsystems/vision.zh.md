# 计算机视觉

[English](vision.md) | 中文

计算机视觉能力缝——一个 [capability seam](../../.agents/notes/implemented/feature/2026-08-13-vision-capability-family.md)，在同一个 `ctx.vision` 服务上横跨**四个操作**（inspect、ocr、describe 与 screenshot），并拆分到多个包：服务定义（[dsh-vision](../../packages/vision/vision)，`ctx.vision` + 提供方注册表）、服务提供方（[dsh-vision-local](../../packages/vision/vision-local)、[dsh-vision-llm](../../packages/vision/vision-llm)、[dsh-vision-browser](../../packages/vision/vision-browser)）与消费者（[dsh-tool-vision](../../packages/vision/tool-vision)，`image_info`/`image_ocr`/`image_describe`/`screenshot` 工具 schema）。视觉是**一个可选能力**，不属于 agent-loop 主干——因此其词汇在这里，而不是在 [core.md](core.md)。提供方切换不会改变模型请求图像分析的方式。

来源：[`packages/vision/vision/src/types.ts`](../../packages/vision/vision/src/types.ts)

## 一个缝，四个操作

Inspect、ocr、describe 与 screenshot 共享一个提供方注册表与一条按操作选择规则。提供方通过实现对应方法提供操作；选择时从不考虑未实现该操作的提供方。请求携带原始光栅字节，结果携带文本或原始光栅字节，从不携带附件引用，因此该缝不涉及持久化——工具层通过附件服务提交截图捕获，LLM 描述提供方内部同样如此。

文本优先的约定是刻意的：`image_info`、`image_ocr` 与 `image_describe` 返回纯文本，因此纯文本模型路线——包括序列化器拒绝图像块的 DeepSeek 适配器——也能消费图像。`screenshot` 仅在调用路线声明支持图像输入时发出图像块，否则返回捕获元数据。

## 请求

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

## 结果与操作名

```ts type-equiv
/** The four operations a vision provider can offer. */
type VisionOperation = 'inspect' | 'ocr' | 'describe' | 'screenshot'
```

`inspect` 返回 `VisionInspectResult`（格式、尺寸、字节长度、动画、颜色、位深、帧数）；`ocr` 返回 `VisionOcrResult`（拼接转录、置信度、区域块）；`describe` 返回 `VisionDescribeResult`（一段描述）；`screenshot` 返回 `VisionScreenshotResult`（PNG 字节及本次捕获所用的视口尺寸）。结果词汇与请求同处 [`packages/vision/vision/src/types.ts`](../../packages/vision/vision/src/types.ts)。

## 提供方可用性与选择

提供方的 `available(): boolean` 是廉价的本地检查（浏览器可执行文件存在、traineddata 文件存在、服务与路线已配置），**不得发起网络调用**。它是执行时选择的输入，而非健康系统：`inspect()`/`ocr()`/`describe()`/`screenshot()` 读取它来挑选可用提供方，选择失败以调用方可路由的结构化 `VisionError` 呈现。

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

选择从不依赖注册、配置或 HMR 顺序：每个操作有显式提供方 id（配置 `inspectProvider`/`ocrProvider`/`describeProvider`/`screenshotProvider`），或在恰好一个可用提供方提供该操作时自动选择；未配置 id 且有多个可用提供方时是 `VISION_PROVIDER_AMBIGUOUS`，而非先到先得。

## 错误

`VisionError extends HarnessError`（[core.md](core.md) 错误分类），带 `code: string`（开放，与所有其他缝的错误一样），不是封闭联合：提供方可以在不修改 `dsh-vision` 的情况下抛出自己的代码，消费者必须容忍未知代码。缝中立的代码由共享的 `VisionRuntime` 契约抛出：`VISION_PROVIDER_UNAVAILABLE`、`VISION_PROVIDER_CONFIGURED_MISSING`、`VISION_PROVIDER_CONFIGURED_UNAVAILABLE`、`VISION_PROVIDER_AMBIGUOUS`、`VISION_DUPLICATE_PROVIDER` 与 `VISION_PROVIDER_NO_OPERATION`（注册期编程错误）。格式、截断、OCR 数据、路线配置与浏览器启动代码由提供方拥有：`VISION_UNSUPPORTED_IMAGE`、`VISION_IMAGE_EMPTY`、`VISION_IMAGE_TRUNCATED`、`VISION_IMAGE_MALFORMED`、`VISION_IMAGE_TYPE_MISMATCH`、`VISION_OCR_LANG_INVALID`、`VISION_OCR_DATA_UNAVAILABLE`、`VISION_DESCRIBE_UNMOUNTED`、`VISION_DESCRIBE_ROUTE_UNCONFIGURED`、`VISION_DESCRIBE_PROMPT_INVALID`、`VISION_DESCRIBE_EMPTY`、`VISION_SCREENSHOT_INVALID_URL` 与 `VISION_SCREENSHOT_INVALID_VIEWPORT`。

## 服务

`VisionRuntime` 注册提供方，以 `VISION_DUPLICATE_PROVIDER` 拒绝重复 id、以 `VISION_PROVIDER_NO_OPERATION` 拒绝无操作的提供方，并在执行时按操作以结构化选择错误解析提供方。本地提供方在进程内解析光栅头部并运行 tesseract.js 做 OCR；LLM 提供方向配置的视觉路线组装图像块与引导提示词；浏览器提供方通过缓存的 headless Chromium 捕获页面。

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
