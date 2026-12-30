const valid=p=>Number.isFinite(p?.x)&&Number.isFinite(p.y)
const visible=p=>valid(p)&&(p.visibility??1)>.48
const mix=(a,b,t)=>a+(b-a)*t
const distance=(a,b,ratio)=>Math.hypot((a.x-b.x)*ratio,a.y-b.y)
const distance3D=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)
const blend=(a,b,t)=>({...b,x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),z:mix(a.z??0,b.z??0,t)})

// Slow movements get a longer time constant. During a wave, favor the new
// measurement even when the browser is running at a low frame rate.
function gain(dt,displacement,scale){
  const speed=displacement/Math.max(scale,.001)*1000/dt
  return 1-Math.exp(-dt/(14+94/(1+speed*speed*2)))
}

function torso(pose,ratio,face){
  // Shoulder separation shrinks in a profile view. Use the face as a
  // second reference to avoid rejecting a nearby hand as impossibly large.
  const faceSpan=valid(face?.[234])&&valid(face?.[454])?distance(face[234],face[454],ratio):0
  const l=pose?.[11],r=pose?.[12]
  if(!visible(l)||!visible(r))return {width:Math.max(.32,faceSpan*2),inside:()=>false}
  const projected=Math.max(.01,distance(l,r,ratio))
  const width=Math.max(.08,projected,faceSpan*1.85)
  const ux=(l.x-r.x)*ratio/projected,uy=(l.y-r.y)/projected
  return {width,inside(p){
    const x=(p.x-(l.x+r.x)/2)*ratio/width,y=(p.y-(l.y+r.y)/2)/width
    const down=y*ux-x*uy
    return Math.abs(x*ux+y*uy)<.54&&down>-.08&&down<1.05
  }}
}

function candidate(points,world,wrist,body,ratio,forward){
  if(points?.length!==21||!points.every(valid))return null
  const d=(a,b)=>distance(points[a],points[b],ratio)
  const span=Math.max(d(0,9),d(5,17))
  if(span<Math.max(.009,body.width*.055)||span>body.width*(forward?2.3:1.6))return null
  if(points.some(p=>distance(p,points[0],ratio)>span*3.6))return null
  const center=blend(points[0],points[9],.55)
  const chest=body.inside(center)||body.inside(points[0])
  const error=visible(wrist)?distance(points[0],wrist,ratio):Infinity
  const supported=error<Math.max(span*.85,body.width*.16)
  const near=span>body.width*.46&&(forward||span>body.width*.68)
  if(chest&&!near&&visible(wrist)&&!supported&&(wrist.visibility??1)>.7)return null
  return {points,world,span,center,chest,supported,near}
}

function trackHand(state,next,now,dt,body,ratio){
  if(now-state.seen>(next?800:155)){
    // A long inference invalidates the old pose, but consecutive detections
    // in the same place still corroborate each other. Never reuse old points.
    if(next&&state.hand&&!state.pending)state.pending={center:state.hand.center,count:5}
    state.hand=null
  }
  const last=state.hand
  if(!next){
    state.pending=null
    return last
  }
  const movement=last?distance(last.center,next.center,ratio):Infinity
  const advancing=next.near&&last&&next.span<last.span*1.9&&movement<Math.max(next.span*.7,body.width*.35)
  const jump=last&&!advancing&&(movement>body.width*(next.chest ? .29 : .54)||
    next.span>last.span*1.9||next.span<last.span*.52)
  if(!last||jump){
    const pending=state.pending
    const close=pending&&distance(pending.center,next.center,ratio)<Math.max(next.span,body.width*.28)
    const count=close?pending.count+1:1
    state.pending={center:next.center,count}
    // A real hand can rest on the chest. Require corroboration, not a
    // permanent exclusion rectangle. A single spurious frame never wins.
    const required=next.chest?(next.supported||next.near?3:5):(next.supported?2:3)
    if(count<required)return last
  }else{
    const t=gain(dt,movement,body.width)
    next.points=next.points.map((p,i)=>blend(last.points[i],p,
      Math.max(t,gain(dt,distance(last.points[i],p,ratio),next.span*2))))
    if(next.world?.length===21&&last.world?.length===21){
      next.world=next.world.map((p,i)=>blend(last.world[i],p,Math.max(t,.48)))
    }
    next.center=blend(last.center,next.center,t)
  }
  state.pending=null
  state.seen=now
  state.hand=next
  return next
}

