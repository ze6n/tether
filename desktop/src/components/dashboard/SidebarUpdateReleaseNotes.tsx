import { ExternalLink } from "lucide-react"
import { getReleaseHistoryUrl, getReleaseUrl, type ReleaseNoteGroup } from "../../lib/releaseNotes"

function formatRelativeAge(isoDate: string): string | null {
  const parsed = Date.parse(isoDate)
  if (Number.isNaN(parsed)) return null

  const diffMs = Math.max(0, Date.now() - parsed)
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 60) return mins <= 1 ? "today" : `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return days <= 0 ? "today" : `${days}d ago`
}

function ReleaseLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="mt-1 inline-flex items-center gap-1 rounded-sm text-xs leading-5 text-muted-foreground underline-offset-2 outline-none transition-colors hover:text-foreground hover:underline focus-visible:text-foreground"
    >
      {children}
      <ExternalLink aria-hidden className="size-3 shrink-0" strokeWidth={2} />
    </a>
  )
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
  version,
  releaseNotes,
  omittedReleaseCount,
}: SidebarUpdateReleaseNotesProps) {
  const primary = releaseNotes.find((group) => group.version === version) ?? releaseNotes[0]
  const primaryAge = primary?.releasedAt ? formatRelativeAge(primary.releasedAt) : null

  return (
    <div className="flex max-h-[calc(var(--available-height)-0.5rem)] min-h-0 w-fit max-w-[min(24rem,calc(100vw-2rem))] flex-col text-left text-pretty">
      <div className="shrink-0 px-1">
        <div className="whitespace-nowrap text-sm leading-5 font-medium text-foreground">
          {title}
        </div>
        <div className="mt-0.5 text-xs leading-4 text-muted-foreground">
          {primaryAge ? `v${version} · ${primaryAge}` : `v${version}`}
        </div>
      </div>

      <div className="min-h-0 max-h-[min(28rem,calc(100vh-6rem))] overflow-y-auto px-1 pt-3 pb-1">
        {releaseNotes.map((group, index) => {
          const groupAge = group.releasedAt ? formatRelativeAge(group.releasedAt) : null
          const omittedItems = Math.max(0, group.totalItems - group.items.length)
          const releaseUrl = getReleaseUrl(group.version)
          const linkLabel =
            group.stats ??
            (omittedItems === 0
              ? "View release on GitHub"
              : `${omittedItems} more ${omittedItems === 1 ? "change" : "changes"} on GitHub`)
          const generated = group.stats !== undefined

          return (
            <section key={group.version} className={index > 0 ? "mt-4" : undefined}>
              {generated ? (
                group.version !== version ? (
                  <h3 className="mb-1 text-xs leading-4 font-medium text-muted-foreground">
                    {groupAge ? `v${group.version} · ${groupAge}` : `v${group.version}`}
                  </h3>
                ) : null
              ) : (
                <h3 className="mb-2 text-xs leading-4 font-semibold text-foreground">
                  {index === 0 ? "What's changed" : `Changes in v${group.version}`}
                </h3>
              )}

              {group.items.length > 0 ? (
                <ul className="space-y-1.5 pl-4 text-xs leading-5 text-popover-foreground/90">
                  {group.items.map((item, itemIdx) => {
                    const highlight = /^\*\*([^*]+)\*\*\s*(.+)$/.exec(item)
                    return (
                      <li key={`${group.version}-${itemIdx}`} className="list-disc break-words">
                        {highlight ? (
                          <>
                            <strong>{highlight[1]}</strong> {highlight[2]}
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
                <p className="mt-2 text-xs leading-5 font-semibold text-foreground">
                  {group.footer}
                </p>
              ) : null}

              <ReleaseLink href={releaseUrl}>{linkLabel}</ReleaseLink>
            </section>
          )
        })}

        {omittedReleaseCount > 0 ? (
          <div className="mt-3">
            <ReleaseLink href={getReleaseHistoryUrl()}>
              {`${omittedReleaseCount} older ${omittedReleaseCount === 1 ? "release" : "releases"} on GitHub`}
            </ReleaseLink>
          </div>
        ) : null}
      </div>
    </div>
  )
}
