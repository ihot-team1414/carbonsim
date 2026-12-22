import { Button, NativeSelect, NativeSelectOption, NativeSelectOptGroup } from './components'
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import {
  ArrowLeft,
  CameraIcon,
  ChevronDown,
  Close,
  Fullscreen,
  Minus,
  Plus,
  Recenter,
  Setup,
  View,
} from './icons'
import { cameras, popover, speedControl, zoomControl, panel, closeMenus } from './chrome'
import { menuUrl } from './Launch'
import type { store } from './store'

function useValue<T>(channel: ReturnType<typeof store<T>>) {
  return useSyncExternalStore(channel.subscribe, channel.read)
}
export function Rate() {
  const { speed, rates, choose } = useValue(speedControl)
  const open = useValue(popover) === 'speeds'
  return (
    <div className="popover">
      <Button
        id="rate"
        aria-expanded={open}
        aria-controls="speeds"
        title="Playback speed"
        onClick={() => popover.publish(open ? null : 'speeds')}
      >
        <span>{speed}×</span>
        <ChevronDown />
      </Button>
      <div className="menu paper" id="speeds" hidden={!open}>
        {rates.map((r) => (
          <Button key={r} aria-pressed={r === speed} onClick={() => choose(r)}>
            {r}×
          </Button>
        ))}
      </div>
    </div>
  )
}
export function Tools({
  children,
  season,
  director,
}: {
  children: ReactNode
  season: ReactNode
  director: ReactNode
}) {
  const open = useValue(popover) === 'viewMenu',
    expanded = useValue(panel)
  const { stations, station, view, views, select, pin } = useValue(cameras)
  const { zoom } = useValue(zoomControl)
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (!(e.target as Element).closest('.popover')) closeMenus()
    }
    document.addEventListener('click', outside)
    return () => document.removeEventListener('click', outside)
  }, [])
  const current = stations.find((s) => s.id === station)?.name ?? view
  return (
    <div className="header-right">
      <div className="popover">
        <Button
          id="view"
          title={(current ? current + ' · ' : '') + 'Camera, layers and help'}
          aria-label="Camera, layers and help"
          aria-controls="viewMenu"
          aria-expanded={open}
          onClick={() => popover.publish(open ? null : 'viewMenu')}
        >
          <View />
          <span>View</span>
        </Button>
        <div className="menu paper" id="viewMenu" hidden={!open}>
          <div className="menuHead">
            <h2>View</h2>
            <span id="fps" title="Rendered frames per second">
              — FPS
            </span>
            <Button
              aria-label="Close view menu"
              onClick={() => {
                document.getElementById('view')?.focus()
                closeMenus()
              }}
            >
              <Close />
            </Button>
          </div>
          <div className="menuCamera">
            {director}
            <div id="stationWrap" className="selectWrap">
              <NativeSelect
                id="station"
                aria-label="Pin camera to a station"
                value={station ?? ''}
                onChange={(e) => pin(e.target.value)}
              >
                <NativeSelectOption value="">Pin to a field station…</NativeSelectOption>
                {['Blue', 'Red'].map((side) => (
                  <NativeSelectOptGroup key={side} label={side + ' alliance'}>
                    {stations
                      .filter((s) => s.id.startsWith(side.toLowerCase() + '-'))
                      .map((s) => (
                        <NativeSelectOption key={s.id} value={s.id}>
                          {side} · {s.name}
                        </NativeSelectOption>
                      ))}
                  </NativeSelectOptGroup>
                ))}
              </NativeSelect>
              <ChevronDown />
            </div>
            <div id="views">
              {views.map((v) => (
                <Button
                  key={v}
                  className={v === view ? 'on' : ''}
                  aria-pressed={v === view}
                  onClick={() => select(v)}
                >
                  <CameraIcon name={v} />
                  {v}
                </Button>
              ))}
            </div>
            <div className="menu-tools">
              <Button id="home" title="Reset view (H)" aria-label="Reset view">
                <Recenter />
              </Button>
              <Button
                id="minus"
                title="Zoom out (−)"
                aria-label="Zoom out"
                onClick={() => zoom(1 / 0.82)}
              >
                <Minus />
              </Button>
              <Button id="plus" title="Zoom in (+)" aria-label="Zoom in" onClick={() => zoom(0.82)}>
                <Plus />
              </Button>
              <Button
                id="fullscreen"
                title="Fullscreen (F)"
                aria-label="Fullscreen"
                hidden={!document.fullscreenEnabled}
                onClick={() =>
                  document.fullscreenElement
                    ? document.exitFullscreen()
                    : document.documentElement.requestFullscreen()
                }
              >
                <Fullscreen />
              </Button>
            </div>
          </div>
          <div className="menuLayers">{children}</div>
          <div className="menuFoot">
            <a href={menuUrl()}>
              <ArrowLeft /> Main menu
            </a>
            {season}
          </div>
        </div>
      </div>
      <Button
        id="panelToggle"
        title={(expanded ? 'Hide' : 'Show') + ' controls (backslash)'}
        aria-label="Toggle driver station"
        aria-controls="controls"
        aria-expanded={expanded}
      >
        <Setup />
        <span>Setup</span>
      </Button>
    </div>
  )
}
export function Axes() {
  return (
    <svg viewBox="-35 -35 70 70" id="xyz" width="65" height="65">
      {['#e5404a', '#3f9b46', '#2f6bf2'].map((c, i) => (
        <g key={c}>
          <line stroke={c} strokeWidth="1.8" />
          <g>
            <rect fill={c} x="-8" y="-8" width="16" height="16" />
            <text y="3.5" textAnchor="middle" fill="white">
              {'XYZ'[i]}
            </text>
          </g>
        </g>
      ))}
    </svg>
  )
}
