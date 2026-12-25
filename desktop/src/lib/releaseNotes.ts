export interface ReleaseNoteGroup {
  version: string;
  releasedAt?: string;
  stats?: string;
  items: string[];
  totalItems: number;
  footer?: string;
}

const MAX_ITEMS_PER_GROUP = 8;
const MAX_ITEM_LENGTH = 220;
const GITHUB_RELEASES_PAGE_URL = "https://github.com/ze6n/tether/releases";
const INTERNAL_COMMIT_LINE_RE = /^(?:chore|ci|build|docs|style|refactor|test)(?:\([^)]*\))?!?:\s*/i;
const TRAILING_HASH_RE = /\s*\([0-9a-f]{7,40}\)\s*$/i;

function truncateItem(item: string): string {
  if (item.length <= MAX_ITEM_LENGTH) return item;
  return `${item.slice(0, MAX_ITEM_LENGTH - 3).trimEnd()}...`;
}

function isIgnoredLine(plain: string): boolean {
  const lower = plain.toLowerCase().trim();
  return (
    lower === "" ||
    lower === "what's changed" ||
    lower === "whats changed" ||
    lower.startsWith("changes since ") ||
    lower.startsWith("initial release commits up to ") ||
    lower.startsWith("no code commits between ") ||
    lower === "initial release." ||
    lower === "new contributors" ||
    lower === "full changelog" ||
    /^full changelog:\s*\S+/.test(lower)
  );
}

export function parseReleaseNoteBody(
  body: string | undefined | null
): Omit<ReleaseNoteGroup, "version" | "releasedAt"> {
  if (!body) return { items: [], totalItems: 0 };

  const detailsIdx = body.search(/<details>\s*<summary>\s*Full changelog\s*<\/summary>/i);
  const target = detailsIdx >= 0 ? body.slice(0, detailsIdx) : body;

  let stats: string | undefined;
  let footer: string | undefined;
  const items: string[] = [];
  let totalItems = 0;

  for (const rawLine of target.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const plain = line.replace(/\*\*([^*]+)\*\*/g, "$1").trim();

    if (/^###\s+Plus\s+\d+\s+more\s+/i.test(plain)) {
      footer = plain.replace(/^###\s+/, "");
      continue;
    }

    if (
      items.length === 0 &&
      /^\d+\s+(?:bug fix|bug fixes|performance improvement|performance improvements|bug fixes and performance improvements)\.?$/i.test(
        plain
      )
    ) {
      footer = plain;
      continue;
    }

    const statsMatch = /^v?\d+\.\d+\.\d+\S*\s+·\s+(.+)$/.exec(plain);
    if (stats === undefined && statsMatch) {
      stats = statsMatch[1].trim();
      continue;
    }

    if (/^#{1,6}\s+/.test(line)) continue;
    if (isIgnoredLine(plain)) continue;

    if (/^[-*]\s+/.test(line)) {
      const cleaned = line.replace(/^[-*]\s+/, "").replace(TRAILING_HASH_RE, "").trim();
      if (!cleaned || isIgnoredLine(cleaned) || INTERNAL_COMMIT_LINE_RE.test(cleaned)) continue;
      totalItems += 1;
      if (items.length < MAX_ITEMS_PER_GROUP) {
        items.push(truncateItem(cleaned));
      }
    }
  }

  return {
    items,
    totalItems,
    ...(stats ? { stats } : {}),
    ...(footer ? { footer } : {}),
  };
}

export function getReleaseUrl(version: string): string {
  const clean = version.trim().replace(/^v/i, "");
  return `${GITHUB_RELEASES_PAGE_URL}/tag/v${clean}`;
}

export function buildReleaseNotesFromLatestJson(
  version: string,
  payload: { date?: string; body?: string }
): ReleaseNoteGroup[] {
  const parsed = parseReleaseNoteBody(payload.body);
  if (parsed.totalItems === 0 && !parsed.stats && !parsed.footer) {
    return [];
  }
  return [
    {
      version: version.replace(/^v/i, ""),
      releasedAt: payload.date,
      ...parsed,
    },
  ];
}
