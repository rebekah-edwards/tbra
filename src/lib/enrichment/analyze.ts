import OpenAI from "openai";
import type { BookContext, EnrichmentResult } from "./types";
import { TAXONOMY_KEYS } from "./types";

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  romance_sex:
    "On-page vs fade-to-black romantic and sexual content, including explicitness and frequency. Include sexual-assault context when relevant (e.g., graphic on-page depictions).",
  violence_gore:
    "Body horror, torture, graphic depictions, and the intensity of violent scenes.",
  profanity_language:
    "Frequency and severity of profanity and strong language.",
  substance_use:
    "Alcohol and drug use — glamorized vs cautionary portrayal, addiction themes.",
  lgbtqia_representation:
    "Presence and centrality of LGBTQ+ characters, relationships, and identity themes.",
  religious_content:
    "Overt religiosity, clergy/rituals, conversion themes, devotional framing.",
  magic_witchcraft:
    "Fantasy magic, witchcraft, and spellcasting as story elements (e.g., Harry Potter). Does NOT include real-world occult content — see occult_demonology.",
  occult_demonology:
    "Real-world occult content: Wicca, demons, demonology, séances, tarot, divination, ritual magic, demonic possession, Satanism. Distinct from fantasy magic. A book can have BOTH magic_witchcraft and occult_demonology if it contains elements of each.",
  political_ideological:
    "Political, social, or cultural messaging — descriptive, not evaluative.",
  self_harm_suicide:
    "Ideation vs attempt, on-page depiction of self-harm or suicide.",
  abuse_suffering:
    "Child abuse, domestic violence, animal abuse, slavery, sexual assault/coercion, and other forms of cruelty or systemic suffering. Sexual-assault themes and aftermath are captured here.",
  other:
    "Additional content details and trigger warnings that don't fit the other categories (e.g., eating disorders, anti-obesity content, medical trauma, religious trauma).",
};

// Research-context budget for the prompt. Brave's extra_snippets add ~1k chars
// per result; with ~30 results that would be ~30k chars, so results are
// de-duplicated by URL and the extras are capped per result and in total.
const MAX_EXTRA_SNIPPETS_PER_RESULT = 4;
const MAX_SNIPPET_CHARS = 400;
const MAX_RESEARCH_CHARS = 18_000;

export function formatSearchResults(results: BookContext["searchResults"]): string {
  const seen = new Set<string>();
  const blocks: string[] = [];
  let total = 0;
  for (const r of results) {
    if (r.url && seen.has(r.url)) continue;
    if (r.url) seen.add(r.url);
    let host = "";
    try { host = r.url ? new URL(r.url).hostname.replace(/^www\./, "") : ""; } catch { /* bad url */ }
    const lines = [`[${r.title}]${host ? ` (${host})` : ""}`, r.description];
    for (const extra of (r.extraSnippets ?? []).slice(0, MAX_EXTRA_SNIPPETS_PER_RESULT)) {
      const t = extra.trim();
      if (t && t !== r.description) lines.push(t.length > MAX_SNIPPET_CHARS ? t.slice(0, MAX_SNIPPET_CHARS) + "…" : t);
    }
    const block = lines.join("\n");
    if (total + block.length > MAX_RESEARCH_CHARS) {
      // Keep at least the headline snippet of later results.
      const short = lines.slice(0, 2).join("\n");
      if (total + short.length > MAX_RESEARCH_CHARS) break;
      blocks.push(short);
      total += short.length;
      continue;
    }
    blocks.push(block);
    total += block.length;
  }
  return blocks.join("\n\n");
}

