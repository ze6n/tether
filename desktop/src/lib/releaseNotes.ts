export interface ReleaseNoteGroup {
  version: string;
  releasedAt?: string;
  stats?: string;
  items: string[];
  totalItems: number;
  footer?: string;
}

export interface ParsedReleaseNotes {
  releaseNotes: ReleaseNoteGroup[];
  omittedReleaseCount: number;
}

const MAX_RELEASE_NOTE_GROUPS = 6;
const MAX_ITEMS_PER_GROUP = 8;
const MAX_ITEM_LENGTH = 220;
const GITHUB_RELEASES_URL = "https://api.github.com/repos/ze6n/tether/releases?per_page=20";
const GITHUB_RELEASES_PAGE_URL = "https://github.com/ze6n/tether/releases";
const INTERNAL_COMMIT_LINE_RE = /^(?:chore|ci|build|docs|style|refactor|test)(?:\([^)]*\))?!?:\s*/i;
const TRAILING_HASH_RE = /\s*\([0-9a-f]{7,40}\)\s*$/i;

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);

  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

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

    if (stats === undefined && /^v?\d+\.\d+\.\d+\S*\s+·\s+/.test(plain)) {
      stats = plain.slice(plain.indexOf(" · ") + 3);
      continue;
    }

    if (/^#{1,6}\s+/.test(line)) continue;
    if (isIgnoredLine(plain)) continue;

    if (/^[-*]\s+/.test(line)) {
      const cleaned = line.replace(/^[-*]\s+/, "").replace(TRAILING_HASH_RE, "").trim();
      if (!cleaned || INTERNAL_COMMIT_LINE_RE.test(cleaned)) continue;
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

interface GitHubReleaseEntry {
  tag_name?: string;
  body?: string | null;
  published_at?: string | null;
  draft?: boolean;
  prerelease?: boolean;
}

export function getReleaseUrl(version: string): string {
  const clean = version.trim().replace(/^v/i, "");
  return `${GITHUB_RELEASES_PAGE_URL}/tag/v${clean}`;
}

export function getReleaseHistoryUrl(): string {
  return GITHUB_RELEASES_PAGE_URL;
}

export async function fetchMultiVersionReleaseNotes(
  currentVersion: string,
  targetVersion: string,
  fallback: { date?: string; body?: string }
): Promise<ParsedReleaseNotes> {
  const groups: ReleaseNoteGroup[] = [];

  try {
    const res = await fetch(GITHUB_RELEASES_URL, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      const releases = (await res.json()) as GitHubReleaseEntry[];
      const matching = releases
        .filter((r) => {
          if (!r.tag_name || r.draft || r.prerelease) return false;
          return (
            compareSemver(r.tag_name, currentVersion) > 0 &&
            compareSemver(r.tag_name, targetVersion) <= 0
          );
        })
        .sort((a, b) => compareSemver(b.tag_name ?? "", a.tag_name ?? ""));

      for (const rel of matching) {
        const version = (rel.tag_name ?? "").replace(/^v/i, "");
        const parsed = parseReleaseNoteBody(rel.body);
        if (parsed.totalItems === 0 && !parsed.stats && !parsed.footer) continue;
        groups.push({
          version,
          releasedAt: rel.published_at ?? undefined,
          ...parsed,
        });
      }
    }
  } catch {
    // Offline, timed out, or rate-limited; fall back to latest.json payload below.
  }

  if (groups.length === 0) {
    const parsed = parseReleaseNoteBody(fallback.body);
    if (parsed.totalItems > 0 || parsed.stats || parsed.footer) {
      groups.push({
        version: targetVersion.replace(/^v/i, ""),
        releasedAt: fallback.date,
        ...parsed,
      });
    }
  }

  return {
    releaseNotes: groups.slice(0, MAX_RELEASE_NOTE_GROUPS),
    omittedReleaseCount: Math.max(0, groups.length - MAX_RELEASE_NOTE_GROUPS),
  };
}
