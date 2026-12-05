import type { ReleaseNoteGroup } from "../../lib/releaseNotes"

function formatRelativeAge(isoDate: string): string | null {
  const parsed = Date.parse(isoDate)
  if (Number.isNaN(parsed)) return null

  const diffMs = Math.max(0, Date.now() - parsed)
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 60) return mins <= 1 ? "just now" : `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return days === 0 ? "today" : `${days}d ago`
}

interface SidebarUpdateReleaseNotesProps {
  title: string
  actionHint: string
  version: string
  releaseNotes: ReleaseNoteGroup[]
  omittedReleaseCount: number
}

export function SidebarUpdateReleaseNotes({
  title,
  actionHint,
  version,
  releaseNotes,
  omittedReleaseCount,
}: SidebarUpdateReleaseNotesProps) {
  const primary = releaseNotes.find((group) => group.version === version) ?? releaseNotes[0]
  const primaryAge = primary?.releasedAt ? formatRelativeAge(primary.releasedAt) : null

  return (
    <div className="flex max-h-[calc(var(--available-height)-0.5rem)] min-h-0 w-72 max-w-[min(24rem,calc(100vw-2rem))] flex-col text-left text-pretty">
      <div className="shrink-0 border-b border-border/60 pb-2">
        <div className="text-xs leading-5 font-semibold text-foreground">{title}</div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] leading-4 text-muted-foreground">
          <span>{primaryAge ? `v${version} · ${primaryAge}` : `v${version}`}</span>
          <span>{actionHint}</span>
        </div>
      </div>

      <div className="min-h-0 max-h-[min(24rem,calc(100vh-8rem))] overflow-y-auto pt-2.5 pr-1">
        {releaseNotes.map((group, index) => {
          const groupAge = group.releasedAt ? formatRelativeAge(group.releasedAt) : null
          const omittedItems = Math.max(0, group.totalItems - group.items.length)

          return (
            <section key={group.version} className={index > 0 ? "mt-3.5 border-t border-border/40 pt-3" : undefined}>
              {index > 0 ? (
                <h3 className="mb-1.5 text-[11px] leading-4 font-medium text-muted-foreground">
                  {groupAge ? `v${group.version} · ${groupAge}` : `Changes in v${group.version}`}
                </h3>
              ) : null}

              {group.items.length > 0 ? (
                <ul className="space-y-1.5 pl-4 text-xs leading-5 text-popover-foreground/90">
                  {group.items.map((item, itemIdx) => {
                    const highlight = /^\*\*([^*]+)\*\*\s*(.+)$/.exec(item)
                    return (
                      <li key={`${group.version}-${itemIdx}`} className="list-disc break-words">
                        {highlight ? (
                          <>
                            <strong className="font-semibold text-foreground">{highlight[1]}</strong>{" "}
                            {highlight[2]}
                          </>
                        ) : (
                          item
                        )}
                      </li>
                    )
                  })}
                </ul>
              ) : null}

              {group.footer ? (
                <p className="mt-2 text-[11px] leading-4 font-medium text-muted-foreground">
                  {group.footer}
                </p>
              ) : null}

              {group.stats || omittedItems > 0 ? (
                <p className="mt-1 text-[11px] leading-4 text-muted-foreground/80">
                  {group.stats ?? `${omittedItems} more ${omittedItems === 1 ? "change" : "changes"}`}
                </p>
              ) : null}
            </section>
          )
        })}

        {omittedReleaseCount > 0 ? (
          <p className="mt-3 border-t border-border/40 pt-2 text-[11px] leading-4 text-muted-foreground">
            {omittedReleaseCount} older {omittedReleaseCount === 1 ? "release" : "releases"} on GitHub
          </p>
        ) : null}
      </div>
    </div>
  )
}
