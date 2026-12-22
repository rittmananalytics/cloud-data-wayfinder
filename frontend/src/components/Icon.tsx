// Small line icons drawn for Wayfinder.
const paths: Record<string, string> = {
  chevronLeft: "M15 5l-7 7 7 7",
  chevronRight: "M9 5l7 7-7 7",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M16 3.5a4 4 0 0 1 0 7.5M19 15c2 .7 3 2.6 3 6",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  download: "M12 3v12M7 10l5 5 5-5M4 19h16",
  images: "M3 5h14v12H3zM7 21h14V9M3 14l4-4 4 4 2-2 4 4",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  search: "M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm5.2 12.2L21 21",
  gear: "M10.3 5L10.5 2.1L13.5 2.1L13.7 5L15.7 5.8L17.9 4L20 6.1L18.2 8.3L19 10.3L21.9 10.5L21.9 13.5L19 13.7L18.2 15.7L20 17.9L17.9 20L15.7 18.2L13.7 19L13.5 21.9L10.5 21.9L10.3 19L8.3 18.2L6.1 20L4 17.9L5.8 15.7L5 13.7L2.1 13.5L2.1 10.5L5 10.3L5.8 8.3L4 6.1L6.1 4L8.3 5.8zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z",
  help: "M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.5",
  user: "M12 12a4 4 0 1 1 0-8 4 4 0 0 1 0 8zM4 21c1-4 4.5-6 8-6s7 2 8 6",
  close: "M6 6l12 12M18 6 6 18",
  table: "M3 5h18v14H3zM3 10h18M9 10v9",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  view: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zm10-3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z",
  plus: "M12 5v14M5 12h14",
  tag: "M3 12V3h9l9 9-9 9zM7.5 7.5h.01",
  calendar: "M4 6h16v15H4zM4 10h16M8 3v4M16 3v4",
  pin: "M12 21s-7-6.5-7-12a7 7 0 1 1 14 0c0 5.5-7 12-7 12zm0-9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  relate: "M6 18a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5zM18 11a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5zM8.2 14.3l7.6-4.6M4 21h16",
  hide: "M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.7M6.6 7.6C3.8 9.4 2 12 2 12s4 6 10 6c1.6 0 3-.4 4.3-1M9.9 9.9a3 3 0 0 0 4.2 4.2",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  back: "M19 12H5M11 6l-6 6 6 6",
  save: "M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7",
  wrench: "M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 6.7-6.7a4 4 0 0 1-5-5L13 5zM3 21l6-6",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  chevron: "M6 9l6 6 6-6",
  undo: "M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  play: "M7 4v16l13-8z",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  expand: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  shrink: "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5",
  edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  layout: "M3 4h18v16H3zM9 4v16M15 4v16",
  database: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  compass: "M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20zm4-14-2.5 5.5L8 16l2.5-5.5z",
  "chevron-right": "M9 6l6 6-6 6",
  "chevron-left": "M15 6l-6 6 6 6",
  folder: "M3 6h6l2 2h10v11H3z",
  grip: "M8.5 6h1M14.5 6h1M8.5 12h1M14.5 12h1M8.5 18h1M14.5 18h1",
  check: "M4 12.5l5 5L20 6.5",
  hash: "M5 9h15M4 15h15M10 4 8 20M16 4l-2 16",
  text: "M5 7V5h14v2M12 5v14M9 19h6",
  clock: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM12 7v5l3 2",
  toggle: "M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7zM8 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  bolt: "M13 3 5 14h6l-1 7 8-11h-6z",
  more: "M5 11.5v1M12 11.5v1M19 11.5v1",
  route: "M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 17h7a3.5 3.5 0 0 0 0-7H9a3 3 0 0 1 0-6h1",
  library: "M4 4h4v16H4zM8 4h4v16H8zM13.5 5l4-1 3.5 15-4 1z",
  dashboard: "M4 4h10v7H4zM17 4h3v7h-3zM4 14h5v6H4zM12 14h8v6h-8z",
  trend: "M3 17l6-6 4 4 8-9M15 6h6v6",
  filter: "M4 5h16l-6 8v6l-4-2v-4z",
  swap: "M7 4 3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7",
  tack: "M9 3h6l-1 6 4 4H6l4-4zM12 13v8",
  braces: "M9 4H8a2 2 0 0 0-2 2v4l-2 2 2 2v4a2 2 0 0 0 2 2h1M15 4h1a2 2 0 0 1 2 2v4l2 2-2 2v4a2 2 0 0 1-2 2h-1",
  target: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8z",
  arrow: "M5 12h14M13 6l6 6-6 6",
  bars: "M4 4v16M4 7h14M4 12h9M4 17h12",
  line: "M3 17l5-6 5 3 8-9M3 21h18",
  area: "M3 18l5-7 5 3 8-8v12z",
  timeline: "M3 12h18M6 9v6M12 6v12M18 9v6",
  scatter: "M4 20h16M4 20V4M9 15h.01M12 10h.01M16 13h.01M17 7h.01M8 9h.01",
  box: "M12 3v4M12 17v4M8 7h8v10H8zM8 12h8",
  donut: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zM12 3v5.5M15 14l5 3",
  globe: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  flow: "M5.5 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM5.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18.5 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8 5.5h1.5c3.5 0 3 6.5 6.5 6.5M8 18.5h1.5c3.5 0 3-6.5 6.5-6.5",
  recipe: "M6 17V3h11.5v14M3.5 17H14v1.5a2.5 2.5 0 0 0 5 0V17h-5M16.5 21H6a2.5 2.5 0 0 1-2.5-2.5V17M9 7.5h5.5M9 12h5.5",
  stop: "M6 6h12v12H6z",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4",
};

export default function Icon({ name, size = 18, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] ?? ""} />
    </svg>
  );
}
