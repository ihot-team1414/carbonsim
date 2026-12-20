// The server chooses the nearest supported region to the lobby creator,
// or the creator can choose a meeting point for a geographically split team.
export const regions = {
  sfo1: ['US West', 38, -122],
  iad1: ['US East', 39, -77],
  fra1: ['Europe', 50, 9],
  hnd1: ['Asia Pacific', 36, 140],
} as const
export type Region = keyof typeof regions
export type ArenaRoute = { node: string; region: Region; url: string; expires: number }
export function nearestRegion(latitude: string | null, longitude: string | null): Region {
  if (!latitude || !longitude || !Number.isFinite(+latitude) || !Number.isFinite(+longitude))
    return 'iad1'
  const rad = Math.PI / 180
  const lat = +latitude * rad
  const distance = (r: Region) => {
    const [, x, y] = regions[r]
    return (
      Math.sin((x * rad - lat) / 2) ** 2 +
      Math.cos(x * rad) * Math.cos(lat) * Math.sin(((y - Number(longitude)) * rad) / 2) ** 2
    )
  }
  return (Object.keys(regions) as Region[]).sort((a, b) => distance(a) - distance(b))[0]
}
