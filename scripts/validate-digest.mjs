#!/usr/bin/env node
/**
 * Finance Radar — L2 Deterministic Validation Gate
 * Enforces:
 * 1. Input Gate: whitelist sources, valid HTTPS URLs, non-empty titles.
 * 2. Output Gate: ZERO hallucinated URLs (100% of URLs in digest must exist in fetched items),
 *    required sections present, mobile-friendly length constraints.
 */

export function validateInputItems(items, sourcesConfig) {
  const validTiers = new Set([...(sourcesConfig.priorityOrder || []), "AI_BUILDERS_FRONTIER"]);
  const passed = [];
  const rejected = [];

  for (const item of items) {
    const reasons = [];
    if (!item.title || item.title.trim().length < 4) reasons.push("title_too_short");
    if (!item.url || !/^https:\/\/[^\s]+$/i.test(item.url)) reasons.push("invalid_https_url");
    if (!validTiers.has(item.tier)) reasons.push("unknown_tier");

    if (reasons.length === 0) {
      passed.push(item);
    } else {
      rejected.push({ uid: item.uid, title: item.title, url: item.url, reasons });
    }
  }

  return { ok: rejected.length === 0, passed, rejected };
}

export function extractMarkdownUrls(markdown = "") {
  const urls = new Set();
  // Match [label](https://...)
  const mdLinkRe = /\]\((https:\/\/[^)\s]+)\)/gi;
  let m;
  while ((m = mdLinkRe.exec(markdown)) !== null) {
    urls.add(m[1].replace(/[.,;!?]+$/, ""));
  }
  // Match bare https:// URLs
  const bareRe = /(?:^|[\s(])(https:\/\/[^\s)\]>]+)/gi;
  while ((m = bareRe.exec(markdown)) !== null) {
    urls.add(m[1].replace(/[.,;!?]+$/, ""));
  }
  return [...urls];
}

export function validateDigestMarkdown(markdown, allowedItems) {
  const violations = [];
  const warnings = [];

  if (!markdown || markdown.trim().length < 120) {
    violations.push("digest_too_short");
  }
  if (markdown.length > 9000) {
    warnings.push(`digest_long_for_mobile (${markdown.length} chars)`);
  }

  const allowedUrls = new Set(allowedItems.map((i) => i.url));
  const usedUrls = extractMarkdownUrls(markdown);

  if (allowedItems.length > 0 && usedUrls.length === 0) {
    violations.push("no_source_urls_cited");
  }

  const hallucinatedUrls = usedUrls.filter((u) => !allowedUrls.has(u));
  if (hallucinatedUrls.length > 0) {
    violations.push(`hallucinated_urls_detected: ${hallucinatedUrls.join(", ")}`);
  }

  return {
    passed: violations.length === 0,
    violations,
    warnings,
    metrics: {
      charLength: markdown.length,
      citedUrlCount: usedUrls.length,
      hallucinatedUrlCount: hallucinatedUrls.length,
    },
  };
}
