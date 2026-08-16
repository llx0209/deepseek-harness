# @deepseek-ai/dsh-tool-vision

[English](README.md) | 中文

基于视觉能力缝（`ctx.vision`）的模型侧计算机视觉工具：`image_info`、`image_ocr`、`image_describe` 与 `screenshot`。

## 工具

| 工具 | 路线要求 | 输出 |
|---|---|---|
| `image_info(file_path)` | 任意 | 结构事实：格式、尺寸、字节数、动画、颜色、位深、帧数。 |
| `image_ocr(file_path, lang?)` | 任意 | 识别文本与置信度，纯文本。 |
| `image_describe(file_path, prompt?)` | 任意 | 自然语言描述，纯文本。 |
| `screenshot(url, full_page?, width?, height?, ocr?, describe?)` | 任意 | 捕获元数据，外加——仅在支持图像的路线——图像本身；`ocr`/`describe` 在同一次调用内折叠页面理解。 |

文件类工具返回纯文本，因此纯文本模型路线（包括序列化器拒绝图像块的 DeepSeek 适配器）也能消费图像。`screenshot` 是优雅降级路径：在纯文本路线上，它仍然返回捕获元数据，并通过附件服务持久保存 PNG，而 `ocr: true` 在同一次调用内读取页面文本。

## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `imageInfo` | `true` | 注册 `image_info`。 |
| `imageOcr` | `true` | 注册 `image_ocr`。 |
| `imageDescribe` | `true` | 注册 `image_describe`。 |
| `screenshot` | `true` | 注册 `screenshot`（需要挂载附件存储）。 |
| `readMaxBytes` | `20971520` | 文件类调用从磁盘读取图像字节的上限。 |

## 模型体验

### 工具 schema

#### 模型看到什么

四个工具 schema 通过 `ctx.tools` 注册，与所有已交付工具一样出现在 [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-vision) 中；本包贡献一段固定的系统提示词指引（`tool:vision`），引导模型在图像分析时优先使用这些工具而非 shell 命令。

#### Token 效果

每次调用贡献一段有界文本信封（支持图像的路线上的 `screenshot` 另有图像块）；OCR 与描述文本由提供方与 `readMaxBytes` 设限。

#### KV 缓存效果

追加式：新的工具结果文本扩展对话前缀，因此缓存复用取决于未变的前缀；支持图像路线上的图像块属于请求的一部分，按字节身份失效缓存匹配。

## 已知局限与后续工作

- **仅文件寻址** — `image_info`/`image_ocr`/`image_describe` 接受 `file_path`，与 `read_image` 一致；截图通过 `ocr`/`describe` 标志消费，而不是可复用的句柄。
- **截图依赖附件存储** — 没有挂载存储时工具不会注册，因为捕获字节必须先持久提交，之后才能存在任何引用。
- **无跨帧分析** — 每次调用分析一张图像；多图像比较属于调用方侧工作。
