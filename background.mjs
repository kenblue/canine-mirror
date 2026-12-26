// Only the scene outside the silhouette is available. Keep the camera's
// detail there, and reconstruct just the missing area at lower resolution.
function layer(w,h){
  const canvas=document.createElement('canvas')
  canvas.width=w
  canvas.height=h
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  return {canvas,ctx,w,h,image:ctx.createImageData(w,h)}
}

// Average only known samples. During expansion, each finer level replaces
// the interpolated color wherever a real background sample was available.
function reduce(src,dst){
  const a=src.image.data,b=dst.image.data
  b.fill(0)
  for(let y=0;y<src.h;y+=2)for(let x=0;x<src.w;x+=2){
    let r=0,g=0,blue=0,n=0
    for(let j=y;j<y+2&&j<src.h;j++)for(let i=x;i<x+2&&i<src.w;i++){
      const k=4*(j*src.w+i)
      if(!a[k+3])continue
      r+=a[k]
      g+=a[k+1]
      blue+=a[k+2]
      n++
    }
    if(!n)continue
    const k=4*((y>>1)*dst.w+(x>>1))
    b[k]=r/n
    b[k+1]=g/n
    b[k+2]=blue/n
    b[k+3]=255
  }
}

// Continue a wall or horizon across a gap only if we can see matching
// colors on both sides. Ignore narrow slivers between limbs.
function bridgeRows(data,w,h){
  const margin=5
  for(let row=0;row<w*h;row+=w){
    let run=0,left=-1
    for(let x=0;x<w;x++){
      const i=row+x
      if(!data[i*4+3]){
        if(run>=margin)left=i-1
        run=0
        continue
      }
      if(++run!==margin||left===-1)continue
      const right=i-margin+1
      if(right-left<margin)continue
      const a=(left-2)*4,b=(right+2)*4
      const diff=Math.max(Math.abs(data[a]-data[b]),Math.abs(data[a+1]-data[b+1]),Math.abs(data[a+2]-data[b+2]))
      if(diff>92)continue
      for(let j=left+1;j<right;j++){
        if(data[4*j+3])continue
        const t=(j-left)/(right-left)
        for(let c=0;c<3;c++)data[4*j+c]=data[a+c]*(1-t)+data[b+c]*t
        data[4*j+3]=255
      }
    }
  }
}

export function createSceneFill(width,height){
  const scale=192/Math.max(width,height)
  const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale))
  const base=layer(w,h),levels=[base]
  for(let x=w,y=h;x>1||y>1;){
    x=Math.ceil(x/2)
    y=Math.ceil(y/2)
    levels.push(layer(x,y))
  }
  const memory=new Uint8ClampedArray(w*h*4),stable=new Uint8Array(w*h)
  let fallback=[96,96,96]
  return function fill(ctx){
    base.ctx.globalCompositeOperation='copy'
    base.ctx.drawImage(ctx.canvas,0,0,w,h)
    const sample=base.ctx.getImageData(0,0,w,h).data
    const out=base.image.data
    let compared=0,changed=0
    for(let k=0;k<sample.length;k+=16){
      if(sample[k+3]<254||!memory[k+3])continue
      compared++
      const diff=Math.abs(sample[k]-memory[k])+Math.abs(sample[k+1]-memory[k+1])+Math.abs(sample[k+2]-memory[k+2])
      if(diff>84)changed++
    }
    if(compared>40&&changed>compared*.26){
      memory.fill(0)
      stable.fill(0)
    }
    out.set(memory)
    for(let i=0;i<w*h;i++){
      const k=i*4
      // Stay clear of soft segmentation edges and moving fingertips.
      if(sample[k+3]<254||(i>=w&&sample[k+3-4*w]<254)||(i<w*(h-1)&&sample[k+3+4*w]<254)||
         (i%w&&sample[k-1]<254)||(i%w!==w-1&&sample[k+7]<254)){
        stable[i]=0
        continue
      }
      for(let c=0;c<3;c++)out[k+c]=sample[k+c]
      out[k+3]=255
      if(stable[i]>=2){
        for(let c=0;c<4;c++)memory[k+c]=out[k+c]
      }else stable[i]++
    }
    bridgeRows(out,w,h)
    for(let i=1;i<levels.length;i++)reduce(levels[i-1],levels[i])
    const mean=levels.at(-1).image.data
    if(mean[3])fallback=[mean[0],mean[1],mean[2]]
    else mean.set([...fallback,255])
    for(let i=levels.length-1;i>=0;i--){
      const current=levels[i]
      current.ctx.putImageData(current.image,0,0)
      if(i+1===levels.length)continue
      current.ctx.globalCompositeOperation='destination-over'
      current.ctx.drawImage(levels[i+1].canvas,0,0,current.w,current.h)
    }
    ctx.globalCompositeOperation='destination-over'
    ctx.drawImage(base.canvas,0,0,width,height)
    ctx.globalCompositeOperation='source-over'
  }
}