function buildPrompt(context: BookContext): string {
  const searchSnippets = formatSearchResults(context.searchResults);

  const categoryList = TAXONOMY_KEYS.map(
    (key) => `- ${key}: ${CATEGORY_DESCRIPTIONS[key]}`
  ).join("\n");

  return `You are a book content analyst for a content advisory app. Your job is to analyze a book and produce structured content ratings.

BOOK: "${context.title}" by ${context.authors.join(", ")}
GENRES: ${context.genres.join(", ") || "Unknown"}
CURRENTLY CLASSIFIED AS: ${context.isFiction ? "Fiction" : "Nonfiction"}

BOOK DESCRIPTION (from publisher/Open Library):
${context.description || "No description available."}

WEB RESEARCH RESULTS:
${searchSnippets || "No search results found."}

TASK: Analyze this book across ALL of the following content categories. For each, assign an intensity rating (0-4) and a brief descriptive note.

CATEGORIES:
${categoryList}

INTENSITY SCALE:
0 = Not present
1 = Mild — brief, background, or fleeting
2 = Moderate — recurring but not dominant
3 = Significant — frequent or central to the story
4 = Extreme — graphic, pervasive, or defining

CALIBRATION ANCHORS — the scale above is the ONLY scale; do not invent your
own thresholds. Match these per-category anchors, which reflect our
published methodology and the existing catalog:
- romance_sex: 1 = kissing, attraction, fade-to-black; 2 = non-graphic on-page intimacy or recurring sensual content; 3 = explicit on-page scenes; 4 = frequent graphic content. A closed-door cozy romance is 1-2, never 3.
- violence_gore: 1 = mild peril or minor injuries; 2 = battles or deaths without graphic detail; 3 = graphic violence, blood, on-page deaths; 4 = torture, dismemberment, body horror.
- profanity_language: 1 = rare mild words; 2 = occasional strong language; 3 = frequent strong profanity; 4 = pervasive or extreme.
- substance_use: 1 = social drinking mentions; 2 = recurring use; 3 = abuse or addiction themes; 4 = graphic addiction as a central thread.
- lgbtqia_representation: presence, not judgment. 1 = passing mention or minor side character; 2 = recurring side character or subplot; 3 = primary character or central relationship; 4 = identity themes are the book's focus. SUBTEXT DOES NOT COUNT — rate what the text states, not what it implies. An intense same-sex friendship, a close male duo, or a bond readers interpret romantically is 0 unless the book actually establishes the relationship or identity. The one exception is an explicit, unmistakable allegory (e.g. Automatic Noodle, whose story is openly a stand-in for trans experience). This is the single most common thing readers correct us on.
- religious_content: 1 = passing references; 2 = recurring themes or practices; 3 = faith central to plot or characters; 4 = devotional/theological focus.
- magic_witchcraft: FANTASY-genre magic presence. 1 = background magical elements; 2 = recurring magic; 3 = magic central to the premise (a magic school, a spellshop, a dragon cafe); 4 = a pervasive, defining magic system. Catalog reference points: Harry Potter #1 = 3, A Wizard of Earthsea = 4. Real-world occult practice belongs in occult_demonology, NOT here — but centrality still counts here even when the magic is whimsical or cozy.
- occult_demonology: real-world occult content (seances, tarot, demons, ritual or Satanic content). 1 = brief references; 2 = recurring elements; 3 = central; 4 = graphic or pervasive. Fantasy-genre magic does NOT raise this score.
- political_ideological: 1 = light background politics; 2 = recurring social or political themes; 3 = central political messaging or allegory; 4 = the book is primarily message-driven.
- self_harm_suicide: 1 = brief mention or backstory; 2 = ideation discussed; 3 = on-page self-harm or an attempt; 4 = graphic or recurring depiction.
- abuse_suffering: 1 = referenced or off-page; 2 = recurring but not graphic; 3 = on-page depiction; 4 = graphic or sustained cruelty.

RULES:
- ACCURACY IS CRITICAL. Readers rely on these ratings to make informed decisions. A false "not present" for content that IS in the book is worse than an over-rating. When in doubt, rate HIGHER rather than lower.
- CRITICAL: Do NOT rate a category as 0 ("Not present") unless you have POSITIVE EVIDENCE that it is truly absent. If you simply cannot find information about a category in the available search results, rate it 0 but write "No evidence found in available sources" rather than "Not present" or "None depicted". The distinction matters: "Not present" is a factual claim about the book's content; "No evidence found" honestly describes your knowledge. Only confidently say content is "not present" when the book's nature makes it clear (e.g., a children's picture book genuinely has no sexual content, or an adventure novel with no relationship subplot genuinely has no romance). For categories where reviews and descriptions simply don't mention the topic, default to "No evidence found in available sources."
- Be comprehensive: rate ALL 12 categories, no exceptions.
- Look carefully at the search results — content warnings sites, Goodreads reviews, and book discussion forums often mention specific scenes. Pay close attention to mentions of specific scenes, chapters, or plot points that indicate content presence.
- Be descriptive, not prescriptive: describe what's in the book without judging it as good or bad.
- LANGUAGE: NEVER use any "-phobia" or "-phobic" terms for social prejudice or bigotry (homophobia, transphobia, Islamophobia, xenophobia, fatphobia, biphobia, queerphobia, etc.). Use precise, descriptive alternatives instead:
  - homophobia/homophobic → "anti-gay sentiment", "anti-gay slurs"
  - transphobia → "anti-trans sentiment"
  - biphobia → "anti-bisexual sentiment"
  - Islamophobia → "anti-Muslim sentiment"
  - xenophobia → "prejudice against outsiders"
  - fatphobia → "anti-fat bias", "body shaming"
  - queerphobia → "anti-LGBTQ+ sentiment"
  Describe what actually happens in the book. Medical/literal phobias (claustrophobia, agoraphobia) are fine.
- Notes are USER-FACING content labels shown on a mobile app. They MUST be concise:
  - Target 70-90 characters. Maximum 190 characters. Never exceed this.
  - When content IS present: describe WHAT specifically happens (e.g., "Graphic battle scenes with dismemberment; one extended torture sequence", "One primary character mentioned to be gay in passing").
  - When content is ABSENT: use a short phrase ONLY (e.g., "No religious themes present", "No substance use depicted"). Do NOT explain why it is absent.
  - NEVER reference the research process, search results, sources, reviews, or how you found information. Write as if you read the book yourself.
  - NEVER say "sources confirm", "reviews mention", "no information found in research", "research consistently lacks", etc.
- For the "other" category, always rate 0 with notes "No information found" — this is reserved for user submissions and content that doesn't fit elsewhere.
- The summary MUST be 1-2 SHORT sentences, MAX 190 characters total. This is a hard limit — count your characters. Think tagline, not synopsis. NEVER include spoilers — focus on the premise and tone, not plot twists or endings. You may mention themes or how readers interpret the book. Example: "A rogue librarian opens an illegal spellshop on a remote island, juggling stolen magic, local woes, and an unexpected romance." Capture premise and tone in the tightest possible phrasing. Never exceed 190 characters.
- For supplementalTags, suggest UP TO 3 community genre labels not already in the existing genres (e.g., LitRPG, progression fantasy, cozy mystery, dark academia, romantasy, grimdark). Pick only the most distinctive tags — ones that help a reader decide if this book is for them. Avoid redundancy: do not add "Dark Humor" if "Humor" is already a genre, do not add "Adventure" if specific tags like "LitRPG" cover it. Total tags (existing + supplemental) should be 3-6. Return an empty array if existing genres suffice.
- Verify the fiction/nonfiction classification is correct.
- For language: identify the PRIMARY language this edition of the book is written in. Use the full English name (e.g. "English", "Spanish", "French", "German", "Russian", "Japanese", "Chinese"). Look at the title and any available description — if the title is in another language and this appears to be a non-English edition, report that language. If the title is in English and the book is an English-language work, report "English".
- For series: if this book is part of a named series, provide the MOST COMMON English series name and the book's position (number). Use the canonical/official name (e.g. "Harry Potter" not "Harry Potter and the Wizarding World", "The Expanse" not "Expanse"). Position should be the book's number in the main series (e.g. 1 for the first book). Use null if standalone.
- Cross-reference multiple search results to ensure accuracy. If search results disagree, note the discrepancy in relevant category notes.
- For description: If NO book description is provided above (it says "No description available"), look for the publisher's description in the search results. This is typically found in Amazon "About this book" sections, Goodreads book descriptions, or editorial reviews. Extract and return the ORIGINAL publisher text verbatim — do NOT rephrase, summarize, or write your own version. IMPORTANT: Search result snippets are often truncated mid-sentence. If the description you find appears cut off, ends mid-sentence, or is clearly incomplete, return null instead — a missing description is better than a broken one. Only return a description if it reads as a complete, coherent passage. This is separate from the "summary" field.

Respond with ONLY valid JSON matching this exact schema (no markdown, no code fences):
{
  "summary": "string",
  "description": "string | null",
  "isFiction": boolean,
  "language": "string",
  "supplementalTags": ["string"],
  "series": { "name": "string", "position": number | null } | null,
  "ratings": [
    { "categoryKey": "string", "intensity": number, "notes": "string" }
  ]
}`;
}

