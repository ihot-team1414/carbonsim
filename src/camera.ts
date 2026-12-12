import { FIELD_CENTER_X, FIELD_CENTER_Z } from './fieldLayout'

// Glide between randomly selected camera shots. Use a uniform cubic spline
// for the centre, bearing and radius so the camera never stalls at a knot.
export class FieldTour {
  private u=0
  private side=1
  private knot=0
  private controls:number[][]=[]
  constructor(private random=Math.random) {
    this.side=random()<.5?1:-1
    for(let i=0;i<4;i++) this.controls.push(this.next())
  }
  private next(){
    if(this.knot++%2===0)this.side*=-1
    return [
      FIELD_CENTER_X + this.side*(4.5+this.random()*2.4),
      FIELD_CENTER_Z + (this.random()-.5)*3,
      Math.PI + (this.random()-.5)*1.8,
      .5+this.random()*.46,
      7+this.random()*5,
    ]
  }
  sample(dt:number,aspect:number){
    this.u+=dt/6
    while(this.u>=1){
      this.u--
      this.controls.shift()
      this.controls.push(this.next())
    }
    const t=this.u,u=1-t
    const [a,b,c,d]=this.controls
    const [x,z,yaw,elevation,distance]=a.map((v,i)=> (v*u**3+b[i]*(4-6*t*t+3*t**3)+c[i]*(4-6*u*u+3*u**3)+d[i]*t**3)/6)
    const radius=distance*Math.max(1,.93/Math.max(.42,aspect))
    return {x,z,dx:Math.sin(yaw)*Math.cos(elevation)*radius,dy:Math.sin(elevation)*radius,dz:Math.cos(yaw)*Math.cos(elevation)*radius}
  }
}

// Count completed scene draws. Paused scenes skip rendering, so an idle
// browser's animation callback rate is not a meaningful frame rate.
export class FrameRate {
  private start?:number
  private count=0
  sample(now:number,drew:boolean){
    if(this.start===undefined || now-this.start>2000){
      this.start=now
      this.count=0
      return
    }
    if(drew)this.count++
    const elapsed=now-this.start
    if(elapsed<750)return
    const rate=this.count*1000/elapsed
    this.start=now
    this.count=0
    return rate ? Math.max(1,Math.round(rate))+' FPS' : 'Idle'
  }
}
