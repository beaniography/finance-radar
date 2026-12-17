#!/usr/bin/env node
/**
 * Finance Radar — Multi-Channel Mobile Delivery Engine
 * Supported channels (auto-detected from environment variables):
 *   1. Feishu Group Custom Bot Webhook:  FEISHU_WEBHOOK_URL (+ optional FEISHU_WEBHOOK_SECRET)
 *   2. Feishu Open App Bot API:          FEISHU_APP_ID + FEISHU_APP_SECRET + FEISHU_RECEIVE_ID (+ optional FEISHU_RECEIVE_ID_TYPE=chat_id|open_id)
 *   3. Telegram Bot API:                 TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID
 */

import { createHmac } from "crypto";

function signFeishu(timestampSec, secret) {
  const stringToSign = `${timestampSec}\n${secret}`;
  return createHmac("sha256", stringToSign).update("").digest("base64");
}

function splitMarkdownChunks(text, maxChars = 6500) {
  if (text.length <= maxChars) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > 0) {
    if (rest.length <= maxChars) {
      chunks.push(rest);
      break;
    }
    let idx = rest.lastIndexOf("\n\n", maxChars);
    if (idx < maxChars * 0.4) idx = rest.lastIndexOf("\n", maxChars);
    if (idx < maxChars * 0.4) idx = maxChars;
    chunks.push(rest.slice(0, idx).trim());
    rest = rest.slice(idx).trim();
  }
  return chunks;
}

export function buildFeishuCardObject({ title, markdown, partIndex = 0, totalParts = 1, footerNote = "" }) {
  const headerTitle = totalParts > 1 ? `${title}（${partIndex + 1}/${totalParts}）` : title;
  const elements = [
    {
      tag: "markdown",
      content: markdown,
    },
  ];
  if (footerNote && partIndex === totalParts - 1) {
    elements.push({ tag: "hr" });
    elements.push({
      tag: "note",
      elements: [{ tag: "plain_text", content: footerNote }],
    });
  }

  return {
    config: { wide_screen_mode: true },
    header: {
      template: "blue",
      title: { tag: "plain_text", content: headerTitle },
    },
    elements,
  };
}

export function buildFeishuCardPayload(opts) {
  return {
    msg_type: "interactive",
    card: buildFeishuCardObject(opts),
  };
}

export async function sendFeishuWebhook({ title, markdown, footerNote = "", webhookUrl, webhookSecret = "" }) {
  if (!webhookUrl) {
    throw new Error("缺少 FEISHU_WEBHOOK_URL 环境变量");
  }

  const chunks = splitMarkdownChunks(markdown, 6500);
  const responses = [];

  for (let i = 0; i < chunks.length; i++) {
    const body = buildFeishuCardPayload({
      title,
      markdown: chunks[i],
      partIndex: i,
      totalParts: chunks.length,
      footerNote,
    });

    if (webhookSecret) {
      const ts = String(Math.floor(Date.now() / 1000));
      body.timestamp = ts;
      body.sign = signFeishu(ts, webhookSecret);
    }

    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || (json.code !== undefined && json.code !== 0) || (json.StatusCode !== undefined && json.StatusCode !== 0)) {
      throw new Error(`飞书 Webhook 推送失败 (HTTP ${res.status}): ${JSON.stringify(json)}`);
    }
    responses.push(json);

    if (i < chunks.length - 1) {
      await new Promise((r) => setTimeout(r, 600));
    }
  }

  return { ok: true, channel: "feishu_webhook", partsSent: chunks.length, responses };
}

export async function sendFeishuAppBot({
  title,
  markdown,
  footerNote = "",
  appId,
  appSecret,
  receiveId,
  receiveIdType = "open_id",
}) {
  if (!appId || !appSecret || !receiveId) {
    throw new Error("飞书应用机器人推送需配置 FEISHU_APP_ID, FEISHU_APP_SECRET, FEISHU_RECEIVE_ID");
  }

  const tokenRes = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    signal: AbortSignal.timeout(15000),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || tokenJson.code !== 0 || !tokenJson.tenant_access_token) {
    throw new Error(`获取飞书 tenant_access_token 失败: ${JSON.stringify(tokenJson)}`);
  }

  const chunks = splitMarkdownChunks(markdown, 6500);
  const responses = [];

  for (let i = 0; i < chunks.length; i++) {
    const card = buildFeishuCardObject({
      title,
      markdown: chunks[i],
      partIndex: i,
      totalParts: chunks.length,
      footerNote,
    });
    const res = await fetch(
      `https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=${encodeURIComponent(receiveIdType)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenJson.tenant_access_token}`,
        },
        body: JSON.stringify({
          receive_id: receiveId,
          msg_type: "interactive",
          content: JSON.stringify(card),
        }),
        signal: AbortSignal.timeout(15000),
      },
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.code !== 0) {
      throw new Error(`飞书应用机器人推送失败 (HTTP ${res.status}): ${JSON.stringify(json)}`);
    }
    responses.push({ message_id: json.data?.message_id || null });
    if (i < chunks.length - 1) {
      await new Promise((r) => setTimeout(r, 600));
    }
  }

  return { ok: true, channel: "feishu_app_bot", partsSent: chunks.length, responses };
}

export async function sendTelegramBot({ title, markdown, footerNote = "", botToken, chatId }) {
  if (!botToken || !chatId) {
    throw new Error("Telegram 推送需配置 TELEGRAM_BOT_TOKEN 和 TELEGRAM_CHAT_ID");
  }
  const fullText = `${title}\n\n${markdown}${footerNote ? `\n\n---\n${footerNote}` : ""}`;
  const chunks = splitMarkdownChunks(fullText, 3900);
  const responses = [];

  for (let i = 0; i < chunks.length; i++) {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: chunks[i],
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) {
      throw new Error(`Telegram 推送失败 (HTTP ${res.status}): ${JSON.stringify(json)}`);
    }
    responses.push({ message_id: json.result?.message_id || null });
    if (i < chunks.length - 1) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  return { ok: true, channel: "telegram", partsSent: chunks.length, responses };
}

export async function deliverConfiguredChannels({ title, markdown, footerNote = "" }) {
  const results = [];

  if (process.env.FEISHU_WEBHOOK_URL) {
    results.push(
      await sendFeishuWebhook({
        title,
        markdown,
        footerNote,
        webhookUrl: process.env.FEISHU_WEBHOOK_URL,
        webhookSecret: process.env.FEISHU_WEBHOOK_SECRET || "",
      }),
    );
  }

  if (process.env.FEISHU_APP_ID && process.env.FEISHU_APP_SECRET && process.env.FEISHU_RECEIVE_ID) {
    results.push(
      await sendFeishuAppBot({
        title,
        markdown,
        footerNote,
        appId: process.env.FEISHU_APP_ID,
        appSecret: process.env.FEISHU_APP_SECRET,
        receiveId: process.env.FEISHU_RECEIVE_ID,
        receiveIdType: process.env.FEISHU_RECEIVE_ID_TYPE || "open_id",
      }),
    );
  }

  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    results.push(
      await sendTelegramBot({
        title,
        markdown,
        footerNote,
        botToken: process.env.TELEGRAM_BOT_TOKEN,
        chatId: process.env.TELEGRAM_CHAT_ID,
      }),
    );
  }

  if (results.length === 0) {
    throw new Error(
      "非 dry-run 模式下未配置任何推送通道（请设置 FEISHU_WEBHOOK_URL，或 FEISHU_APP_ID+SECRET+RECEIVE_ID，或 TELEGRAM_BOT_TOKEN+CHAT_ID）",
    );
  }

  return { ok: true, channels: results };
}
