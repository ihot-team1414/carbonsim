// Treat profile names as untrusted display data. IDs still come from the host.
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return ''
  return Array.from(
    value
      .slice(0, 64)
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, 16)
    .join('')
    .trim()
}
