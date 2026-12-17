#!/usr/bin/env node
/**
 * Finance Radar -> Reading OS Interactive CLI Bridge
 * Used by reading-planner.md, book-coach.md, and intel-digest.md to:
 *   --sync-context       Refresh config/reading-context.json from local vault/data/
 *   --list               List today's digest items with index #, Munger models & deep-read flags
 *   --pick <idx|uid>     Generate a ready-to-confirm triage JSON draft for book-coach / reading-cli.mjs
 *   --exam-cases         Show today's best real-world Level 3 transfer exam cases for active books
 */

import { readFile } from "fs/promises";
import { existsSync } from "fs";
import { join } from "path";
import { RADAR_ROOT } from "./fetch-feeds.mjs";
import { loadReadingContext } from "./reading-bridge.mjs";

const LATEST_JSON = join(RADAR_ROOT, "output", "latest-digest.json");

function slugify(str = "") {
  const ascii = str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return ascii || "item";
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes("--sync-context")) {
    const ctx = await loadReadingContext({ syncSnapshot: true });
    if (!ctx) {
      console.error(JSON.stringify({ ok: false, error: "未找到本地 D:\\Reading_OS\\vault\\data 数据文件" }));
      process.exit(1);
    }
    console.log(
      JSON.stringify(
        {
          ok: true,
          syncedAt: ctx.syncedAt,
          wip: ctx.wip,
          lindyBalance: ctx.lindyBalance,
          dueReviewsCount: ctx.dueReviewsCount,
          activeBooks: ctx.activeBooks.map((b) => ({ id: b.id, title: b.title, readingMode: b.readingMode })),
          topGapModels: ctx.topGapModels.slice(0, 4).map((g) => `${g.modelId} (${g.modelName})`),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!existsSync(LATEST_JSON)) {
    console.error(JSON.stringify({ ok: false, error: "尚未生成 output/latest-digest.json，请先运行 run-daily.mjs --dry-run" }));
    process.exit(1);
  }

  const latest = JSON.parse(await readFile(LATEST_JSON, "utf-8"));
  const items = latest.items || [];

  if (args.includes("--exam-cases")) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dateBeijing: latest.dateBeijing,
          plannerPulse: latest.readingBridge?.plannerPulse || null,
          examTransferCases: latest.readingBridge?.examTransferCases || [],
          deepReadRecommendation: latest.readingBridge?.deepReadRecommendation || null,
        },
        null,
        2,
      ),
    );
    return;
  }

  const pickIdx = args.indexOf("--pick");
  if (pickIdx !== -1 && args[pickIdx + 1]) {
    const selector = args[pickIdx + 1];
    let target = null;
    if (/^\d+$/.test(selector)) {
      target = items[Number(selector) - 1] || null;
    } else {
      target = items.find((i) => i.uid === selector || i.uid.startsWith(selector)) || null;
    }
    if (!target) {
      console.error(JSON.stringify({ ok: false, error: `未找到编号或 UID 为 ${selector} 的条目` }));
      process.exit(1);
    }

    const dateTag = (latest.dateBeijing || new Date().toISOString().slice(0, 10)).replace(/-/g, "");
    const tags = target.readingTags || {};
    const triageDraft = {
      id: `fr-${dateTag}-${slugify(target.sourceId)}-${target.uid.slice(0, 6)}`,
      title: target.title,
      author: target.sourceName,
      sourceUrl: target.url,
      category: "frontier",
      materialType:
        target.kind === "podcast"
          ? "podcast"
          : target.kind === "sec_filing"
            ? "filing"
            : target.kind === "investor_memo" || target.kind === "deep_research"
              ? "report"
              : "article",
      difficulty: tags.estimatedDifficulty || "L2",
      estimatedMinutes: tags.estimatedDifficulty === "L3" ? 60 : 30,
      coreThesis: target.snippet || target.title,
      modelIds: tags.mungerModelIds || ["fe-expectation-gap"],
      decision: "evergreen",
      readingMode: tags.recommendedMode || "pre_digested",
    };

    console.log(
      JSON.stringify(
        {
          ok: true,
          note: "请由 book-coach 向用户呈现完整 4 段分诊卡并确认 decision (read_now/evergreen/discard) 与 readingMode 后，再调用 reading-cli.mjs triage-add 落账。",
          sourceItem: target,
          triageDraft,
        },
        null,
        2,
      ),
    );
    return;
  }

  // Default: --list
  const list = items.map((it, idx) => ({
    index: idx + 1,
    uid: it.uid,
    tier: it.tier,
    sourceName: it.sourceName,
    title: it.title,
    url: it.url,
    deepReadCandidate: it.deepReadCandidate,
    mungerModelIds: it.readingTags?.mungerModelIds || [],
    activeBookMatches: (it.readingTags?.activeBookMatches || []).map((m) => m.bookTitle),
    estimatedDifficulty: it.readingTags?.estimatedDifficulty || "L2",
    recommendedMode: it.readingTags?.recommendedMode || "pre_digested",
  }));

  console.log(
    JSON.stringify(
      {
        ok: true,
        dateBeijing: latest.dateBeijing,
        totalItems: list.length,
        deepReadRecommendation: latest.readingBridge?.deepReadRecommendation || null,
        plannerPulse: latest.readingBridge?.plannerPulse || null,
        items: list,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
});
