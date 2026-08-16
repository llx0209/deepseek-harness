# @deepseek-ai/dsh-vision

[English](README.md) | 中文

计算机视觉能力缝（`ctx.vision`）的服务定义：一个提供方注册表，加上针对 inspect、ocr、describe、screenshot 四个操作的按操作选择。

## 服务 API（`ctx.vision`）

`VisionRuntime` 注册提供方，并在调用时按操作选择一个提供方。

提供方通过实现对应方法提供操作；选择时从不考虑未实现该操作的提供方。

选择语义在执行时解析，绝不依赖注册顺序：

- 已配置的 id 已注册、提供该操作且可用 → 选中该提供方。
- 已配置的 id 未注册 → `VISION_PROVIDER_CONFIGURED_MISSING`。
- 已配置的 id 已注册但不可用，或缺少该操作 → `VISION_PROVIDER_CONFIGURED_UNAVAILABLE`。
- 未配置 id，恰好一个提供该操作的可用提供方 → 选中该提供方。
- 未配置 id，多个可用提供方 → `VISION_PROVIDER_AMBIGUOUS`。
- 未配置 id，没有可用提供方 → `VISION_PROVIDER_UNAVAILABLE`。

重复 id 以 `VISION_DUPLICATE_PROVIDER` 拒绝；未实现四个操作中任何一个的提供方以 `VISION_PROVIDER_NO_OPERATION` 拒绝。

## 操作

- `inspect(bytes, mediaType)` — 结构事实：格式、尺寸、字节长度、动画、颜色、位深、帧数。
- `ocr(bytes, mediaType, lang?)` — 识别出的文本，以及逐块区域与置信度。
- `describe(bytes, mediaType, prompt?)` — 通过支持视觉的 LLM 路线给出的自然语言描述。
- `screenshot(url, fullPage?, width?, height?)` — 无头浏览器捕获的原始光栅字节。

请求携带原始光栅字节，结果携带文本或原始光栅字节，从不携带附件引用，因此该缝不涉及持久化。

子系统参考见 [docs/subsystems/vision.md](../../../docs/subsystems/vision.md)；视觉能力决策及其解决的 DeepSeek 纯文本痛点记录在 [vision 能力 Agent Note](../../../.agents/notes/implemented/feature/2026-08-13-vision-capability-family.md) 中。

## 模型体验

间接地，经由 `dsh-tool-vision` 呈现该缝提供方返回的结构事实、识别文本、描述与捕获元数据，而本注册表本身不贡献任何提示词或 schema。

#### KV 缓存效果

无直接失效；命名的消费者拥有任何请求前缀变更。

## 已知局限与后续工作

- **无观察面** — 该缝不发布注册表或调用事件流；消费者通过各自渠道观察提供方。
- **请求仅限光栅** — inspect、ocr、describe 仅接受 PNG、JPEG、WebP 与 GIF 字节；其他光栅或矢量格式需要新的请求分支。
- **缝上无结果上限** — OCR 文本长度与截图字节上限由消费者（`dsh-tool-vision`）与提供方负责。
