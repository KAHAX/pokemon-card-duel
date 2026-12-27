// A single batch of spectrum pixels, followed by a simple signal trace.
// The original per-pixel shadow blur caused hundreds of offscreen draws even
// while the 3D scene was paused. Reuse gradients and the waveform envelope.
const meters = new WeakMap();
// Leave audio on the device's own clock. When consecutive slow frames are
// detected, hold the last waveform. Re-enable it after sustained recovery.
let prevTime=0, average=24, held=false;
export function meterInterval(now) {
  const ms=now-prevTime;
  prevTime=now;
  if (ms>0 && ms<800) average += (Math.min(120,ms)-average)*.075;
  if (average>40) held=true;
  if (average<27) held=false;
  return held ? 1500 : average>23 ? 135 : 65;
}
function create(canvas, points) {
  const c = canvas.getContext('2d', {alpha:true, willReadFrequently:true});
  const bars = c.createLinearGradient(0, 38, 0, 0);
  bars.addColorStop(0,'#ae38d1');
  bars.addColorStop(.52,'#ff76b5');
  bars.addColorStop(1,'#ffe6a0');
  const signal = c.createLinearGradient(0,0,canvas.width,0);
  signal.addColorStop(0,'#ffe7a1');
  signal.addColorStop(.45,'#ff89b9');
  signal.addColorStop(1,'#b66dff');
  const envelope = Float32Array.from({length:points}, (_,i)=>
    Math.pow(Math.max(0, Math.sin(i*Math.PI/(points-1))),.75));
  const fade = c.createLinearGradient(0,0,canvas.width,0);
  fade.addColorStop(0,'transparent');
  fade.addColorStop(.14,'#fff');
  fade.addColorStop(.86,'#fff');
  fade.addColorStop(1,'transparent');
  const m = {c,bars,signal,envelope,fade};
  meters.set(canvas,m);
  return m;
}

export function drawMeter(canvas, heights, ribbon, active) {
  if (!canvas) return;
  const {c,bars,signal,envelope,fade} = meters.get(canvas) || create(canvas,ribbon.length);
  const h = canvas.height, w = canvas.width;
  c.clearRect(0,0,w,h);
  if (!active) return;
  const mid = Math.round(.6*h), step = w/heights.length;
  c.fillStyle = bars;
  c.beginPath();
  for(let i=0;i<heights.length;i++){
    const n=Math.max(1,Math.min(12,Math.floor(heights[i]*11.5)));
    const x=Math.floor((i+.5)*step)-1;
    for(let j=1;j<=n;j++) c.rect(x,mid-3*j,2,2);
  }
  c.fill();
  c.fillStyle=signal;
  c.globalAlpha=.44;
  c.fillRect(0,mid,w,1);
  c.strokeStyle=signal;
  c.beginPath();
  c.moveTo(0,mid);
  for(let i=1;i<ribbon.length;i++)
    c.lineTo((w-1)*i/(ribbon.length-1),mid+h*.36*ribbon[i]*envelope[i]);
  c.lineWidth=4;
  c.globalAlpha=.18;
  c.stroke();
  c.lineWidth=1.25;
  c.globalAlpha=1;
  c.stroke();
  c.globalCompositeOperation='destination-in';
  c.fillStyle=fade;
  c.fillRect(0,0,w,h);
  c.globalCompositeOperation='source-over';
}
