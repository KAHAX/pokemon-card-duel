// Share the interactive device clock between the two independent gain buses.
let context;
export function audioClock() {
  if (!context || context.state === 'closed') {
    const Device = window.AudioContext || window.webkitAudioContext;
    context = new Device({latencyHint:'interactive'});
  }
  return context;
}
