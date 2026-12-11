export function getLoggerYOffset(
  fileId: string,
  yOffset: number,
  excludedLoggers: ReadonlySet<string>
): number {
  return excludedLoggers.has(fileId) ? 0 : yOffset;
}
