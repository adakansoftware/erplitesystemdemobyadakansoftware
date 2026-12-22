import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import type { BadgeVariant } from '@/lib/ui-meta'

type SummaryCardProps = {
  label: string
  value: string | number
  badge?: string
  badgeVariant?: BadgeVariant
  valueClassName?: string
}

export function SummaryCard({
  label,
  value,
  badge,
  badgeVariant = 'secondary',
  valueClassName,
}: SummaryCardProps) {
  return (
    <Card className="min-w-0 gap-0 max-sm:py-3">
      <CardContent className="flex flex-wrap items-center justify-between gap-2 max-sm:px-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs text-muted-foreground sm:text-sm">{label}</span>
          <span className={`wrap-anywhere tabular-nums max-sm:text-base ${valueClassName ?? 'text-2xl font-semibold'}`}>
            {value}
          </span>
        </div>
        {badge ? <Badge variant={badgeVariant}>{badge}</Badge> : null}
      </CardContent>
    </Card>
  )
}
