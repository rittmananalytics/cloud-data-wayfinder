/** The guide page for the screen at this address, for the menu's user guide link. */
export function helpPageFor(pathname: string): string {
  if (pathname.startsWith("/help")) return pathname;
  if (/^\/(datasets\/[^/]+\/)?analyze/.test(pathname)) return "/help/analyze";
  if (/^\/(datasets\/[^/]+\/)?wrangle/.test(pathname)) return "/help/wrangle";
  if (/^\/(dashboards|shared)/.test(pathname)) return "/help/dashboards";
  if (pathname.startsWith("/flows")) return "/help/flows";
  if (pathname.startsWith("/assistants")) return "/help/ai-assistants";
  if (pathname.startsWith("/admin")) return "/help/administration";
  return "/help/library";
}
