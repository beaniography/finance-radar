# Finance Radar（权威金融与科技投研龙虾 v2）

参考 `follow-builders` 的「确定性抓源与提示词解耦」架构，专为长期投资决策者打造，并与本地 Reading OS 的 **`reading-planner.md`**（总体阅读规划）及 **`book-coach.md`**（单书精读与防穿帮考评）双向深度联动。零第三方依赖，纯 Node.js 20+ 运行。

## 优先级与权威信源分层（`P1 > P2 > P3 > P4` + 可选 `follow-builders` AI 前沿）
1. **P1｜科技与 AI 产业投研 · 头部财报**（配额 7 条）：SEC EDGAR 官方 10-K/10-Q/8-K/20-F（NVDA/MSFT/AAPL/GOOGL/AMZN/META/TSM/AVGO/ORCL）、SemiAnalysis、Stratechery（L2 过滤纯体育文）、Fabricated Knowledge、Benedict Evans、Not Boring、CNBC Tech、Acquired / Invest Like the Best / All-In 播客
2. **P2｜美港 A 股市场 · 顶级机构/投资人备忘录**（配额 6 条）：SEC EDGAR（BRK-B 含 13F-HR / JPM / GS）、Financial Times Markets、The Economist Finance & Economics、Aswath Damodaran（L2 过滤课程通知）、Klement on Investing (CFA)、HKEX 港交所官方公告、Bloomberg Odd Lots、CNBC Finance、Oaktree/桥水/贝莱德公开备忘录、Reuters Markets
3. **P3｜宏观经济与全球央行政策**（配额 5 条）：美联储 FOMC 货币政策公告与官员讲话、日本央行 BoJ（L2 关键词白名单过滤）、BIS 国际清算银行（L2 过滤仅保留主要央行行长讲话 + 工作论文）、ECB 欧洲央行、St. Louis Fed FRED Blog、中国宏观与监管动态（央行/统计局/证监会/财政部）
4. **P4｜金融科技 · 量化 · 加密前沿**（配额 2 条）：Net Interest、Quantpedia、a16z Crypto
5. **🤖 AI Builders 前沿精选（可选 `--include-ai-builders`）**：直接同步 `zarazhangrui/follow-builders` 中央公共 Feed（X Builders 推文 + 官方工程博客 + AI 播客），无需额外 Key

## 与 `reading-planner.md` & `book-coach.md` 的 L2 双向联动
- **正向联动（Reading OS → 每日早报）**：`scripts/reading-bridge.mjs` 读取本地 `vault/data/`（并生成脱敏快照 `config/reading-context.json` 供云端 GitHub Actions 使用）：
  - 自动把每条金融情报映射到芒格 6 大学科 36 模型 ID；
  - 挑出最契合当前盲区与在读书目的 **1 篇 `book-coach` 今日精读推荐**（含估算门槛 `L1/L2/L3`、推荐模式 `①/②/③` 与 WIP/林迪配比防杂乱提示）；
  - 挑出与**当前在读经典书**模型重合的 **1~2 条 `book-coach` Level 3 实战考评素材**；
  - 早报末尾附 1 行 **`reading-planner` 体系脉搏**（当前 WIP、林迪经典占比、今日到期 SM-2 复习卡数）。
- **反向联动（每日早报 → `book-coach` / `reading-planner`）**：
  ```powershell
  node "D:\Reading_OS\finance-radar\scripts\bridge-to-reading.mjs" --list          # 查看今日早报编号与芒格模型映射
  node "D:\Reading_OS\finance-radar\scripts\bridge-to-reading.mjs" --pick 3        # 生成供 book-coach 分诊落账的 JSON 草稿
  node "D:\Reading_OS\finance-radar\scripts\bridge-to-reading.mjs" --exam-cases    # 取出今日匹配在读书目的 Level 3 实战考题
  node "D:\Reading_OS\finance-radar\scripts\bridge-to-reading.mjs" --sync-context  # 同步最新阅读进度到云端快照
  ```

## L2 硬审查闸门（代码强制）
- 白名单源 + 每源独立 `includeRegex` / `excludeTitleRegex` 噪音过滤 + 强制 `https://` 原文直达链接
- SHA-256 URL 去重账本（`state/seen-items.json`），30 天内绝不重复推送
- **防幻觉拦截**：若配置 LLM 做中文研判，输出阶段代码逐条核对 Markdown 中所有链接是否 100% 源自本次真实抓取池；一旦出现编造链接，自动降级为确定性结构化卡片，绝不把幻觉推到手机上

---

## 每天 09:00 推送手机的两种部署路径

### 路径 A（推荐｜电脑关机也 09:00 准时达）：GitHub Actions 云端 + 手机推送
1. 把 `D:\Reading_OS\finance-radar` 推到你的 GitHub 私有仓库（每月免费 2000 分钟，本龙虾每月仅耗 ~15 分钟）。
2. 在仓库 **Settings → Secrets and variables → Actions** 配置任意一个推送通道：
   - **飞书群自定义机器人 Webhook（最简）**：`FEISHU_WEBHOOK_URL`（必填）+ `FEISHU_WEBHOOK_SECRET`（推荐）
   - **或 飞书开放平台应用机器人**：`FEISHU_APP_ID` + `FEISHU_APP_SECRET` + `FEISHU_RECEIVE_ID`（`open_id` 或 `chat_id`）+ `FEISHU_RECEIVE_ID_TYPE`
   - **或 Telegram Bot**：`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`
3. （可选）配置 `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL` 开启 AI 深度中文研判（不填也能跑确定性结构化卡片）。
4. 在 Actions 手动点击 **Run workflow** 测试，此后每天北京时间 **08:50–09:00** 自动送达手机。

### 路径 B（零额外 LLM Key｜电脑开机时运行）：本机 Antigravity 定时自动化 + `lark-cli` / Webhook
在 Antigravity 创建 `CRON_TZ=Asia/Shanghai 0 9 * * *` 定时自动化，直接调用本机模型对 `run-daily.mjs --dry-run --include-ai-builders` 与 `follow-builders` 输出做深度中文研判，并通过已登录的飞书机器人推送到手机。

## 本地常用命令
```powershell
cd D:\Reading_OS\finance-radar
node scripts/run-daily.mjs --dry-run                        # 纯金融早报试跑
node scripts/run-daily.mjs --dry-run --include-ai-builders  # 金融 + AI Builders 融合早报试跑
```
