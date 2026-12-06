/**
 * Umbrella genre filters. A reader asked to filter by "Military" (2026-12-05),
 * but the catalog spreads it over ~40 genre names — Military Sci-Fi, Military
 * Fiction, Military History, War, War Fiction, World War II, Naval Warfare… —
 * none big enough to surface as a filter pill on its own. A group gathers them.
 *
 * Matching is case-insensitive substring against the genre name padded with a
 * space on each side, so " war " matches "War", "War Fiction" and "Civil War"
 * but not "Warhammer 40k" or "Star Wars". Exclusions win over inclusions.
 *
 * native-ios/Models.swift `GenreGroups` mirrors this table — change both.
 */
export const GENRE_GROUPS: Record<string, { include: string[]; exclude: string[] }> = {
  Military: {
    include: ["militar", " war ", "wartime", "warfare", "world war", "soldier", "special forces"],
    exclude: ["spiritual warfare", "star wars", "cold war"],
  },
};

export function isGenreGroup(name: string | null | undefined): boolean {
  return !!name && Object.prototype.hasOwnProperty.call(GENRE_GROUPS, name);
}

/** Does this single genre name belong to the group? */
export function genreInGroup(group: string, genreName: string): boolean {
  const def = GENRE_GROUPS[group];
  if (!def) return false;
  const padded = ` ${genreName.toLowerCase()} `;
  if (def.exclude.some((x) => padded.includes(x))) return false;
  return def.include.some((x) => padded.includes(x));
}

/**
 * Does a book (by its genre names) match a genre filter? A group name matches
 * any member genre; any other name must match exactly (case-insensitive).
 */
export function bookMatchesGenreFilter(bookGenres: string[], filter: string): boolean {
  if (isGenreGroup(filter)) return bookGenres.some((g) => genreInGroup(filter, g));
  const f = filter.toLowerCase();
  return bookGenres.some((g) => g.toLowerCase() === f);
}

/** Group names that at least one of these books falls under, with book counts. */
export function genreGroupCounts(booksGenres: string[][]): { name: string; count: number }[] {
  return Object.keys(GENRE_GROUPS)
    .map((name) => ({
      name,
      count: booksGenres.filter((gs) => gs.some((g) => genreInGroup(name, g))).length,
    }))
    .filter((g) => g.count > 0);
}

