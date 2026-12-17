#!/usr/bin/env node
/**
 * Finance Radar — Daily End-to-End Pipeline (v2 with Reading OS Bridge & Multi-Channel Push)
 * Flow:
 *   1. Load Reading OS Context (live vault/data/*.json locally -> syncs config/reading-context.json for cloud)
 *   2. Deterministic Fetch (SEC EDGAR + Authoritative Financial RSS/Atom + optional follow-builders AI highlights)
 *   3. L2 Input Validation Gate (Whitelist + HTTPS URL + Schema)
 *   4. Reading OS Bridge Enrichment (Munger 36-model tagging + book-coach deep-read & Level 3 exam match + reading-planner pulse)
 *   5. LLM Summarize (or Zero-Key Deterministic Structured Fallback)
 *   6. L2 Output Anti-Hallucination Gate (100% URL citation check; auto-fallback if violated)
 *   7. Save output/latest-digest.{json,md} (consumed directly by reading-planner.md & book-coach.md!)
 *   8. Deliver to configured mobile channel(s): Feishu Webhook / Feishu App Bot / Telegram (unless --dry-run)
 *   9. Persist state/seen-items.json (when delivered or --commit-state)
 */

import { writeFile, mkdir } from "fs/promises";
import { join } from "path";
import { fetchAllFinanceFeeds, saveSeenState, RADAR_ROOT } from "./fetch-feeds.mjs";
import { validateInputItems, validateDigestMarkdown } from "./validate-digest.mjs";
import { loadReadingContext, buildReadingBridge } from "./reading-bridge.mjs";
import { summarizeWithLLM, renderDeterministicFallback } from "./summarize.mjs";
import { deliverConfiguredChannels } from "./deliver-feishu.mjs";

function beijingDateStr() {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date())
    .replace(/\//g, "-");
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run") || process.env.DRY_RUN === "true";
  const ignoreSeen = args.has("--ignore-seen");
  const commitState = args.has("--commit-state");
  const includeAiBuilders =
    args.has("--include-ai-builders") || process.env.INCLUDE_AI_BUILDERS === "true";

  // 1. Load Reading OS Context (syncs cloud snapshot when running inside D:\Reading_OS)
  const readingContext = await loadReadingContext({ syncSnapshot: true });

  // 2. Fetch
  const fetched = await fetchAllFinanceFeeds({ ignoreSeen, includeAiBuilders });

  // 3. L2 Input Gate
  const inputGate = validateInputItems(fetched.items, fetched.sourcesConfig);
  const passedItems = inputGate.passed;

  const outputDir = join(RADAR_ROOT, "output");
  await mkdir(outputDir, { recursive: true });

  if (passedItems.length === 0) {
    const emptyReport = {
      status: "no_new_items",
      generatedAt: new Date().toISOString(),
      dryRun,
      includeAiBuilders,
      fetchStats: fetched.stats,
      errors: fetched.errors,
    };
    await writeFile(join(outputDir, "latest-digest.json"), JSON.stringify(emptyReport, null, 2) + "\n", "utf-8");
    console.log(JSON.stringify(emptyReport, null, 2));
    return;
  }

  // 4. Reading OS Bridge Enrichment
  const { enrichedItems, readingBridge } = buildReadingBridge(passedItems, readingContext);

  const byTier = {};
  for (const tier of fetched.sourcesConfig.priorityOrder) {
    byTier[tier] = enrichedItems.filter((i) => i.tier === tier);
  }
  if (includeAiBuilders) {
    byTier.AI_BUILDERS_FRONTIER = enrichedItems.filter((i) => i.tier === "AI_BUILDERS_FRONTIER");
  }

  // 5. Summarize
  let summaryResult = await summarizeWithLLM(enrichedItems, byTier, fetched.sourcesConfig, readingBridge);

  // 6. L2 Output Gate (anti-hallucination URL check)
  let outputGate = validateDigestMarkdown(summaryResult.markdown, enrichedItems);
  if (!outputGate.passed) {
    const fallbackReason = `L2 输出闸门拦截 LLM 异常（${outputGate.violations.join("; ")}），已自动回退确定性直出`;
    summaryResult = {
      mode: "l2_guard_fallback",
      reason: fallbackReason,
      markdown: renderDeterministicFallback(
        enrichedItems,
        byTier,
        fetched.sourcesConfig,
        fallbackReason,
        readingBridge,
      ),
    };
    outputGate = validateDigestMarkdown(summaryResult.markdown, enrichedItems);
  }

  // 7. Save latest outputs for reading-planner.md & book-coach.md bridge
  const dateStr = beijingDateStr();
  const cardTitle = includeAiBuilders
    ? `金融与 AI 前沿投研早报｜${dateStr}`
    : `权威金融与科技投研早报｜${dateStr}`;
  const pulseNote = readingBridge.plannerPulse
    ? ` · WIP ${readingBridge.plannerPulse.wipSummary} · 到期复习 ${readingBridge.plannerPulse.dueReviewsCount}`
    : "";
  const footerNote = `Finance Radar L2 校验通过 · 收录 ${enrichedItems.length} 条权威源（0 幻觉链接）${pulseNote} · 发给 book-coach 一键分诊`;

  const artifact = {
    status: "ok",
    dateBeijing: dateStr,
    generatedAt: new Date().toISOString(),
    dryRun,
    includeAiBuilders,
    summaryMode: summaryResult.mode,
    summaryReason: summaryResult.reason || null,
    fetchStats: fetched.stats,
    inputGate: { passedCount: enrichedItems.length, rejectedCount: inputGate.rejected.length },
    outputGate,
    errors: fetched.errors,
    readingBridge,
    items: enrichedItems,
    markdown: summaryResult.markdown,
  };

  await writeFile(join(outputDir, "latest-digest.json"), JSON.stringify(artifact, null, 2) + "\n", "utf-8");
  await writeFile(join(outputDir, "latest-digest.md"), summaryResult.markdown + "\n", "utf-8");

  // 8. Deliver to configured mobile channel(s)
  let delivery = { skipped: true, reason: "dry_run" };
  if (!dryRun) {
    delivery = await deliverConfiguredChannels({
      title: cardTitle,
      markdown: summaryResult.markdown,
      footerNote,
    });
  }

  // 9. Persist seen state (only when delivered or explicitly requested)
  let stateSaved = false;
  if (!dryRun || commitState) {
    await saveSeenState(fetched.state, enrichedItems);
    stateSaved = true;
  }

  console.log(
    JSON.stringify(
      {
        status: "ok",
        dateBeijing: dateStr,
        dryRun,
        includeAiBuilders,
        summaryMode: summaryResult.mode,
        itemsSelected: enrichedItems.length,
        perTier: fetched.stats.perTier,
        readingContextSource: readingContext?.source || "none",
        deepReadPick: readingBridge.deepReadRecommendation?.title || null,
        examTransferCount: readingBridge.examTransferCases.length,
        outputGatePassed: outputGate.passed,
        citedUrls: outputGate.metrics.citedUrlCount,
        delivery,
        stateSaved,
        nonFatalErrors: fetched.errors.length,
        errors: fetched.errors,
        previewFile: join(outputDir, "latest-digest.md"),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(JSON.stringify({ status: "error", message: err.message }));
  process.exit(1);
});
