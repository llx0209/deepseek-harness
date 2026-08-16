# vision/ — 计算机视觉能力系列

[English](README.md) | 中文

本系列提供提供方中立的计算机视觉操作——图像检查、OCR、描述与页面截图——以及消费这些操作的模型侧工具。工具优先返回文本，因此纯文本模型路线（包括序列化器拒绝图像块的 DeepSeek 适配器）也能消费图像。

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`vision/`](vision/README.md) | 定义视觉提供方注册、按操作选择与共享错误 | `ctx.vision` |
| [`vision-local/`](vision-local/README.md) | 进程内检查光栅头部，并通过 tesseract.js 识别文本 | 注册到 `ctx.vision` |
| [`vision-llm/`](vision-llm/README.md) | 通过支持视觉的 LLM 路线描述图像 | 注册到 `ctx.vision` |
| [`vision-browser/`](vision-browser/README.md) | 通过无头 Chromium 捕获渲染后的页面 | 注册到 `ctx.vision` |
| [`tool-vision/`](tool-vision/README.md) | 向模型暴露 image_info、image_ocr、image_describe 与 screenshot | 注册到 `ctx.tools` |

子系统参考——请求与结果、按操作选择提供方、可用性与 `VisionError`——见 [docs/subsystems/vision.md](../../docs/subsystems/vision.md)；本系列解决的痛点（纯文本 DeepSeek 路线、缺失的图像转文本桥、缺失的截图能力）记录在 [vision 能力 Agent Note](../../.agents/notes/implemented/feature/2026-08-13-vision-capability-family.md) 中。
