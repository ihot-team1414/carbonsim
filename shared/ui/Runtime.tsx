import { useEffect, useState, type ReactNode } from 'react'

// A simulator owns one WebGL context, audio engine and input loop for the
// page lifetime. Load it only after the control surface has been committed.
export function Runtime({ load, children }: { load: () => Promise<unknown>; children: ReactNode }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    load().catch((error) => {
      console.error(error)
      setFailed(true)
    })
  }, [load])
  if (failed)
    return (
      <div role="alert" className="startupError">
        Could not start the simulator. <a href={location.href}>Retry</a>
      </div>
    )
  return children
}
