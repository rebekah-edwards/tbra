/**
 * "What's New" notes for the native iOS app, one per build that has something
 * worth telling readers about.
 *
 * The app asks GET /api/v1/whats-new?build=<its build> once per launch and
 * shows the newest note at or below that build if it has not shown it yet
 * (it remembers the note's build number on the device). Because the text lives
 * here and not in the app, wording can be fixed, or a note added for a build
 * that is already out, with a web deploy alone.
 *
 * To announce a new build: add an entry with that build's number. Builds with
 * no entry simply show nothing new. This is text shown to readers in
 * Rebekah's name — she signs off on the wording before it ships.
 *
 * `icon` is an SF Symbol name (line icons, never emoji). An unknown name
 * falls back to a sparkle in the app, so a typo cannot break the screen.
 */
export type WhatsNewItem = { icon?: string; heading: string; body: string };

export type WhatsNewNote = {
  /** The first build this note applies to (CFBundleVersion). */
  build: number;
  title: string;
  items: WhatsNewItem[];
  footer?: string;
};

export const WHATS_NEW_NOTES: WhatsNewNote[] = [
  {
    // Build 25 (TestFlight, Dec 2026): Wrapped + reactions + notifications.
    // Wrapped wording per Rebekah 2026-12-05: "December 7 through December 31".
    build: 25,
    title: "What's new in 1.1",
    items: [
      {
        icon: "sparkles",
        heading: "tbr*a Wrapped",
        body: "Your 2026 in books, December 7 through December 31. Watch it, save it, share it or post it as a video.",
      },
      {
        icon: "face.smiling",
        heading: "Reactions",
        body: "React to friends' activity with ❤️ 😮 👀 👏, and get notified when someone reacts to yours.",
      },
      {
        icon: "bell.badge",
        heading: "Notifications",
        body: "Streak reminders and a heads-up when a friend finishes a book. Pick which ones in Settings.",
      },
      {
        icon: "square.and.arrow.down",
        heading: "Share your review",
        body: "Five new designs for your review, saved straight to your photos.",
      },
      {
        icon: "person.crop.circle",
        heading: "Reviewer profiles",
        body: "Tap a reviewer's name to see their profile.",
      },
      {
        icon: "line.3.horizontal.decrease.circle",
        heading: "Military, and owned books first",
        body: "Filter by Military, and Pick From Your Shelf now picks books you own first.",
      },
    ],
  },
  {
    // Build 24 = App Store 1.1 (2026-11-27). Same app as TestFlight 23, but
    // App Store readers come from 1.0 (build 20) and never saw 22's note, so
    // this one carries 22 + 23. Wording approved by Rebekah.
    build: 24,
    title: "What's new in 1.1",
    items: [
      {
        icon: "paintbrush",
        heading: "A fresh look",
        body: "Settings, Find Readers, Top Shelf, What to Read Next, and author and series pages have a new look.",
      },
      {
        icon: "text.bubble",
        heading: "Reviews on book pages",
        body: "Read other readers' reviews right on the book page, and share your own as a story-ready image.",
      },
      {
        icon: "person.2",
        heading: "Buddy Reads",
        body: "Hosts can mark a buddy read finished, reopen it or cancel it, and the chat shows when someone starts, finishes or pauses the book.",
      },
      {
        icon: "person.text.rectangle",
        heading: "Tap an author",
        body: "Tap an author's name almost anywhere to open their page.",
      },
      {
        icon: "checkmark.seal",
        heading: "Verified authors",
        body: "Authors can claim their page, and content ratings now say Unverified, Verified or Author-verified.",
      },
      {
        icon: "rectangle.split.2x1",
        heading: "Made for iPhone Duo",
        body: "Open it up and tbr*a spreads across both screens.",
      },
    ],
    footer: "Tell us what you think with the flag button.",
  },
  {
    // Build 23 (TestFlight, 2026-11-25). Wording approved by Rebekah.
    build: 23,
    title: "What's new",
    items: [
      {
        icon: "paintbrush",
        heading: "A fresh look",
        body: "Settings, Edit Profile, Find Readers, your follow lists, the shelf editor, Top Shelf and What to Read Next all have the new design.",
      },
      {
        icon: "person.text.rectangle",
        heading: "Tap an author",
        body: "Author names on series pages, shelves, Home and buddy reads now open the author's page.",
      },
      {
        icon: "rectangle.split.2x1",
        heading: "Made for iPhone Duo",
        body: "Open it up and tbr*a spreads across both screens, with navigation down the right side.",
      },
    ],
    footer: "Tell us what you think with the flag button.",
  },
  {
    // Build 22 (TestFlight, 2026-11-25). Released at Rebekah's request
    // ("upload to TestFlight all together"). Build 21 was uploaded but never
    // released; 22 adds the search → series/author top-bar fix.
    build: 22,
    title: "What's new",
    items: [
      {
        icon: "text.bubble",
        heading: "Reviews on book pages",
        body: "Read other readers' reviews right on the book page. Books you've reviewed now say \u201CEdit your review.\u201D",
      },
      {
        icon: "square.and.arrow.up",
        heading: "Share your review",
        body: "After you post a review, share it as a story-ready image or save it to your photos.",
      },
      {
        icon: "person.2",
        heading: "Buddy Reads",
        body: "Hosts can mark a buddy read finished, reopen it, or cancel it. When someone starts, finishes or pauses the book, the chat says so, and you can share your reading updates there too.",
      },
      {
        icon: "checkmark.seal",
        heading: "Verified authors",
        body: "Authors can claim their author page. Once we confirm it's them, they get a Verified Author badge and can confirm their books' content ratings.",
      },
      {
        icon: "shield.lefthalf.filled",
        heading: "Content ratings",
        body: "Ratings now say Unverified, Verified or Author-verified, and the content-flag box has a new look.",
      },
      {
        icon: "paintbrush",
        heading: "Author & series pages",
        body: "A new look, built from the books' covers.",
      },
    ],
    footer: "Tell us what you think with the flag button.",
  },
  {
    // Build 20 (TestFlight, 2026-11-19). Wording approved by Rebekah.
    build: 20,
    title: "What's new",
    items: [
      {
        icon: "target",
        heading: "Custom goals (Based Readers)",
        body: "Set goals for pages read, hours listened, days read, or books in a genre. Books you're reading count as you go, and you can fill in a missing page count or audiobook length yourself. Find them on Stats.",
      },
      {
        icon: "arrow.clockwise",
        heading: "Reading goal",
        body: "Re-reads now count toward your goal. Edit your goal right from the Stats card.",
      },
      {
        icon: "person.crop.circle",
        heading: "Profiles",
        body: "A new look for your profile and everyone else's, with your latest covers on the Read, Reading and TBR cards.",
      },
      {
        icon: "books.vertical",
        heading: "Shelves",
        body: "Shelves look like real bookshelves again, and Top Shelf has an Add Books button.",
      },
      {
        icon: "person.2",
        heading: "Buddy Reads",
        body: "A new look, and the list shows who's actually hosting.",
      },
      {
        icon: "photo",
        heading: "Profile pictures",
        body: "Profile pictures load reliably again.",
      },
    ],
    footer: "Tell us what you think with the flag button.",
  },
  {
    // Build 19 is the first build that can show a note, so this one also
    // carries what arrived in build 18.
    build: 19,
    title: "What's new",
    items: [
      {
        icon: "eye.slash",
        heading: "Goal & Streak",
        body: "Not a goals person? You can now hide the reading goal, the streak, or both. Go to Settings, then Display, or press and hold either tile on Home.",
      },
      {
        icon: "square.grid.2x2",
        heading: "Up Next",
        body: "Book titles show in full, and reordering is one move. Hold a book, drag it, let go. Shelves, Top Shelf and the books on a shelf reorder the same way.",
      },
      {
        icon: "house",
        heading: "Home",
        body: "Tap your reading goal to see the books you finished this year. Pick From Your Shelf has a new look, and Reading Now cards are roomier.",
      },
      {
        icon: "person.2",
        heading: "Friends Activity",
        body: "A new look, with “See more” opening the full list. You can share a reading note with friends; it stays private unless you switch sharing on for that note.",
      },
      {
        icon: "note.text",
        heading: "Book pages",
        body: "Your note to self now shows on the book page.",
      },
      {
        icon: "chart.bar",
        heading: "Stats",
        body: "A fuller reading goal card and a new streak card.",
      },
      {
        icon: "paintbrush",
        heading: "Design refresh",
        body: "The new look now covers Shelves, series pages, sign-in and the welcome screens.",
      },
    ],
    footer: "Tell us what you think with the flag button.",
  },
];

/** The newest note at or below `build`, or null when there is none. */
export function whatsNewForBuild(build: number): WhatsNewNote | null {
  if (!Number.isFinite(build) || build <= 0) return null;
  let best: WhatsNewNote | null = null;
  for (const note of WHATS_NEW_NOTES) {
    if (note.build <= build && (!best || note.build > best.build)) best = note;
  }
  return best;
}
