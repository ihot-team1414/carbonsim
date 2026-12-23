// Every test file may plan, and planning runs the physics engine. Load it once.
import { loadPhysics } from '../shared/physics/rigid'

await loadPhysics()
