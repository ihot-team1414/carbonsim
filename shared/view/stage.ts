import * as T from 'three'
import { createFinish } from './finish'
import { createGround, ground, type GroundPhotos } from './ground'
import { arenaLights } from './lighting'
import { createLampShade } from './shade'
import type { Quality } from './quality'
import { createShadowCache } from './shadows'
import { createBackdrop, createVenue, washes } from './venue'

// The default shadow kernel rotates with the screen pixel. Under close-up
// cameras that reads as moving grit, so use a fixed grid of hardware-filtered
// taps. Heads spread along a truss blur a shadow by how far it has fallen. The
// height map from `shade` says how high the blocker is, so an arm draws a tight
// line on its own deck and the truss overhead almost none on a robot.
// The 20.4 x 12.9 m frustum needs a wider filter in Y to match X.
const kernel = T.ShaderChunk.shadowmap_pars_fragment.replace(
  /\/\/ Hardware PCF[\s\S]*?\) \* 0\.2;/,
  `
    vec2 texel = vec2(1.,1.58)/shadowMapSize;
    float spread = 1.6, fade = 0.;
    bool many = false;
    #ifdef UNDER_LAMPS
      many = fine>.5;
      float y = cameraPosition.y-dot(viewMatrix[1].xyz,vViewPosition);
      float drop = max(0.,texture2D(lampHeights,shadowCoord.xy).b-y);
      spread = clamp(1.+7.*drop,1.,6.5);
      fade = .62*smoothstep(.35,1.8,drop);
    #endif
    shadow = 0.;
    if(many) {
      for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++) {
        vec2 o = vec2(float(i)+.35*float(j),j);
        shadow += float((2-abs(i))*(2-abs(j)))*texture(shadowMap,vec3(shadowCoord.xy+o*1.15*spread*texel,shadowCoord.z));
      }
      shadow /= 16.;
    } else {
      for(int i=0;i<4;i++)
        shadow += .25*texture(shadowMap,vec3(shadowCoord.xy+(vec2(i&1,i>>1)*2.-1.)*.7*spread*texel,shadowCoord.z));
    }
    shadow = mix(shadow,1.,fade);
  `,
)
// Every lit material on the page shares this chunk, including ones made later.
T.ShaderChunk.shadowmap_pars_fragment = kernel

export type HallOptions = {
  /** Which end wall carries the blue wash. Matches fieldSurfaces. */
  blueAtLeft?: boolean
  photos: GroundPhotos
}

export function stageLighting(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  cx: number,
  cz: number,
  hall: HallOptions,
  quality: Quality,
) {
  // Ordered as the ends are, -X first.
  const endWash = hall.blueAtLeft ? [washes.blue, washes.red] : [washes.red, washes.blue]
  createGround(scene, renderer, cx, cz, hall.photos, endWash)
  scene.add(createBackdrop(cx, cz))
  // Traced light around the robot in the solo views is built into its shaders.
  // Decide once, from the setting the page starts with.
  const rays = quality.fine && renderer.capabilities.maxFragmentUniforms >= 256
  const finish = createFinish(renderer)
  ground.feed.value = finish.feed ?? null
  const updateVenue = createVenue(scene, cx, cz, endWash, finish.feed)
  const { key, ready } = arenaLights(scene, renderer, cx, cz, hall.photos.probe)
  const updateLampShade = createLampShade(scene, renderer, key, cx, cz)
  const cacheShadows = createShadowCache(scene, renderer, key)
  let settings = quality
  return {
    rays,
    ready,
    finish,
    configure(next: Quality) {
      settings = next
      ground.fine.value = +next.fine
      finish.configure(next)
    },
    /** Bring every shadow up to date. False if the main pass must draw the map. */
    updateShadows() {
      cacheShadows()
      return updateLampShade(settings.shadeEvery)
    },
    update(camera: T.PerspectiveCamera) {
      updateVenue(camera)
    },
  }
}
