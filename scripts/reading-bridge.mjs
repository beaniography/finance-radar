#!/usr/bin/env node
/**
 * Finance Radar <-> Reading OS Deterministic L2 Bridge
 * Connects finance-radar with:
 *   - reading-planner.md (Munger 36-model blind spots, WIP <= 3, Lindy 70/30, quarterly questions)
 *   - book-coach.md (Daily deep-read pick with mode/difficulty + Level 3 real-world exam transfer cases)
 *
 * When running locally inside D:\Reading_OS, reads live vault/data/*.json and refreshes
 * config/reading-context.json (a sanitized, path-free snapshot for GitHub Actions cloud runs).
 */

import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { dirname, join, resolve } from "path";
import { RADAR_ROOT } from "./fetch-feeds.mjs";

const VAULT_DATA_DIR = resolve(RADAR_ROOT, "..", "vault", "data");
const SNAPSHOT_PATH = join(RADAR_ROOT, "config", "reading-context.json");

// Deterministic keyword rules mapping real financial news -> Munger 36 modelIds
const MODEL_RULES = [
  {
    id: "fe-credit-liquidity-cycle",
    re: /\b(fed|fomc|ecb|boj|pboc|central bank|interest rate|yield|liquidity|credit|inflation|monetary policy|flow of funds|treasury|bond|debt|deflation|quantitative|rate cut|rate hike)\b|央行|降准|降息|LPR|流动性|利率|通胀|信用|国债|货币政策/i,
  },
  {
    id: "fe-capital-cycle",
    re: /\b(capex|buildout|data center|foundry|fab|tsmc|semiconductor|chip|gpu|hbm|cowos|supply|capacity|overbuild|infrastructure|power grid|energy)\b|资本开支|算力|晶圆|半导体|产能|供给/i,
  },
  {
    id: "fe-moat-unit-econ",
    re: /\b(moat|pricing power|margin|roic|unit economics|switching cost|network effect|aws|cloud|distribution|bundle|platform|ecosystem|monopoly)\b|护城河|定价权|毛利率|云服务|平台/i,
  },
  {
    id: "fe-valuation-dcf",
    re: /\b(valuation|dcf|cash flow|fcf|multiple|p\/e|equity risk premium|earnings|10-k|10-q|20-f|damodaran|dividend|buyback)\b|估值|现金流|财报|市盈率|分红|回购/i,
  },
  {
    id: "fe-expectation-gap",
    re: /\b(outlook|consensus|guidance|surprise|beat|miss|priced in|repricing|narrative|forecast|expectations?)\b|预期|指引|展望|共识/i,
  },
  {
    id: "fe-incentives",
    re: /\b(incentive|governance|compensation|agency|insider|activist|shareholder|buyback|berkshire|13f|ceo|board|private equity|private credit)\b|激励|治理|股东|增持|回购|机构/i,
  },
  {
    id: "fe-asymmetry",
    re: /\b(hedge|volatility|downside|tail risk|asymmetry|convex|crisis|margin of safety|oaktree|risk-adjusted|drawdown)\b|对冲|波动率|下行风险|安全边际|回撤/i,
  },
  {
    id: "fe-opportunity-cost",
    re: /\b(capital allocation|portfolio|asset allocation|rebalance|hurdle rate|opportunity cost|buy vs build)\b|资本配置|资产配置|组合/i,
  },
  {
    id: "sp-bottleneck-toc",
    re: /\b(bottleneck|power limit|grid|packaging|cowos|euv|lithography|supply chain|shortage|constraint|chokepoint)\b|瓶颈|电力|供应链|短缺/i,
  },
  {
    id: "sp-feedback-loops",
    re: /\b(feedback loop|flywheel|lag|contagion|systemic|plumbing|repo|clearing|futures|settlement)\b|反馈|传导|期货|清算|时滞/i,
  },
  {
    id: "hg-geopolitics-regulation",
    re: /\b(regulate|regulation|antitrust|ftc|tariff|sanction|export control|china|geopolitic|oil tanker|drone|middle east|sec|csrc|hkex|basel|policy)\b|监管|反垄断|关税|出口管制|证监会|港交所|地缘|制裁/i,
  },
  {
    id: "hg-tech-bubble-history",
    re: /\b(bubble|mania|ai buildout|transition period|paradigm|boom|bust|dot-com|railroad|cycle)\b|泡沫|周期|狂热/i,
  },
  {
    id: "be-red-queen",
    re: /\b(arms race|open source|open vs\.? closed|model race|frontier model|claude|openai|gemini|anthropic|meta ai|competition)\b|军备赛|开源|大模型竞争/i,
  },
  {
    id: "be-path-dependence",
    re: /\b(cuda|lock-in|standard|legacy|switching|ecosystem|widget|agent)\b|锁定|生态|标准/i,
  },
  {
    id: "mp-power-law-fat-tail",
    re: /\b(fat tail|tail|power law|winner-take-all|extreme|crash|black swan|rsi|quant)\b|肥尾|量化|极端|幂律/i,
  },
  {
    id: "pc-social-proof",
    re: /\b(herd|crowded|consensus|sentiment|panic|euphoria|fomo|retail)\b|羊群|情绪|拥挤/i,
  },
  {
    id: "pc-narrative-fallacy",
    re: /\b(narrative|story|hype|ridicule|meme|headline)\b|叙事|炒作/i,
  },
];

