/** Contour lines, as on a walking map. Decoration for the side menu and the sign-in page. */
function ring(cx: number, cy: number, r: number, p1: number, p2: number, n = 60): string {
  const points = Array.from({ length: n }, (_, i) => {
    const a = (Math.PI * 2 * i) / n;
    const k = r * (1 + 0.16 * Math.sin(3 * a + p1) + 0.07 * Math.sin(5 * a + p2) + 0.04 * Math.sin(8 * a + p1 * 2));
    return `${(cx + k * Math.cos(a)).toFixed(0)} ${(cy + k * 0.72 * Math.sin(a)).toFixed(0)}`;
  });
  return `M${points.join("L")}Z`;
}

export default function Contours({ cx, cy, rings, first = 26, gap = 24, color = "#4F60FF", strong = 0.22, faint = 0.1 }: {
  cx: number; cy: number; rings: number; first?: number; gap?: number; color?: string; strong?: number; faint?: number;
}) {
  return (
    <>
      {Array.from({ length: rings }, (_, i) => (
        <path key={i} d={ring(cx, cy, first + i * gap, 1.1 + i * 0.12, 2 - i * 0.1)} fill="none" stroke={color}
          strokeOpacity={i % 3 === 2 ? strong : faint} />
      ))}
    </>
  );
}
