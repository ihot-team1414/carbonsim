// Even seats are drivers and odd seats operators. A browser may supply
// one controller of each type. Only the simulation can mutate this roster.
export class Seats<T> {
  readonly owners: (number | null)[]
  private inputs = new Map<number, { at: number; value: T }>()
  constructor(
    robots: number,
    private neutral: () => T,
    private changed: (seat: number) => void,
  ) {
    this.owners = Array(robots * 2).fill(null)
  }
  claim(player: number, seat: number) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.owners.length) return false
    const current = this.owners[seat]
    if (current !== null && current !== player) return false
    const prev = this.owners.findIndex((owner, index) => owner === player && index % 2 === seat % 2)
    if (prev >= 0) {
      this.owners[prev] = null
      this.changed(prev)
    }
    if (current === null) {
      this.owners[seat] = player
      this.changed(seat)
    }
    this.inputs.delete(player)
    return true
  }
  leave(player: number) {
    this.owners.forEach((owner, index) => {
      if (owner === player) {
        this.owners[index] = null
        this.changed(index)
      }
    })
    this.inputs.delete(player)
  }
  input(player: number, value: T, now: number) {
    if (this.owners.includes(player)) this.inputs.set(player, { at: now, value })
  }
  clearInputs() {
    this.inputs.clear()
  }
  // A stalled link immediately goes neutral. Only an empty seat runs AI.
  read(seat: number, now: number): T | undefined {
    const player = this.owners[seat]
    if (player === null) return
    const sample = this.inputs.get(player)
    return sample && now - sample.at <= 300 ? sample.value : this.neutral()
  }
}
