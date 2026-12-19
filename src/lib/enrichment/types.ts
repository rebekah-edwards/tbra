export interface BraveResult {
  title: string;
  url: string;
  description: string;
  /** Up to ~5 additional passages Brave pulls from the page (extra_snippets=1).
   *  Several times more text than `description` alone — the main input to
   *  content ratings for new/indie books that have only a handful of reviews. */
  extraSnippets?: string[];
}

export interface BookContext {
  title: string;
  authors: string[];
  description: string | null;
  genres: string[];
  isFiction: boolean;
  searchResults: BraveResult[];
}

export interface EnrichmentResult {
  summary: string;
  description: string | null;
  isFiction: boolean;
  language: string;
  supplementalTags: string[];
  series: {
    name: string;
    position: number | null;
  } | null;
  ratings: Array<{
    categoryKey: string;
    intensity: number;
    notes: string;
  }>;
}

export const TAXONOMY_KEYS = [
  "romance_sex",
  "violence_gore",
  "profanity_language",
  "substance_use",
  "lgbtqia_representation",
  "religious_content",
  "magic_witchcraft",
  "occult_demonology",
  "political_ideological",
  "self_harm_suicide",
  "abuse_suffering",
  "other",
] as const;
