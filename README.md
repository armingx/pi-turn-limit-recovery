# Pi Turn Limit Recovery

面向 Pi 的 provider 无关扩展：当模型明确报告**会话轮次／回复轮数超限**时，自动压缩当前任务上下文并继续运行。正常请求和其他错误保持原样。

## 为什么是 Pi 扩展，而不是 Magpie middleware

Magpie 的 gateway middleware 能改写请求和响应，但不能在上游错误后重新发起同一次模型调用。Magpie 官方文档说明每个客户端请求只发起一次模型请求，后续 inference/tool 回合由客户端负责：

- [Gateway middleware runtime path](https://github.com/yetone/magpie/blob/main/docs/subsystems/gateway-middleware.md#runtime-path)
- [Asynchronous gateway hooks](https://github.com/yetone/magpie/blob/main/docs/subsystems/gateway-request-hooks.md)

因此，Pi 扩展在 Pi 原生重试和压缩恢复结束后，通过 Pi 的 agent boundary 继续当前任务。处理逻辑不绑定任何一家服务商，可用于 Pi 当前选择的模型；其他错误不会触发。

## 行为

1. 仅匹配明确的轮次限制错误，例如 `session_turn_limit_exceeded`、明确的 `turn/round limit exceeded`，以及明确说明轮次上限的中文错误。
2. 等待 Pi 已有的重试处理结束；不拦截正常响应，不改模型、provider、Magpie 分组或全局 compaction 设置。
3. 使用 Pi 当前选中的模型对会话历史生成一条任务摘要，过滤掉本次失败的错误响应。摘要保留原始目标、用户纠正、约束、精确值、已完成操作与待办。
4. 在当前 session 中追加自包含的 compaction 条目和隐藏的续接指令，再由 Pi 继续下一次模型请求。原始 transcript 仍保存在 session 文件中；只是后续模型请求改用摘要，不回放已完成的工具调用。
5. 每个用户任务最多自动恢复 **3 次**。用户新输入、切换模型、切换分支或开始新 session 时重置预算；达到上限或摘要失败时停止并提示，不无限重试。

## 安装

```sh
pi install git:github.com/armingx/pi-turn-limit-recovery
```

安装后重启 Pi 或执行 `/reload`。移除：

```sh
pi remove git:github.com/armingx/pi-turn-limit-recovery
```

## 边界与安全

- 这是 **Pi 扩展**，不是 Magpie 插件；只覆盖经 Pi 发出的对话，不覆盖其他未运行该扩展的客户端。
- 只处理有明确轮次限制信号的错误。普通 HTTP 400、限流、余额不足、token/context window 超限、鉴权失败和网络错误不触发。
- 如果服务端限制的是与请求历史无关的账号累计请求数或固定 session ID 的生命周期，压缩 prompt 历史无法解除该服务端限制。
- 自动恢复会额外发起一次摘要请求，并在摘要成功后继续原任务；摘要失败时不会再发送任务请求。
- 摘要由模型生成，无法保证逐字保留全部细节。扩展会优先保留用户要求、纠正、约束、当前状态和未完成工作；原始 transcript 仍可在 Pi session 中查阅。
- 扩展读取当前 session 的模型上下文，并在触发恢复时把它发送给 Pi 当前选择的模型做摘要。这与普通对话/手动压缩使用同一服务商链路；不会向额外服务发送遥测。
- 恢复预算保存在当前扩展进程内；Pi 重启或 `/reload` 后预算重置。

## 开发

这是无额外运行时依赖的 Pi package。入口为 `index.js`，错误匹配和对话序列化位于 `lib/`。运行 `npm test` 可执行离线单元与扩展边界测试。
