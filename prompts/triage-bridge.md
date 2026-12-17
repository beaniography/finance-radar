# Finance Radar <-> Reading OS（`reading-planner` & `book-coach`）桥接指令

## 一、从手机早报一键送入 `book-coach` 分诊精读
当用户在手机早报里看到某条感兴趣的深度研报、机构备忘录、SEC 财报或播客，回来对 `book-coach` 说「精读今天早报推荐的那篇」或「精读今天早报第 3 条」时：
1. 运行确定性桥接脚本获取结构化元数据与预填芒格模型：
   ```powershell
   node "D:\Reading_OS\finance-radar\scripts\bridge-to-reading.mjs" --list
   node "D:\Reading_OS\finance-radar\scripts\bridge-to-reading.mjs" --pick <编号或uid>
   ```
2. `book-coach` 按「第一阶段：单篇过滤分诊」输出 4 段分诊卡（核心观点 + 门槛 + 芒格模型 + 裁决建议），结合 `reading-cli.mjs status` 的 WIP 与林迪配比让用户拍板（`read_now` / `evergreen` / `discard`）。
3. 用户确认后，再通过 `reading-cli.mjs triage-add` 落账，严禁跳过分诊直接灌输长篇大论。

## 二、为 `book-coach` 提供 Level 3 实战迁移考题
当用户在 `book-coach` 读完一本书进入「第三阶段：四级防穿帮考评」的 Level 3 实战迁移关时：
```powershell
node "D:\Reading_OS\finance-radar\scripts\bridge-to-reading.mjs" --exam-cases
```
直接取出与当前在读书目芒格模型重合的当日真实财报/机构备忘录/央行政策作为现场考题。

## 三、与 `reading-planner` 双向同步上下文
每当 `reading-planner` 调整了季度主线、学科权重、芒格模型，或 `book-coach` 变更了在读书目/完成了考评后，运行：
```powershell
node "D:\Reading_OS\finance-radar\scripts\bridge-to-reading.mjs" --sync-context
```
刷新 `finance-radar/config/reading-context.json`，使每日 09:00 早报（含 GitHub Actions 云端运行）始终贴合用户最新的阅读进度与芒格盲区。