function todayBeijingISO() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
}

async function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(await readFile(filePath, "utf-8"));
  } catch {
    return null;
  }
}

function computeTopGapModels(config, lattice, topN = 6) {
  const domainMap = new Map(
    (lattice.domains || []).map((d) => [d.id, { ...d, total: 0, internalized: 0, battle_tested: 0 }]),
  );
  for (const m of lattice.models || []) {
    const entry = domainMap.get(m.domain);
    if (!entry) continue;
    entry.total++;
    if (m.status === "internalized") entry.internalized++;
    if (m.status === "battle_tested") entry.battle_tested++;
  }
  const domainCov = new Map(
    [...domainMap.values()].map((d) => [
      d.id,
      { ...d, coveragePct: d.total ? Math.round(((d.internalized + d.battle_tested) / d.total) * 100) : 0 },
    ]),
  );

  const scored = (lattice.models || [])
    .filter((m) => m.status !== "battle_tested")
    .map((m) => {
      const dom = domainCov.get(m.domain);
      const weight = config.domainWeights?.[m.domain] ?? dom?.weight ?? 1.0;
      const statusBonus = m.status === "unexplored" ? 1.4 : m.status === "learning" ? 1.15 : 0.6;
      const domainGapFactor = dom ? 1 + (100 - dom.coveragePct) / 100 : 1.5;
      return {
        modelId: m.id,
        modelName: m.name,
        domainId: m.domain,
        domainName: dom?.name || m.domain,
        status: m.status,
        priorityScore: Number((weight * statusBonus * domainGapFactor).toFixed(3)),
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const picked = [];
  const perDomain = {};
  for (const cand of scored) {
    if (picked.length >= topN) break;
    if ((perDomain[cand.domainId] || 0) >= 2) continue;
    picked.push(cand);
    perDomain[cand.domainId] = (perDomain[cand.domainId] || 0) + 1;
  }
  return picked;
}

export async function loadReadingContext({ syncSnapshot = true } = {}) {
  const config = await readJsonSafe(join(VAULT_DATA_DIR, "config.json"));
  const lattice = await readJsonSafe(join(VAULT_DATA_DIR, "lattice-models.json"));
  const ledger = await readJsonSafe(join(VAULT_DATA_DIR, "reading-ledger.json"));
  const reviews = await readJsonSafe(join(VAULT_DATA_DIR, "review-queue.json"));
  const handoffs = await readJsonSafe(join(VAULT_DATA_DIR, "handoff-queue.json"));

  if (config && lattice && ledger) {
    const items = ledger.items || [];
    const active = items.filter((i) => i.status === "active");
    const completed = items.filter((i) => i.status === "completed");
    const substantive = [...active, ...completed];
    const classicCount = substantive.filter((i) => i.category === "classic").length;
    const frontierCount = substantive.filter((i) => i.category === "frontier").length;
    const classicRatio = substantive.length ? Number((classicCount / substantive.length).toFixed(2)) : null;
    const frontierRatio = substantive.length ? Number((frontierCount / substantive.length).toFixed(2)) : null;

    const today = todayBeijingISO();
    const dueCards = (reviews?.cards || []).filter((c) => c.nextReviewDate <= today);
    const maxActiveWip = config.gates?.maxActiveWip ?? 3;
    const maxFrontierRatio = config.gates?.maxFrontierRatio ?? 0.3;

    const modelNameMap = Object.fromEntries((lattice.models || []).map((m) => [m.id, m.name]));
    const pendingTopicWatches = (handoffs?.items || [])
      .filter((h) => h.status === "pending" && h.to === "intel-digest" && h.type === "topic_watch")
      .map((h) => ({
        hid: h.hid,
        from: h.from,
        title: h.title,
        modelIds: h.modelIds || [],
        note: h.note || "",
      }));

    const snapshot = {
      version: "1.1.0",
      syncedAt: new Date().toISOString(),
      source: "live_vault",
      ownerTrack: config.ownerTrack || "",
      quarterGoal: config.quarterGoal || "",
      quarterCoreQuestions: config.quarterCoreQuestions || [],
      wip: {
        activeCount: active.length,
        maxActiveWip,
        slotsRemaining: Math.max(0, maxActiveWip - active.length),
        overLimit: active.length >= maxActiveWip,
      },
      lindyBalance: {
        classicCount,
        frontierCount,
        classicRatio,
        frontierRatio,
        imbalanced: substantive.length >= 3 && frontierRatio !== null && frontierRatio > maxFrontierRatio,
      },
      dueReviewsCount: dueCards.length,
      activeBooks: active.map((b) => ({
        id: b.id,
        title: b.title,
        author: b.author || "",
        category: b.category,
        readingMode: b.readingMode || "none",
        modelIds: b.modelIds || [],
      })),
      topicWatches: pendingTopicWatches,
      topGapModels: computeTopGapModels(config, lattice, 6),
      modelNameMap,
    };

    if (syncSnapshot) {
      await mkdir(dirname(SNAPSHOT_PATH), { recursive: true });
      await writeFile(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2) + "\n", "utf-8");
    }

    return snapshot;
  }

  // Fallback for cloud / GitHub Actions execution: load committed snapshot
  const cached = await readJsonSafe(SNAPSHOT_PATH);
  if (cached) {
    return { ...cached, source: "cloud_snapshot" };
  }

  return null;
}

export function tagItemWithMungerModels(item, context) {
  const haystack = `${item.title || ""} ${item.snippet || ""} ${item.sourceName || ""}`;
  const matched = [];

  for (const rule of MODEL_RULES) {
    if (rule.re.test(haystack)) {
      matched.push(rule.id);
    }
  }

  // Fallback by kind/tier so every item has at least 1 grounded Munger anchor
  if (matched.length === 0) {
    if (item.kind === "sec_filing") matched.push("fe-valuation-dcf", "fe-incentives");
    else if (item.kind === "central_bank" || item.tier === "P3_MACRO_CENTRAL_BANKS") matched.push("fe-credit-liquidity-cycle");
    else if (item.tier === "P1_TECH_AI_EARNINGS") matched.push("fe-moat-unit-econ");
    else if (item.tier === "P2_MARKETS_MEMOS") matched.push("fe-expectation-gap");
    else if (item.tier === "P4_FINTECH_QUANT_CRYPTO") matched.push("mp-power-law-fat-tail");
    else matched.push("be-red-queen");
  }

  const mungerModelIds = [...new Set(matched)].slice(0, 3);
  const nameMap = context?.modelNameMap || {};
  const mungerModelNames = mungerModelIds.map((id) => nameMap[id] || id);

  const activeBookMatches = [];
  for (const book of context?.activeBooks || []) {
    const overlap = mungerModelIds.filter((mid) => (book.modelIds || []).includes(mid));
    if (overlap.length > 0) {
      activeBookMatches.push({
        bookId: book.id,
        bookTitle: book.title,
        overlapModelIds: overlap,
        overlapModelNames: overlap.map((id) => nameMap[id] || id),
      });
    }
  }

  const topGapSet = new Set((context?.topGapModels || []).map((g) => g.modelId));
  const gapModelIds = mungerModelIds.filter((mid) => topGapSet.has(mid));

  const watchMatches = [];
  for (const w of context?.topicWatches || []) {
    const overlap = mungerModelIds.filter((mid) => (w.modelIds || []).includes(mid));
    if (overlap.length > 0) {
      watchMatches.push({
        hid: w.hid,
        title: w.title,
        overlapModelIds: overlap,
        overlapModelNames: overlap.map((id) => nameMap[id] || id),
      });
    }
  }

  const estimatedDifficulty =
    item.kind === "sec_filing" || item.sourceId === "bis-research" || item.sourceId === "quantpedia" || item.sourceId === "semianalysis"
      ? "L3"
      : item.kind === "deep_research" || item.kind === "investor_memo" || item.kind === "central_bank"
        ? "L2"
        : "L1";

  const recommendedMode =
    estimatedDifficulty === "L3"
      ? "pre_digested"
      : item.kind === "investor_memo" || item.sourceId === "stratechery" || item.sourceId === "ft-markets"
        ? "raw_immersion"
        : "pre_digested";

  return {
    mungerModelIds,
    mungerModelNames,
    activeBookMatches,
    watchMatches,
    gapModelIds,
    estimatedDifficulty,
    recommendedMode,
  };
}

export function buildReadingBridge(items, context) {
  const enrichedItems = items.map((it) => {
    const tags = tagItemWithMungerModels(it, context);
    return { ...it, readingTags: tags };
  });

  // 1. Pick best Deep-Read Candidate for book-coach.md
  const kindWeight = (kind) =>
    kind === "investor_memo"
      ? 4.0
      : kind === "deep_research"
        ? 3.8
        : kind === "sec_filing"
          ? 3.2
          : kind === "central_bank"
            ? 3.0
            : kind === "podcast"
              ? 2.6
              : 1.0;

  const tierWeight = (tier) =>
    tier === "P1_TECH_AI_EARNINGS"
      ? 1.2
      : tier === "P2_MARKETS_MEMOS"
        ? 1.1
        : tier === "P3_MACRO_CENTRAL_BANKS"
          ? 1.0
          : 0.7;

  const deepPool = enrichedItems
    .filter((it) => it.deepReadCandidate)
    .map((it) => {
      const activeBonus = it.readingTags.activeBookMatches.length > 0 ? 2.0 : 0;
      const watchBonus = (it.readingTags.watchMatches || []).length > 0 ? 1.5 : 0;
      const gapBonus = it.readingTags.gapModelIds.length > 0 ? 1.5 : 0;
      const snippetBonus = (it.snippet || "").length >= 80 ? 0.5 : 0;
      const score = Number((kindWeight(it.kind) + tierWeight(it.tier) + activeBonus + watchBonus + gapBonus + snippetBonus).toFixed(2));
      return { item: it, score };
    })
    .sort((a, b) => b.score - a.score);

  const primaryPick = deepPool[0]?.item || enrichedItems[0] || null;
  const modeLabel = (m) => (m === "raw_immersion" ? "① 原文直读（raw_immersion）" : "② 先吃透搭脚手架（pre_digested）");

  let triageGateHint = "可直接发给 book-coach 走分诊流程";
  if (context) {
    if (context.wip.slotsRemaining === 0) {
      triageGateHint = `⚠️ 当前在读 WIP 已满（${context.wip.activeCount}/${context.wip.maxActiveWip}），建议发给 book-coach 先归入 evergreen 温故库，待手头书考评结项后再开读`;
    } else if (context.lindyBalance.imbalanced) {
      triageGateHint = `⚠️ 林迪配比提示：前沿占比已超 30%，建议先归入 evergreen，优先稳住 70% 经典书主线`;
    } else {
      triageGateHint = `WIP 空位 ${context.wip.slotsRemaining}/${context.wip.maxActiveWip}（可入队）｜建议回电脑发给 book-coach 分诊并按需归档`;
    }
  }

  const deepReadRecommendation = primaryPick
    ? {
        uid: primaryPick.uid,
        title: primaryPick.title,
        sourceName: primaryPick.sourceName,
        url: primaryPick.url,
        tier: primaryPick.tier,
        estimatedDifficulty: primaryPick.readingTags.estimatedDifficulty,
        recommendedMode: primaryPick.readingTags.recommendedMode,
        recommendedModeLabel: modeLabel(primaryPick.readingTags.recommendedMode),
        mungerModelIds: primaryPick.readingTags.mungerModelIds,
        mungerModelNames: primaryPick.readingTags.mungerModelNames,
        activeBookMatches: primaryPick.readingTags.activeBookMatches,
        gapModelIds: primaryPick.readingTags.gapModelIds,
        triageGateHint,
      }
    : null;

  // 2. Pick 1-2 Level 3 Real-World Exam Transfer Cases matched to current active books (for book-coach.md)
  const examCandidates = enrichedItems
    .filter((it) => it.readingTags.activeBookMatches.length > 0)
    .filter((it) => it.uid !== primaryPick?.uid)
    .slice(0, 2);

  // Fallback if all active-book matches were the primaryPick
  if (examCandidates.length === 0 && primaryPick?.readingTags.activeBookMatches.length > 0) {
    examCandidates.push(primaryPick);
  }

  const examTransferCases = examCandidates.map((it) => {
    const match = it.readingTags.activeBookMatches[0];
    return {
      uid: it.uid,
      title: it.title,
      sourceName: it.sourceName,
      url: it.url,
      targetBookId: match.bookId,
      targetBookTitle: match.bookTitle,
      overlapModelIds: match.overlapModelIds,
      overlapModelNames: match.overlapModelNames,
      examPromptHint: `用你在读的 ${match.bookTitle} 中的「${match.overlapModelNames.join(" / ")}」模型，3~5 句推演「${it.title}」的真实定价与风控含义。`,
    };
  });

  // 3. Planner Pulse (for reading-planner.md & mobile anti-clutter guardrail)
  const plannerPulse = context
    ? {
        contextSource: context.source,
        syncedAt: context.syncedAt,
        wipSummary: `${context.wip.activeCount}/${context.wip.maxActiveWip}`,
        lindySummary:
          context.lindyBalance.classicRatio !== null
            ? `经典 ${Math.round(context.lindyBalance.classicRatio * 100)}% / 前沿 ${Math.round(context.lindyBalance.frontierRatio * 100)}%`
            : "暂无记录",
        dueReviewsCount: context.dueReviewsCount,
        activeBookTitles: context.activeBooks.map((b) => b.title),
        activeTopicWatches: (context.topicWatches || []).map((w) => ({ hid: w.hid, title: w.title })),
        topGapModels: context.topGapModels.slice(0, 3).map((g) => `${g.modelName} (${g.modelId})`),
      }
    : null;

  return {
    enrichedItems,
    readingBridge: {
      deepReadRecommendation,
      examTransferCases,
      plannerPulse,
    },
  };
}
