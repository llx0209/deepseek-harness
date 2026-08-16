# @deepseek-ai/dsh-vision-local

[English](README.md) | 中文

视觉能力缝（`ctx.vision`）的本地提供方：进程内光栅头部检查，零运行时依赖，外加通过 tesseract.js WASM 引擎进行文本识别。

## 提供方（`local`）

以提供方 id `local` 注册到 `ctx.vision`，提供 `inspect` 与 `ocr`。

`inspect` 直接解析 PNG、JPEG、WebP 与 GIF 的结构——格式、尺寸、字节长度、动画、颜色表示、位深与帧数——无需任何图像编解码器依赖。

`ocr` 以 LSTM 模式运行 tesseract.js，每次调用一个 worker。引擎不自带语言数据：未配置 `ocrLangPath` 时，首次使用会从 tesseract.js 的远程源获取 `<lang>.traineddata`；配置了 `ocrLangPath` 时，要求本地存在 `<lang>.traineddata` 文件，文件缺失时报告自身不可用。

## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `ocrLang` | `eng` | 默认 traineddata 语言代码。 |
| `ocrLangPath` | 未设置 | 存放 `<lang>.traineddata` 的本地目录；未设置时选择远程获取模式。 |

## 模型体验

间接地，经由 `dsh-tool-vision` 呈现本提供方计算出的结构事实与识别文本，而本提供方本身不贡献任何提示词或 schema。

#### KV 缓存效果

无直接失效；识别文本与事实以普通工具结果文本的形式进入请求。

## 已知局限与后续工作

- **每次调用创建 worker** — 每次 `ocr` 调用都会创建并终止一个 Tesseract worker，预热开销数秒；在调用量证明生命周期复杂度合理之前，暂不做 worker 池。
- **远程获取模式需要网络** — 未配置 `ocrLangPath` 时，首次识别会下载语言数据；离线部署必须配置本地路径。
- **仅头部检查** — `inspect` 只读取结构，不读取像素；主色调与直方图分析留待后续。
