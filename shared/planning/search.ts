// The model supplies its own state metric, lattice, and collision tests.
// A direct connection and a post-search shortcut may need different
// sampling resolutions than the much shorter lattice edges.
export type SearchModel<Q, Key> = {
  key(q: Q): Key
  neighbors(q: Q): Iterable<Q>
  distance(a: Q, b: Q): number
  blocked(q: Q): boolean
  clear(a: Q, b: Q, edge: 'direct' | 'step' | 'shortcut'): boolean
  maxExpansions: number
  connectWithin?: number
  weight?: number
  tolerance?: number
}

type State<Q> = { q: Q; g: number; f: number; prev?: State<Q> }

// Weighted A* with a direct-line fast path and greedy shortcutting.
// Keep the neighbor order deterministic for equal-cost alternatives.
export function weightedPath<Q, Key>(a: Q, b: Q, model: SearchModel<Q, Key>): Q[] | undefined {
  const { distance, clear, weight = 1, connectWithin = Infinity, tolerance = 0 } = model
  if (model.blocked(a) || model.blocked(b)) return
  if (clear(a, b, 'direct')) return [a, b]
  const heap: State<Q>[] = [],
    seen = new Map<Key, number>()
  const push = (s: State<Q>) => {
    let i = heap.length
    while (i > 0) {
      const k = (i - 1) >> 1
      if (heap[k].f <= s.f) break
      heap[i] = heap[k]
      i = k
    }
    heap[i] = s
  }
  const pop = () => {
    const first = heap[0],
      last = heap.pop()!
    if (heap.length) {
      let i = 0
      while (i * 2 + 1 < heap.length) {
        let k = i * 2 + 1
        if (k + 1 < heap.length && heap[k + 1].f < heap[k].f) k++
        if (heap[k].f >= last.f) break
        heap[i] = heap[k]
        i = k
      }
      heap[i] = last
    }
    return first
  }
  seen.set(model.key(a), 0)
  push({ q: a, g: 0, f: 0 })
  let expanded = 0
  while (heap.length && expanded < model.maxExpansions) {
    const s = pop()
    // A cheaper path may have replaced this entry while it was queued.
    if (s.g !== seen.get(model.key(s.q))) continue
    expanded++
    if (distance(s.q, b) <= connectWithin && clear(s.q, b, 'direct')) {
      const path: Q[] = s.q === b ? [] : [b]
      for (let j: State<Q> | undefined = s; j; j = j.prev) path.unshift(j.q)
      const direct = [path[0]]
      for (let i = 0; i < path.length - 1;) {
        let j = path.length - 1
        while (j > i + 1 && !clear(path[i], path[j], 'shortcut')) j--
        direct.push(path[j])
        i = j
      }
      return direct
    }
    for (const q of model.neighbors(s.q)) {
      const key = model.key(q)
      const g = s.g + distance(s.q, q)
      if ((seen.get(key) ?? Infinity) <= g + tolerance) continue
      if (model.blocked(q)) {
        seen.set(key, -1)
        continue
      }
      if (!clear(s.q, q, 'step')) continue
      seen.set(key, g)
      push({ q, g, f: g + weight * distance(q, b), prev: s })
    }
  }
}
