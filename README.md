# 批折子

把 Mac 上跑着的 Claude Code 装进手机：在安卓手机上看对话、批权限、收任务汇报、打卡。Claude 是办事的，你是批折子的。

Expo SDK 57 + React Native 写的安卓 App，手机和 Mac 之间只靠一个自建的 [ntfy](https://ntfy.sh) 频道通信，不需要公网暴露 Mac。

![界面截图：今日页](docs/颜色主题截图/1-今日.jpg)

## 能做什么

| 页面 | 作用 |
| --- | --- |
| 今日 | 每日打卡与待办，按分数记账，支持日常 / 单次 / 周常 |
| 对话 | 和 Mac 上的 Claude Code 会话聊天，流式输出、发图片和文件、在手机上允许或拒绝它要运行的命令 |
| 任务 | 看 Mac 上定时任务的汇报，失败和卡住的会标出来 |
| 审批 | 一键审批：Claude 要做敏感的事先发「奏折」，手机过指纹后用本机私钥签名批准，Mac 端验签才放行 |
| 密钥 | 把网站密码端到端加密后送进 Mac 的钥匙串，给自动登录用 |
| 设置 | ntfy 连接、黄 / 蓝主题、多台手机同步、数据备份、应用内更新 |

更多截图在 [docs/颜色主题截图](docs/颜色主题截图/)，各页面的设计说明在 [docs](docs/)。

## 先说清楚：这是半套东西

这个仓库只有**手机端**，以及配套的自建更新服务。Mac 上负责转发消息、管理会话、读写钥匙串的程序（代码和文档里叫 ntfy-claude、handsfree）是作者自用的另外两个项目，**没有包含在这里**。

所以直接装上能看到完整界面、能用「今日」打卡和本地数据，但「对话」「任务」「审批」「密钥」需要你自己在 Mac 上实现对端。协议不复杂，都写在代码注释和设计文档里：

- 消息格式与频道：[src/ntfy.ts](src/ntfy.ts)、[src/live.ts](src/live.ts)
- 一键审批的签名内容与验签：[docs/一键审批设计.md](docs/一键审批设计.md)、[src/approval.ts](src/approval.ts)，Mac 端参考实现 [scripts/ask_owner.py](scripts/ask_owner.py)
- 密码加密格式：[src/secret.ts](src/secret.ts)

## 跑起来

需要 Node 20+、JDK 17、Android SDK。

```bash
npm ci
cp .env.example .env    # 至少填 EXPO_PUBLIC_PZ_OWNER
npx expo start --web --port 8091   # 浏览器里预览界面
```

打一个能装到手机上的包见 [docs/部署.md](docs/部署.md)。

### 字体

界面用的方正兰亭黑是商业字体，不能随仓库分发，所以 `assets/fonts/` 是空的，**不放字体无法打包**。两个办法任选：

- 自己准备两个字重的字体文件，命名为 `assets/fonts/Lantinghei-Extralight.ttf` 和 `assets/fonts/Lantinghei-Demibold.ttf`（作者是从 macOS 自带的 `Lantinghei.ttc` 里取出来、按常用字裁剪的，仅限自己设备上使用）。
- 换成任意开源中文字体（如思源黑体），同样按上面两个文件名放进去，或改 [src/App.tsx](src/App.tsx) 里加载字体的那两行。

## 配置

所有因人而异的东西都在根目录的 `.env` 里（不进仓库），模板是 [.env.example](.env.example)：

| 配置 | 用途 | 什么时候要填 |
| --- | --- | --- |
| `EXPO_PUBLIC_PZ_OWNER` | 所有者名，签名和验签时的身份 | 总要填 |
| `PZ_SITE` 及几个更新地址、`PZ_CHANNEL` | 自建更新服务的地址和通道 | 发版时 |
| `PZ_DEPLOY_*`、`PZ_CADDY_SITE` | 更新服务所在的服务器 | 发版、部署服务器时 |
| `PZ_ANDROID_SDK`、`PZ_RELEASE_*`、`PZ_UPDATES_PRIVATE_KEY_FILE` | 本机 SDK、签名文件和私钥文件的**路径** | 发版时 |

`.env` 里只有地址和路径。真正的密钥（安装包签名的 keystore 及密码、热更新签名私钥）放在仓库外，由 `.env` 里的路径指过去。ntfy 的服务器、频道、账号密码不在这里，是装好 App 后在「设置」页里填的，存在手机上。

缺任何一项必填配置，脚本和 App 都会直接报错说明缺什么，不会悄悄用默认值。

## 自建更新（可选）

不想每次改完都重新装包的话，可以自己搭更新服务，一条命令发版：改了界面走热更新，改了原生部分走应用内下载安装包。服务端是一个只用 Python 标准库的小程序加 Caddy。

```bash
bash server/deploy.sh     # 部署 / 更新服务器端（幂等）
bash scripts/release.sh   # 发版：自动判断发热更新还是安装包
```

完整说明见 [docs/自动更新.md](docs/自动更新.md)。注意 [certs/certificate.pem](certs/certificate.pem) 是作者的热更新验签证书，你需要生成自己的证书和私钥替换掉它，否则你签的更新 App 不认。

## 目录

| 位置 | 内容 |
| --- | --- |
| `src/` | App 界面与逻辑 |
| `modules/pz-install/` | 应用内安装更新包的安卓原生模块 |
| `plugins/` | 打包时注入正式签名的 Expo 插件 |
| `scripts/` | 发版、打包、颜色检查、一键审批的 Mac 端脚本 |
| `server/` | 自建更新服务 |
| `docs/` | 设计文档与开发文档 |

## 许可

代码以 [MIT](LICENSE) 许可开源。`assets/` 里的插图大部分是 AI 生成的，少数健身动作图来自公有领域的 [free-exercise-db](https://github.com/yuhonas/free-exercise-db)（Unlicense），每张图的出处记在 [assets/fitness/moves.json](assets/fitness/moves.json) 里。
