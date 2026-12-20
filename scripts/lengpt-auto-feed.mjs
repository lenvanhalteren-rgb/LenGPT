import fs from "node:fs/promises";
import path from "node:path";

const TOPICS = [
  "Algorithmus",
  "Quantentechnik",
  "Plattentektonik",
  "Kölner Dom",
  "Supabase",
  "GitHub Pages",
  "Kryptografie",
  "Fotosynthese",
];

const KNOWLEDGE_DIR = "knowledge";
const KNOWLEDGE_FILE = path.join(KNOWLEDGE_DIR, "web_knowledge.json");
const TRAINING_FILE = path.join(KNOWLEDGE_DIR, "auto_feed_qa.txt");

async function fetchWikiSummary(topic, lang = "de") {
  const encoded = encodeURIComponent(topic.replace(/ /g, "_"));
  const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encoded}`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "LenGPT-AutoFeed/1.0" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const summary = (data.extract || "").trim();
    if (!summary) return null;
    return {
      topic,
      lang,
      title: data.title || topic,
      summary,
      url: data.content_urls?.desktop?.page || `https://${lang}.wikipedia.org/wiki/${encoded}`,
      updated_at: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function pushToSupabase(entries) {
  const restUrl = (process.env.SUPABASE_REST_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.SUPABASE_KEY || "";
  const memoryId = process.env.MEMORY_ID || "len-main";
  if (!restUrl || !apiKey) return;

  try {
    await fetch(`${restUrl}/lengpt_memory?on_conflict=id`, {
      method: "POST",
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({
        id: `${memoryId}-web-feed`,
        brain_json: {
          version: 1,
          source: "github-actions-auto-feed",
          entries,
        },
        updated_at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    console.log(`Supabase sync skipped: ${err?.message || err}`);
  }
}

async function main() {
  await fs.mkdir(KNOWLEDGE_DIR, { recursive: true });
  const existing = new Map();

  try {
    const raw = await fs.readFile(KNOWLEDGE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    for (const item of parsed.entries || []) {
      existing.set(item.topic.toLowerCase(), item);
    }
  } catch {}

  for (const topic of TOPICS) {
    const entry = (await fetchWikiSummary(topic, "de")) || (await fetchWikiSummary(topic, "en"));
    if (entry) existing.set(topic.toLowerCase(), entry);
  }

  const entries = [...existing.values()].sort((a, b) => a.topic.localeCompare(b.topic, "de"));

  await fs.writeFile(
    KNOWLEDGE_FILE,
    JSON.stringify({ count: entries.length, entries }, null, 2) + "\n",
    "utf8"
  );

  const qaLines = entries.flatMap((item) => [
    `Frage: Was ist ${item.title}?`,
    `Antwort: ${item.summary} (Quelle: ${item.url})`,
    "",
  ]);
  await fs.writeFile(TRAINING_FILE, qaLines.join("\n").trim() + "\n", "utf8");

  await pushToSupabase(entries);
  console.log(`Saved ${entries.length} web knowledge entries.`);
}

main();
