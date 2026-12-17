#!/usr/bin/env node
/**
 * Finance Radar — L1/L2 Deterministic Feed Fetcher
 * Fetches SEC EDGAR filings (official JSON API) + authoritative RSS/Atom feeds.
 * Zero external dependencies. Cross-platform (Windows + Ubuntu GitHub Actions).
 */

import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { createHash } from "crypto";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
export const RADAR_ROOT = resolve(__dirname, "..");

const SOURCES_PATH = join(RADAR_ROOT, "config", "sources.json");
const STATE_PATH = join(RADAR_ROOT, "state", "seen-items.json");

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SEC_UA = process.env.SEC_USER_AGENT || "FinanceRadarPersonal/1.0 (contact@financeradar.local)";

function sha256(str) {
  return createHash("sha256").update(str).digest("hex").slice(0, 20);
}

function decodeHtmlEntities(str = "") {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&hellip;/gi, "...")
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripHtml(html = "") {
  return decodeHtmlEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(rawUrl = "", sourceUrl = "") {
  const cleaned = decodeHtmlEntities(rawUrl).trim();
  if (!/^https?:\/\//i.test(cleaned)) return "";
  try {
    const u = new URL(cleaned);
    // Upgrade http:// -> https:// when the feed itself is served over https on the same host (e.g. BoJ)
    if (u.protocol === "http:" && sourceUrl) {
      try {
        const su = new URL(sourceUrl);
        if (su.protocol === "https:" && su.hostname === u.hostname) {
          u.protocol = "https:";
        }
      } catch {}
    }
    for (const p of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "ref"]) {
      u.searchParams.delete(p);
    }
    return u.toString();
  } catch {
    return cleaned;
  }
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = block.match(re);
  return m ? decodeHtmlEntities(m[1]).trim() : "";
}

function extractAtomLink(block) {
  const alt =
    block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i) ||
    block.match(/<link[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["'][^>]*\/?>/i) ||
    block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (alt) return alt[1].trim();
  return extractTag(block, "link");
}

function parseDateSafe(str) {
  if (!str) return null;
  const ts = Date.parse(str.trim());
  if (Number.isNaN(ts)) return null;
  return new Date(ts);
}

function matchesSourceFilters(item, source) {
  const haystack = `${item.title} ${item.snippet || ""}`;
  if (source.excludeTitleRegex) {
    const exRe = new RegExp(source.excludeTitleRegex, "i");
    if (exRe.test(item.title)) return false;
  }
  if (source.excludeRegex) {
    const exRe = new RegExp(source.excludeRegex, "i");
    if (exRe.test(haystack)) return false;
  }
  if (source.includeRegex) {
    const inRe = new RegExp(source.includeRegex, "i");
    if (!inRe.test(haystack)) return false;
  }
  return true;
}

function parseRssOrAtom(xml, source) {
  const items = [];
  const isAtom = /<feed[\s>]/i.test(xml.slice(0, 1000)) && !/<rss[\s>]/i.test(xml.slice(0, 1000));
  const blockRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    const block = m[1];
    const title = stripHtml(extractTag(block, "title"));
    const rawLink = isAtom ? extractAtomLink(block) : extractTag(block, "link") || extractAtomLink(block);
    const url = normalizeUrl(rawLink, source.url);
    const pubRaw =
      extractTag(block, "pubDate") ||
      extractTag(block, "published") ||
      extractTag(block, "updated") ||
      extractTag(block, "dc:date");
    const pubDate = parseDateSafe(pubRaw);
    const rawDesc =
      extractTag(block, "description") ||
      extractTag(block, "summary") ||
      extractTag(block, "content:encoded") ||
      extractTag(block, "content");
    const snippet = stripHtml(rawDesc).slice(0, 380);
    const guid = extractTag(block, "guid") || extractTag(block, "id") || url;

    if (!title || !url) continue;
    // Filter out generic index/navigation pages from site-search RSS
    if (/^(Videos|Insights|Home|Overview|Research)\s*[-–|]/i.test(title)) continue;
    const candidate = {
      uid: sha256(`${source.id}::${url || guid}`),
      sourceId: source.id,
      sourceName: source.name,
      tier: source.tier,
      kind: source.kind,
      deepReadCandidate: Boolean(source.deepReadCandidate),
      title,
      url,
      publishedAt: pubDate ? pubDate.toISOString() : null,
      snippet,
    };
    if (!matchesSourceFilters(candidate, source)) continue;
    items.push(candidate);
  }
  return items;
}

async function fetchSecCompany(company, lookbackHours = 72) {
  const url = `https://data.sec.gov/submissions/CIK${company.cik}.json`;
  const res = await fetch(url, {
    headers: { "User-Agent": SEC_UA, Accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`SEC ${company.ticker} HTTP ${res.status}`);
  const data = await res.json();
  const recent = data?.filings?.recent;
  if (!recent || !Array.isArray(recent.form)) return [];

  const cutoffMs = Date.now() - lookbackHours * 3600 * 1000;
  const allowedForms = new Set(company.forms);
  const cikInt = String(Number(company.cik));
  const out = [];

  for (let i = 0; i < Math.min(recent.form.length, 25); i++) {
    const form = recent.form[i];
    if (!allowedForms.has(form)) continue;
    const filingDate = recent.filingDate[i];
    const reportDate = recent.reportDate?.[i] || "";
    const ts = Date.parse(`${filingDate}T12:00:00Z`);
    if (Number.isNaN(ts) || ts < cutoffMs) continue;

    const accession = recent.accessionNumber[i];
    const primaryDoc = recent.primaryDocument[i];
    const accNoDash = accession.replace(/-/g, "");
    const filingUrl = `https://www.sec.gov/Archives/edgar/data/${cikInt}/${accNoDash}/${primaryDoc}`;
    const desc = recent.primaryDocDescription?.[i] || recent.items?.[i] || "";

    out.push({
      uid: sha256(`sec::${company.ticker}::${accession}`),
      sourceId: `sec-${company.ticker.toLowerCase()}`,
      sourceName: `SEC EDGAR (${company.ticker})`,
      tier: company.tier || "P1_TECH_AI_EARNINGS",
      kind: "sec_filing",
      deepReadCandidate: form === "10-K" || form === "10-Q" || form === "20-F" || form === "13F-HR",
      title: `[SEC ${form}] ${company.name} (${company.ticker}) 提交监管文件${reportDate ? `（报告期 ${reportDate}）` : ""}`,
      url: filingUrl,
      publishedAt: new Date(ts).toISOString(),
      snippet: `表单类型: ${form}; 申报日: ${filingDate}${desc ? `; 说明: ${desc}` : ""}`,
    });
    if (out.length >= 2) break;
  }
  return out;
}

async function fetchRssSource(source) {
  const res = await fetch(source.url, {
    headers: { "User-Agent": BROWSER_UA, Accept: "application/rss+xml, application/xml, text/xml, */*" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`${source.name} HTTP ${res.status}`);
  const xml = await res.text();
  return parseRssOrAtom(xml, source);
}

export async function loadSeenState() {
  if (!existsSync(STATE_PATH)) return { version: "1.0.0", updatedAt: null, seen: {} };
  try {
    return JSON.parse(await readFile(STATE_PATH, "utf-8"));
  } catch {
    return { version: "1.0.0", updatedAt: null, seen: {} };
  }
}

export async function saveSeenState(state, newItems) {
  const now = Date.now();
  const retentionMs = 30 * 24 * 3600 * 1000;
  const pruned = {};
  for (const [k, ts] of Object.entries(state.seen || {})) {
    if (now - ts < retentionMs) pruned[k] = ts;
  }
  for (const item of newItems) {
    pruned[item.uid] = now;
  }
  const next = { version: "1.0.0", updatedAt: new Date().toISOString(), seen: pruned };
  await mkdir(dirname(STATE_PATH), { recursive: true });
  await writeFile(STATE_PATH, JSON.stringify(next, null, 2) + "\n", "utf-8");
  return next;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function fetchFollowBuildersHighlights({ maxItems = 4, seen = {} } = {}) {
  const urls = {
    x: "https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-x.json",
    podcasts: "https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-podcasts.json",
    blogs: "https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-blogs.json",
  };
  const errors = [];
  const items = [];

  const [xRes, podRes, blogRes] = await Promise.allSettled([
    fetch(urls.x, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.json() : null)),
    fetch(urls.podcasts, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.json() : null)),
    fetch(urls.blogs, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.json() : null)),
  ]);

  if (blogRes.status === "fulfilled" && Array.isArray(blogRes.value?.blogs)) {
    for (const b of blogRes.value.blogs.slice(0, 2)) {
      const url = normalizeUrl(b.url || "");
      if (!url || !b.title) continue;
      const uid = sha256(`fb-blog::${url}`);
      if (seen[uid]) continue;
      items.push({
        uid,
        sourceId: "follow-builders-blog",
        sourceName: `AI Builders Blog (${b.source || b.name || "Official"})`,
        tier: "AI_BUILDERS_FRONTIER",
        kind: "deep_research",
        deepReadCandidate: true,
        title: stripHtml(b.title),
        url,
        publishedAt: b.publishedAt || b.date || null,
        snippet: stripHtml(b.summary || b.content || "")
          .replace(/https?:\/\/\S+/gi, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 260),
      });
    }
  } else if (blogRes.status === "rejected") {
    errors.push(`follow-builders blogs: ${blogRes.reason?.message || blogRes.reason}`);
  }

  if (podRes.status === "fulfilled" && Array.isArray(podRes.value?.podcasts)) {
    for (const p of podRes.value.podcasts.slice(0, 1)) {
      const url = normalizeUrl(p.url || "");
      if (!url || !p.title) continue;
      const uid = sha256(`fb-pod::${url}`);
      if (seen[uid]) continue;
      items.push({
        uid,
        sourceId: "follow-builders-podcast",
        sourceName: `AI Builders Podcast (${p.name || "Podcast"})`,
        tier: "AI_BUILDERS_FRONTIER",
        kind: "podcast",
        deepReadCandidate: true,
        title: stripHtml(p.title),
        url,
        publishedAt: p.publishedAt || p.date || null,
        snippet: stripHtml((p.transcript || p.description || "").slice(0, 260))
          .replace(/https?:\/\/\S+/gi, "")
          .replace(/\s+/g, " ")
          .trim(),
      });
    }
  } else if (podRes.status === "rejected") {
    errors.push(`follow-builders podcasts: ${podRes.reason?.message || podRes.reason}`);
  }

  if (xRes.status === "fulfilled" && Array.isArray(xRes.value?.x)) {
    const scoredTweets = [];
    for (const builder of xRes.value.x) {
      const cleanBio = stripHtml(builder.bio || "")
        .replace(/https?:\/\/\S+/gi, "")
        .replace(/\s+/g, " ")
        .trim();
      for (const tw of builder.tweets || []) {
        const url = normalizeUrl(tw.url || "");
        if (!url || !tw.text) continue;
        const cleanText = stripHtml(tw.text)
          .replace(/https?:\/\/\S+/gi, "")
          .replace(/\s+/g, " ")
          .trim();
        // Skip bare-link-only tweets with no textual substance
        if (cleanText.length < 18) continue;
        const uid = sha256(`fb-x::${url}`);
        if (seen[uid]) continue;
        const engagement = (tw.likes || 0) + (tw.retweets || 0) * 3 + (tw.bookmarks || 0) * 2;
        scoredTweets.push({
          engagement,
          item: {
            uid,
            sourceId: `follow-builders-x-${(builder.handle || "builder").toLowerCase()}`,
            sourceName: `AI Builders X (${builder.name || builder.handle})`,
            tier: "AI_BUILDERS_FRONTIER",
            kind: "builder_post",
            deepReadCandidate: false,
            title: `${builder.name || builder.handle}: ${cleanText.slice(0, 88)}${cleanText.length > 88 ? "..." : ""}`,
            url,
            publishedAt: tw.createdAt || tw.date || null,
            snippet: `${cleanBio ? `[${cleanBio.slice(0, 60)}] ` : ""}${cleanText.slice(0, 200)}`,
          },
        });
      }
    }
    scoredTweets.sort((a, b) => b.engagement - a.engagement);
    const usedHandles = new Set();
    for (const s of scoredTweets) {
      if (items.length >= maxItems) break;
      if (usedHandles.has(s.item.sourceId)) continue;
      usedHandles.add(s.item.sourceId);
      items.push(s.item);
    }
  } else if (xRes.status === "rejected") {
    errors.push(`follow-builders x: ${xRes.reason?.message || xRes.reason}`);
  }

  return { items: items.slice(0, maxItems), errors };
}

export async function fetchAllFinanceFeeds({ ignoreSeen = false, includeAiBuilders = false } = {}) {
  const sourcesConfig = JSON.parse(await readFile(SOURCES_PATH, "utf-8"));
  const state = await loadSeenState();
  const seen = ignoreSeen ? {} : state.seen || {};

  const errors = [];
  const rawCollected = [];

  // 1. SEC EDGAR (sequential with 180ms spacing to comply with SEC 10 req/sec fair-access policy)
  for (const company of sourcesConfig.secCompanies || []) {
    try {
      const filings = await fetchSecCompany(company, 72);
      rawCollected.push(...filings);
    } catch (err) {
      errors.push(`SEC ${company.ticker}: ${err.message}`);
    }
    await sleep(180);
  }

  // 2. Direct RSS/Atom feeds in parallel
  const parallelSources = (sourcesConfig.rssSources || []).filter((s) => !s.sequential);
  const sequentialSources = (sourcesConfig.rssSources || []).filter((s) => s.sequential);

  const parallelResults = await Promise.allSettled(
    parallelSources.map(async (src) => {
      const items = await fetchRssSource(src);
      return { src, items };
    }),
  );

  for (let i = 0; i < parallelResults.length; i++) {
    const r = parallelResults[i];
    const src = parallelSources[i];
    if (r.status === "fulfilled") {
      const cutoff = Date.now() - (src.lookbackHours || 48) * 3600 * 1000;
      const fresh = r.value.items
        .filter((it) => !seen[it.uid])
        .filter((it) => !it.publishedAt || Date.parse(it.publishedAt) >= cutoff)
        .sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0))
        .slice(0, src.maxItems || 2);
      rawCollected.push(...fresh);
    } else {
      errors.push(`${src.name}: ${r.reason?.message || r.reason}`);
    }
  }

  // 3. Rate-limited Google News RSS sequentially with 1500ms polite gap (prevents HTTP 429)
  for (const src of sequentialSources) {
    try {
      const items = await fetchRssSource(src);
      const cutoff = Date.now() - (src.lookbackHours || 48) * 3600 * 1000;
      const fresh = items
        .filter((it) => !seen[it.uid])
        .filter((it) => !it.publishedAt || Date.parse(it.publishedAt) >= cutoff)
        .sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0))
        .slice(0, src.maxItems || 2);
      rawCollected.push(...fresh);
    } catch (err) {
      errors.push(`${src.name}: ${err.message}`);
    }
    await sleep(1500);
  }

  // 4. Deduplicate by normalized URL within the batch & enforce tier quotas (P1 > P2 > P3 > P4)
  const seenBatchUrls = new Set();
  const deduped = [];
  for (const it of rawCollected) {
    if (seen[it.uid] || seenBatchUrls.has(it.url)) continue;
    seenBatchUrls.add(it.url);
    deduped.push(it);
  }

  const byTier = {};
  const finalItems = [];
  for (const tier of sourcesConfig.priorityOrder) {
    const quota = sourcesConfig.quotas[tier] || 4;
    const tierItems = deduped
      .filter((it) => it.tier === tier)
      .sort((a, b) => {
        // Prioritize SEC filings & deep research over general wire items within same tier
        const score = (x) =>
          x.kind === "sec_filing"
            ? 4
            : x.kind === "investor_memo" || x.kind === "deep_research"
              ? 3
              : x.kind === "central_bank" || x.kind === "official_exchange"
                ? 2.5
                : x.kind === "podcast"
                  ? 2
                  : 1;
        const diff = score(b) - score(a);
        if (diff !== 0) return diff;
        return Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0);
      })
      .slice(0, quota);
    byTier[tier] = tierItems;
    finalItems.push(...tierItems);
  }

  if (includeAiBuilders) {
    const aiRes = await fetchFollowBuildersHighlights({ maxItems: 4, seen });
    errors.push(...aiRes.errors);
    if (aiRes.items.length > 0) {
      byTier.AI_BUILDERS_FRONTIER = aiRes.items;
      finalItems.push(...aiRes.items);
    }
  }

  return {
    fetchedAt: new Date().toISOString(),
    sourcesConfig,
    state,
    items: finalItems,
    byTier,
    stats: {
      totalCollectedBeforeQuota: deduped.length,
      totalSelected: finalItems.length,
      perTier: Object.fromEntries(Object.entries(byTier).map(([k, v]) => [k, v.length])),
      errorCount: errors.length,
    },
    errors,
  };
}

// CLI execution
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  const ignoreSeen = process.argv.includes("--ignore-seen");
  const res = await fetchAllFinanceFeeds({ ignoreSeen });
  console.log(
    JSON.stringify(
      {
        fetchedAt: res.fetchedAt,
        stats: res.stats,
        errors: res.errors,
        items: res.items,
      },
      null,
      2,
    ),
  );
}
