# Agent Note：视觉能力系列

Status: implemented

[English](2026-08-13-vision-capability-family.md) | 中文

## 问题

harness 无法在其旗舰路线上消费图像：`dsh-llm-deepseek` 拒绝图像内容块（`UNSUPPORTED_CONTENT`），`read_image` 在精确路由的模型未声明支持图像输入时拒绝运行，且没有任何已交付工具能把图像变成文本。截图、扫描文档或 UI 线稿都是死胡同，除非用户切换到支持视觉的模型。既没有 OCR，也没有本地图像分析，更没有捕获渲染后页面的能力。

## 决策

一个新的 `vision` 能力系列在 `packages/vision/` 下交付，采用标准 seam 拆分。`dsh-vision` 是服务定义：一个提供方注册表，加上针对 inspect、ocr、describe 与 screenshot 的按操作选择，镜像 web seam 的"已配置或唯一可用"选择语义与开放的 `VisionError` 代码。`dsh-vision-local` 在进程内解析 PNG/JPEG/WebP/GIF 头部（零运行时依赖），并通过 tesseract.js 运行 OCR，语言数据（远程获取模式或配置的 `ocrLangPath`）是其可用性门槛。`dsh-vision-llm` 通过附件服务保存图像，组装包含引导提示词与图像块的用户消息，流式读取所配置的视觉路线，并返回拼接后的文本。`dsh-vision-browser` 通过缓存的 headless Playwright Chromium 捕获页面，浏览器可执行文件缺失时报告自身不可用。

`dsh-tool-vision` 是消费者。`image_info`、`image_ocr` 与 `image_describe` 返回纯文本，可在任何模型路线上运行，因此纯文本的 DeepSeek 适配器也能消费图像。`screenshot` 是优雅降级路径：它总是返回捕获元数据并通过附件服务提交 PNG，仅在调用路线声明支持图像输入时发出图像块，并接受 `ocr`/`describe` 标志，使纯文本路线在同一次调用内读取页面文本。

## 备选方案

用 OCR/描述标志扩展 `read_image` 而不是新开一个系列，可以保留一个工具，但图像分析是一个多提供方能力，有自己的选择与错误词汇，而且纯文本路线仍然需要从不发出图像块的工具。在 `ImageBlock` 上挂原始字节而不是持久引用，可以让 `describe` 跳过附件服务，但模型可见词汇基于引用，持久提交正是会话日志可重建的保证。拒绝"以 `attachment_id` 从其他工具寻址截图句柄"的方案，因为附件缝没有按 id 查询的能力；`ocr`/`describe` 标志将同一工作流并入一次调用。

## 后果

该缝不涉及持久化：请求携带原始光栅字节，结果携带文本或光栅字节，从不携带附件引用；工具层与 LLM 描述提供方负责附件提交。文本优先工具消除了 `read_image` 在纯文本路线上造成的硬失败，并让任何模型都能从图像文件走到可分析的文本。OCR 语言数据与浏览器二进制仍由部署拥有，因此裸组合加载时 OCR 处于远程获取模式，screenshot 在浏览器存在之前不可用。生成的目录（cordis surface、工具目录、模块图、能力缝、配置目录）与双语对覆盖了新的系列，无密钥测试在不需要真实 OCR 数据、浏览器或模型密钥的情况下覆盖 seam、提供方、工具与 Loader 组合。
