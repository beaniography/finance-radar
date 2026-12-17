#!/usr/bin/env node
/**
 * Finance Radar — LLM Summarizer + Deterministic Structured Fallback
 * Integrates:
 *   - Authoritative financial tiers (P1 > P2 > P3 > P4) + optional follow-builders AI highlights
 *   - Reading OS Bridge (reading-planner.md WIP/Lindy/gaps + book-coach.md deep-read & Level 3 exam cases)
 *
 * Supports ANY OpenAI-compatible Chat Completions endpoint:
 *   - DeepSeek:    LLM_BASE_URL=https://api.deepseek.com/v1         LLM_MODEL=deepseek-chat
 *   - Gemini:      LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai  LLM_MODEL=gemini-2.5-flash
 *   - OpenAI:      LLM_BASE_URL=https://api.openai.com/v1           LLM_MODEL=gpt-4o-mini
 *   - SiliconFlow: LLM_BASE_URL=https://api.siliconflow.cn/v1       LLM_MODEL=Qwen/Qwen2.5-72B-Instruct
 */

import { readFile } from "fs/promises";
import { join } from "path";
import { RADAR_ROOT } from "./fetch-feeds.mjs";

function formatBeijingDate(date = new Date()) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).format(date);
}

function shortDate(iso) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function renderDeterministicFallback(items, byTier, sourcesConfig, reason = "", readingBridge = null) {
  const dateLabel = formatBeijingDate();
  const lines = [];
  lines.push(`**权威金融与科技投研早报｜${dateLabel}**`);
  if (reason) {
    lines.push(`> 模式：结构化确定性直出（${reason}）`);
  }
  lines.push("");

  // Executive Top 3: diversify across P1, P2, P3
  const top3 = [];
  const usedSources = new Set();
  for (const tier of ["P1_TECH_AI_EARNINGS", "P2_MARKETS_MEMOS", "P3_MACRO_CENTRAL_BANKS"]) {
    const pick = (byTier[tier] || []).find((it) => !usedSources.has(it.sourceId));
    if (pick) {
      top3.push(pick);
      usedSources.add(pick.sourceId);
    }
  }
  for (const it of items) {
    if (top3.length >= 3) break;
    if (!usedSources.has(it.sourceId)) {
      top3.push(it);
      usedSources.add(it.sourceId);
    }
  }
  if (top3.length > 0) {
    lines.push("**🔥 今日 3 条优先信号（按 P1 > P2 > P3 跨板块精选）**");
    top3.forEach((it, idx) => {
      const models = (it.readingTags?.mungerModelNames || []).slice(0, 2).join(" / ");
      const modelTag = models ? `｜模型：${models}` : "";
      lines.push(`${idx + 1}. **${it.title}**（${it.sourceName}${modelTag}） [原文](${it.url})`);
    });
    lines.push("");
  }

  for (const tier of sourcesConfig.priorityOrder) {
    const tierItems = byTier[tier] || [];
    if (tierItems.length === 0) continue;
    const label = sourcesConfig.tierMeta?.[tier]?.label || tier;
    lines.push(`**${label}**`);
    for (const it of tierItems) {
      const timeTag = it.publishedAt ? ` · ${shortDate(it.publishedAt)}` : "";
      const models = (it.readingTags?.mungerModelNames || []).slice(0, 2).join(" / ");
      const modelTag = models ? ` · 🏷️ ${models}` : "";
      const snip = it.snippet ? `\n   摘要：${it.snippet.slice(0, 100)}${it.snippet.length > 100 ? "..." : ""}` : "";
      lines.push(`- **${it.title}**（${it.sourceName}${timeTag}${modelTag}） [原文](${it.url})${snip}`);
    }
    lines.push("");
  }

  // Optional follow-builders AI Builders highlights
  const aiItems = byTier.AI_BUILDERS_FRONTIER || [];
  if (aiItems.length > 0) {
    lines.push("**🤖 AI Builders 前沿精选（同步自 follow-builders）**");
    for (const it of aiItems) {
      const snip = it.snippet ? `\n   摘要：${it.snippet.slice(0, 100)}${it.snippet.length > 100 ? "..." : ""}` : "";
      lines.push(`- **${it.title}**（${it.sourceName}） [原文](${it.url})${snip}`);
    }
    lines.push("");
  }

  // Bridge to book-coach.md & reading-planner.md
  const deepPick = readingBridge?.deepReadRecommendation || null;
  if (deepPick) {
    lines.push("**📚 与 `book-coach` 联动｜今日建议精读 1 篇深度材料**");
    lines.push(`- **${deepPick.title}**（来源：${deepPick.sourceName}｜门槛：${deepPick.estimatedDifficulty}）`);
    lines.push(`- 映射芒格模型：${(deepPick.mungerModelNames || []).join(" / ")}（\`${(deepPick.mungerModelIds || []).join("`, `")}\`）`);
    lines.push(`- 建议模式：${deepPick.recommendedModeLabel}｜${deepPick.triageGateHint}`);
    lines.push(`- 链接：[原文直达](${deepPick.url})`);
    lines.push("");
  }

  const examCases = readingBridge?.examTransferCases || [];
  if (examCases.length > 0) {
    lines.push("**🧪 与 `book-coach` 联动｜在读书目 Level 3 实战考评素材**");
    for (const ex of examCases) {
      lines.push(`- 关联在读：**${ex.targetBookTitle}**（模型：${ex.overlapModelNames.join(" / ")}）`);
      lines.push(`  案例：**${ex.title}**（${ex.sourceName}） [原文](${ex.url})`);
    }
    lines.push("");
  }

  const pulse = readingBridge?.plannerPulse || null;
  if (pulse) {
    lines.push("**🧭 与 `reading-planner` 联动｜防杂乱体系脉搏**");
    lines.push(
      `- 当前在读 WIP：**${pulse.wipSummary}**｜林迪配比：**${pulse.lindySummary}**｜今日到期 SM-2 复习卡：**${pulse.dueReviewsCount} 张**`,
    );
    if (pulse.activeTopicWatches?.length) {
      lines.push(`- 本期重点观察（来自交接总线）：${pulse.activeTopicWatches.map((w) => w.title).join("；")}`);
    }
    if (pulse.topGapModels?.length) {
      lines.push(`- 优先补课盲区：${pulse.topGapModels.join("；")}`);
    }
  }

  return lines.join("\n").trim();
}

