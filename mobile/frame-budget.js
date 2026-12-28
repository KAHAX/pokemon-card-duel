// Avoid dropping to 45/48 fps on 90/144 Hz displays by carrying over the
// fractional frame interval. Never run a backlog after tab changes.
export class PhoneFrames {
  constructor() {
    this.next = 0;
    this.level = 0;
    this.seconds = this.frames = this.fast = 0;
  }

  due(now) {
    if (now + .6 < this.next) return false;
    const step = 1000 / 60;
    this.next = (now - this.next >= step ? now : this.next) + step;
    return true;
  }

  // Change only after sustained pressure. Ignore tab resumes, network waits
  // and shader warmup spikes. Restore a step after ~5s of smooth frames.
  sample(dt) {
    if (!(dt > 0 && dt < .25)) return false;
    this.seconds += Math.min(dt, .10);
    this.frames++;
    if (this.seconds < .8) return false;
    const mean = this.seconds / this.frames;
    this.seconds = this.frames = 0;
    const prev = this.level;
    this.fast = mean < .020 ? this.fast + 1 : 0;
    if (mean > .043) this.level = 2;
    else if (mean > .027 && !this.level) this.level = 1;
    else if (this.fast >= 6 && this.level) this.level--;
    if (prev !== this.level) this.fast = 0;
    return prev !== this.level;
  }
}
