export function opener(platform, url) {
  if (platform === "windows") return ["rundll32", ["url.dll,FileProtocolHandler", url]];
  if (platform === "macos") return ["open", [url]];
  return ["xdg-open", [url]];
}