// Pose wrists also drive the arms when no detailed hand is visible. Gate
// those independently so a rejected chest detection cannot move the paw.
function trackJoint(state,p,now,dt,body,ratio,wrist,relative3D){
  if(now-state.seen>(visible(p)?800:175)){
    if(visible(p)&&state.point&&!state.pending)state.pending={p:state.point,count:4}
    state.point=null
  }
  const last=state.point
  if(!visible(p)){
    state.pending=null
    return last
  }
  const change=last?distance(last,p,ratio):Infinity
  const prior=last?.relative3D
  const movement=relative3D&&prior?distance3D(relative3D,prior):0
  const jump3D=movement>.18
  const chest=wrist&&body.inside(p)
  if(jump3D||(chest&&(!last||change>body.width*.22))||(last&&change>body.width*.48)){
    const pending=state.pending
    // A depth reversal may leave the same image coordinates. Require a
    // second consistent observation before the elbow changes sides.
    const consistent=pending&&distance(pending.p,p,ratio)<body.width*.25&&
      (!jump3D||pending.relative3D&&distance3D(relative3D,pending.relative3D)<.15)
    const count=consistent?pending.count+1:1
    state.pending={p,count,relative3D}
    if(count<(chest&&!last?4:2))return last
  }
  state.pending=null
  state.seen=now
  // Hold and release each metric sample with its corresponding 2D joint.
  // A straight reach can move considerably in depth with almost no XY motion.
  const rate=Math.max(gain(dt,change,body.width),gain(dt,movement,.34))
  state.point=last?blend(last,p,rate):{...p}
  state.point.relative3D=relative3D&&prior?blend(prior,relative3D,rate):relative3D
  return state.point
}

export function createTrackingFilter(){
  let previous,states={}
  return function filter(result,ratio,now,trackArms=true,trackHands=true){
    const raw=result.poseLandmarks?.[0]
    const pose=raw?.slice()
    const hands={landmarks:[],worldLandmarks:[],sides:[]}
    if(!trackArms){
      // Keep the shoulders and hips. Without elbow, wrist or hand targets
      // the rig eases both arms down and relaxes the fingers.
      pose?.fill(null,13,23)
      states={}
      previous=undefined
      return {pose,hands}
    }
    const body=torso(raw,ratio,result.faceLandmarks?.[0])
    const metric=result.poseWorldLandmarks?.[0]
    if(!trackHands)pose?.fill(null,17,23)
    const dt=Math.max(10,Math.min(120,now-previous||40))
    // Camera/subject changes create a new filter. Drop all corroboration
    // immediately when both the pose and face disappear.
    if(!raw&&!result.faceLandmarks?.[0])states={}
    previous=now
    // Anatomical right maps to the rig's negative X before the CSS mirror.
    for(const [name,side,w] of [['right','L',16],['left','R',15]]){
      const state=states[side]??={elbow:{},wrist:{}}
      if(trackHands){
        const forward=metric?.[w-4]?.z-metric?.[w]?.z>.2||
          (raw?.[w-4]?.z-raw?.[w]?.z)*ratio>body.width*.6
        const next=candidate(result[name+'HandLandmarks']?.[0],result[name+'HandWorldLandmarks']?.[0],
          raw?.[w],body,ratio,forward)
        const hand=trackHand(state,next,now,dt,body,ratio)
        if(hand){
          hands.landmarks.push(hand.points)
          hands.worldLandmarks.push(hand.world)
          hands.sides.push(side)
        }
      }else{
        // Bypass the dropout hold, but keep the filtered pose wrist and elbow.
        state.hand=state.pending=null
      }
      if(pose){
        for(const [index,joint] of [[w-2,state.elbow],[w,state.wrist]]){
          const origin=metric?.[w-4],target=metric?.[index]
          const offset=valid(origin)&&valid(target)&&Number.isFinite(origin.z)&&Number.isFinite(target.z)
            ?{x:target.x-origin.x,y:target.y-origin.y,z:target.z-origin.z}:null
          const point=trackJoint(joint,raw[index],now,dt,body,ratio,index===w,offset)
          pose[index]=point??{...raw[index],visibility:0}
        }
      }
    }
    return {pose,hands}
  }
}