export async function summarizeWithLLM(items, byTier, sourcesConfig, readingBridge = null) {
  const apiKey = process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || "";
  if (!apiKey) {
    return {
      mode: "deterministic_fallback",
      reason: "未配置 LLM_API_KEY，已自动切换为确定性结构化直出（配置后可开启 AI 深度研判）",
      markdown: renderDeterministicFallback(
        items,
        byTier,
        sourcesConfig,
        "未配置 LLM_API_KEY，配置后解锁 AI 深度研判",
        readingBridge,
      ),
    };
  }

  const baseUrl = (process.env.LLM_BASE_URL || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const model = process.env.LLM_MODEL || "deepseek-chat";
  const systemPrompt = await readFile(join(RADAR_ROOT, "prompts", "digest-system.md"), "utf-8");

  const tierList = [...sourcesConfig.priorityOrder];
  if ((byTier.AI_BUILDERS_FRONTIER || []).length > 0) {
    tierList.push("AI_BUILDERS_FRONTIER");
  }

  const payloadForLLM = {
    todayBeijing: formatBeijingDate(),
    readingOSBridge: readingBridge,
    priorityOrder: tierList.map((t) => ({
      tier: t,
      label:
        t === "AI_BUILDERS_FRONTIER"
          ? "AI Builders 前沿精选（follow-builders）"
          : sourcesConfig.tierMeta?.[t]?.label || t,
      items: (byTier[t] || []).map((i) => ({
        title: i.title,
        sourceName: i.sourceName,
        kind: i.kind,
        publishedAt: i.publishedAt,
        deepReadCandidate: i.deepReadCandidate,
        mungerModels: i.readingTags?.mungerModelNames || [],
        mungerModelIds: i.readingTags?.mungerModelIds || [],
        url: i.url,
        snippet: i.snippet,
      })),
    })),
  };

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `以下是今日确定性抓取并完成去重白名单校验、且已匹配个人 Reading OS 芒格网格的权威金融与科技投研情报 JSON。请严格按照系统指令生成中文早报（每个条目必须原样附上 JSON 中的 url）：\n\n${JSON.stringify(payloadForLLM, null, 2)}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error("LLM returned empty content");

    return {
      mode: "llm",
      model,
      markdown: content,
    };
  } catch (err) {
    return {
      mode: "deterministic_fallback",
      reason: `LLM 调用失败已降级（${err.message}）`,
      markdown: renderDeterministicFallback(
        items,
        byTier,
        sourcesConfig,
        `LLM 异常降级：${err.message.slice(0, 60)}`,
        readingBridge,
      ),
    };
  }
}
