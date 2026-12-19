// A hidden loader alone can match before the lazy React screen has mounted.
export async function sceneReady(page) {
  await page.locator('canvas.world').waitFor()
  await page.locator('#loading').waitFor({ state: 'hidden' })
}
