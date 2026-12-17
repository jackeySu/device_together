# 构建与测试

以下命令均从仓库根目录执行。在 macOS 上准备 Node.js 24+、OpenSSL。先按 [快速开始](../README.md) 完成首次启动，核实目标地址和证书。

## 配置

| 配置 | 默认值 | 作用 |
| --- | --- | --- |
| DT_IP | 读取 .dt-ip，否则 127.0.0.1 | 监听的私有 IPv4 地址。环境变量优先 |
| DT_PORT | 8443 | HTTPS 端口。建议用默认端口，其他端口依赖客户端内置地址回退 |
| DT_HOME | ~/DeviceTogether | 含 Private 和 Shared 的数据目录，建议绝对路径 |
| DT_NAME | 主机 | 工作台设备名 |
| DT_PROJECTS | ~/codexProject | 本机 Git 项目所在的父目录 |
| CODEX_HOME | ~/.codex | 本机 Codex 索引位置 |
| DT_CODEX | 自动检测 | Node.js 端的 Codex CLI 路径 |

Start.command 与两个构建脚本共用 host/config.sh。直接运行 `node hub.mjs` 时需自行设置环境变量。构建时与首次启动时应使用相同的地址、端口和数据目录。GUI 应用不会自动继承终端里的所有环境变量。

## 菜单栏主机

安装 Xcode 命令行工具，确认 `swiftc`、`plutil`、`codesign` 可用。

```sh
sh host/build.sh
open dist
```

停止终端中的服务，再把 Device Together Host.app 复制到自己的应用程序目录并双击。菜单栏 DT 可打开网页、审批、查看共享目录、重启或退出。日志在数据目录的 Private/host.log。主机不自动注册登录项。

应用负责启动本地 Node.js 子进程。构建时会记录当前仓库、Node.js、数据目录及监听地址。不要删除项目源文件。移动仓库、升级导致 Node 路径变化或更换地址后需重新构建。不要公开分发此应用。

## 客户端

准备 client/go.mod 指定的 Go 工具链和 macOS 的 lipo、ditto。首次构建需下载 Go 模块。确认主机已生成 Private/cert.pem。

```sh
sh client/build.sh
```

构建结果为 dist/DeviceTogether-Mac.zip（arm64 与 amd64）和 dist/DeviceTogether-Windows-x64.exe。网页从 dist 提供下载，无需复制到 Shared。程序包含当前主机地址和公开证书，不包含 TLS 私钥、访问码或预授权令牌。不要把定制包作为通用发行包上传。

## 代码导航

| 文件 | 职责 |
| --- | --- |
| hub.mjs、lan.mjs | HTTPS、文件中转、设备状态和局域网缓存 |
| access.mjs、membership.mjs | 浏览器登录、二维码、电脑配对与授权 |
| agent.mjs | 主机 Codex 接口与旧版手动配对兼容逻辑 |
| host/、client/ | Swift 菜单栏主机与 Go 桌面客户端 |
| web/ | 工作台、审批、登录管理和对话页面 |
| vendor/ | 二维码组件及上游许可 |

## 测试

使用临时目录、合成会话和本地测试端口。测试启动前确保端口可用。Go 连接测试会发出局域网发现广播。浏览器测试需 Google Chrome 和下列开发依赖。

```sh
node --test lan.test.mjs
(cd client && go test ./...)
node client/native.test.cjs

npm install --no-save --no-package-lock playwright-core jsqr
node access.test.cjs
node join.test.cjs
```

以下测试还需要本机兼容的 Codex CLI。入队测试需要桌面应用已打开。Python 探针用于检查版本兼容性，非运行必需。

```sh
node test.mjs
DT_UI_TEST=./chat.test.cjs node test.mjs
python3 settings_test.py
python3 probe.py
```

## 公开发布前

只发布源码和脱敏文档。检查 `git ls-files`、提交身份及完整历史。不要添加本机配置、系统账号脚本、构建物、证书、运行数据库、日志、聊天内容或测试数据目录。保留根目录的 MIT 许可证与第三方许可，并在目标操作系统完成首次安装、登录自启和卸载验证。
