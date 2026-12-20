/** The guide page for the screen at this address, for the header's help button. */
export function helpPageFor(pathname: string): string {
  if (pathname.startsWith("/help")) return pathname;
  if (/^\/datasets\/[^/]+\/explore/.test(pathname)) return "/help/explore";
  if (/^\/datasets\/[^/]+\/transform/.test(pathname)) return "/help/transform";
  if (pathname.startsWith("/projects/") || pathname.startsWith("/shared/")) return "/help/discover";
  if (pathname.startsWith("/admin")) return "/help/administration";
  return "/help/catalog";
}
