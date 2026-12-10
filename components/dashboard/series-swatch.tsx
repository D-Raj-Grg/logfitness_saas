/**
 * Legend keys that look like the marks they name, so two series stay apart in
 * a black-and-white print and for anyone who cannot tell the colours apart.
 */
function Line({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M0 6H12" stroke={color} strokeWidth={2} strokeDasharray={dashed ? '4 2' : undefined} />
    </svg>
  )
}

export const SolidLineKey = () => <Line color="var(--chart-1)" />

export const DashedLineKey = () => <Line color="var(--chart-3)" dashed />

export const BarKey = () => (
  <svg viewBox="0 0 12 12" aria-hidden="true">
    <rect x={2} y={1} width={8} height={11} rx={2} fill="var(--chart-1)" />
  </svg>
)