export async function analyzeBookContent(
  context: BookContext
): Promise<EnrichmentResult> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) {
    throw new Error("[enrichment] XAI_API_KEY not set");
  }

  const client = new OpenAI({
    baseURL: "https://api.x.ai/v1",
    apiKey,
  });

  // A 429 from xAI is usually a brief rate-limit blip, not a spent budget — on
  // 2026-10-21 and 10-24 a single 429 was mapped straight to API_EXHAUSTED,
  // which arms the 1-hour GLOBAL auto-pause in enrich-book.ts and cut those
  // nights to 8 and 82 of 450 books, while a test call minutes later succeeded.
  // Back off and re-ask a few times first; only a 429 that survives every
  // retry is reported as exhaustion. 402 (out of credit) is never retried.
  // Waits total ~26s: the prod trigger route has maxDuration=120s, so the
  // ladder has to leave room for the search phase and the final Grok call.
  const RATE_LIMIT_BACKOFF_MS = [3_000, 8_000, 15_000];
  let response;
  try {
    for (let attempt = 0; ; attempt++) {
      // 90-second timeout to prevent hanging on stuck API calls
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 90_000);
      try {
        response = await client.chat.completions.create(
          {
            // Env-overridable (2026-07-23): grok-3 no longer appears in the
            // account's /v1/models list — it still answers as a legacy alias,
            // but the migration path to grok-4.5 should be a config change,
            // not a deploy.
            model: process.env.XAI_ANALYZE_MODEL || "grok-3",
            messages: [
              {
                role: "user",
                content: buildPrompt(context),
              },
            ],
            temperature: 0.3,
          },
          { signal: controller.signal }
        );
        break;
      } catch (err: unknown) {
        const retryable = (err as { status?: number }).status === 429;
        if (!retryable || attempt >= RATE_LIMIT_BACKOFF_MS.length) throw err;
        const waitMs = RATE_LIMIT_BACKOFF_MS[attempt] + Math.floor(Math.random() * 2_000);
        console.warn(
          `[enrichment] Grok 429 (rate limited) — retry ${attempt + 1}/${RATE_LIMIT_BACKOFF_MS.length} in ${Math.round(waitMs / 1000)}s`
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      } finally {
        clearTimeout(timeout);
      }
    }
  } catch (err: unknown) {
    const status = (err as { status?: number }).status;
    // 401 = bad/expired key — distinct code so a dead key is never confused with
    // transient quota exhaustion (waiting never fixes a bad key). Mirrors search.ts.
    if (status === 401) {
      const error = new Error(`Grok API key invalid (401) — set a valid XAI_API_KEY`);
      (error as Error & { code: string }).code = "API_KEY_INVALID";
      throw error;
    }
    // 403 from xAI is a MODERATION REFUSAL (`permission-denied`, "I'm sorry, I
    // can't help with that request"), not a quota stop — reproduced 2026-10-16:
    // the same prompt returns 200 without the Brave snippets and 403 with them.
    // Mapping it to API_EXHAUSTED armed the 1-hour GLOBAL auto-pause in
    // enrich-book.ts, so one refused book 503'd every lane for an hour; that
    // zeroed nightly-thin-recovery for six straight nights while Brave sat at
    // ~18% of its daily cap. Let it fall through to a plain per-book "failed".
    if (status === 403) {
      throw new Error(
        `Grok refused the request (403) — likely content moderation on the research snippets`
      );
    }
    if (status === 429 || status === 402) {
      const error = new Error(`Grok API exhausted (${status})`);
      (error as Error & { code: string }).code = "API_EXHAUSTED";
      throw error;
    }
    if ((err as Error).name === "AbortError") {
      throw new Error("Grok API call timed out after 90 seconds");
    }
    throw err;
  }

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error("[enrichment] Empty response from Grok");
  }

  // Strip any markdown code fences if present
  const cleaned = content.replace(/^```(?:json)?\n?/g, "").replace(/\n?```$/g, "").trim();

  const result: EnrichmentResult = JSON.parse(cleaned);

  // Validate all taxonomy keys are present
  const returnedKeys = new Set(result.ratings.map((r) => r.categoryKey));
  for (const key of TAXONOMY_KEYS) {
    if (!returnedKeys.has(key)) {
      result.ratings.push({
        categoryKey: key,
        intensity: 0,
        notes: "No information found",
      });
    }
  }

  // Clamp intensities to 0-4
  for (const rating of result.ratings) {
    rating.intensity = Math.max(0, Math.min(4, Math.round(rating.intensity)));
  }

  // Enforce summary length limit (190 chars max)
  if (result.summary && result.summary.length > 190) {
    console.warn(
      `[enrichment] Summary too long (${result.summary.length} chars), truncating to last complete sentence under 190`
    );
    const text = result.summary;
    // Find the last sentence boundary within 190 chars
    const truncated = text.slice(0, 191);
    const lastSentenceEnd = Math.max(
      truncated.lastIndexOf(". "),
      truncated.lastIndexOf("? "),
      truncated.lastIndexOf("! "),
      truncated.endsWith(".") ? truncated.length - 1 : -1,
      truncated.endsWith("?") ? truncated.length - 1 : -1,
      truncated.endsWith("!") ? truncated.length - 1 : -1,
    );
    if (lastSentenceEnd > 60) {
      result.summary = truncated.slice(0, lastSentenceEnd + 1);
    } else {
      // No good sentence break — use first complete sentence from full text
      const firstSentence = text.match(/^[^.!?]+[.!?]/);
      if (firstSentence && firstSentence[0].length <= 190) {
        result.summary = firstSentence[0];
      } else {
        // Absolute fallback: truncate at last word boundary, add period
        const lastSpace = text.slice(0, 189).lastIndexOf(" ");
        result.summary = lastSpace > 60
          ? text.slice(0, lastSpace).replace(/[,;:\-–—]$/, "").trimEnd() + "."
          : text.slice(0, 188).trimEnd() + ".";
      }
    }
  }

  // Fix common grammar: "a" before vowel sounds → "an"
  if (result.summary) {
    result.summary = result.summary.replace(/\ba\s+([aeiou])/gi, (match, vowel) => {
      return match[0] === "A" ? `An ${vowel}` : `an ${vowel}`;
    });
  }

  return result;
}
