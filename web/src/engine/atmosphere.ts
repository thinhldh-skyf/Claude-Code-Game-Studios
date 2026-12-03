// Canvas2D atmosphere layer: oil-lamp light pool, drifting dust, fog and vignette.
// Lightweight (a few hundred particles) and paused when reduce-motion is on — this
// is what sells the Đông Hồ folk-horror mood without a heavy WebGL dependency.
import type { AmbientFx } from "./types";

interface Dust {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  a: number;
}

export class Atmosphere {
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private dust: Dust[] = [];
  private fx: AmbientFx = {};
  private t = 0;
  private running = false;
  private motion = true;
  private flickerUntil = 0;
  private covered = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.canvas.width = 1280;
    this.canvas.height = 720;
    this.ctx = canvas.getContext("2d")!;
  }

  setMotion(on: boolean): void {
    this.motion = on;
  }

  set(fx: AmbientFx | undefined): void {
    this.fx = fx ?? {};
    const n = this.motion ? this.fx.dust ?? 0 : 0;
    this.dust = [];
    for (let i = 0; i < n; i++) this.dust.push(this.spawn());
    if ((this.fx.lamp || this.fx.fog || this.fx.vignette || n) && !this.running) this.start();
    else if (!this.fx.lamp && !this.fx.fog && !this.fx.vignette && !n) this.stop();
    if (!this.motion) this.renderStatic();
  }

  flicker(): void {
    this.flickerUntil = performance.now() + 420;
    if (this.covered && this.running) { cancelAnimationFrame(this.raf); this.loop(); }
  }

  private spawn(): Dust {
    return {
      x: Math.random() * 1280,
      y: Math.random() * 720,
      vx: (Math.random() - 0.5) * 6,
      vy: -4 - Math.random() * 10,
      r: 0.5 + Math.random() * 1.8,
      a: 0.05 + Math.random() * 0.22,
    };
  }

  /** A puzzle or close-up is over the scene: stop painting (the last frame stays
   *  under the dimmed layer) until it closes. */
  setCovered(on: boolean): void {
    if (on === this.covered) return;
    this.covered = on;
    if (!on && this.running) { cancelAnimationFrame(this.raf); this.loop(); }
  }

  private start(): void {
    this.running = true;
    this.loop();
  }

  private loop(): void {
    let last = performance.now();
    const loop = (now: number) => {
      if (!this.running || (this.covered && now > this.flickerUntil)) return; // a flicker still plays through
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.t += dt;
      this.frame(dt, now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.ctx.clearRect(0, 0, 1280, 720);
  }

  private frame(dt: number, now: number): void {
    const g = this.ctx;
    g.clearRect(0, 0, 1280, 720);

    // lamp light pool
    if (this.fx.lamp) {
      const { x, y, radius = 360, color = "rgba(255,190,110," } = this.fx.lamp as {
        x: number; y: number; radius?: number; color?: string;
      };
      let flick = 1 + Math.sin(this.t * 7) * 0.03 + Math.sin(this.t * 13) * 0.02;
      if (now < this.flickerUntil) flick *= 0.55 + Math.random() * 0.5;
      const rad = radius * flick;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, `${color}0.28)`);
      grd.addColorStop(0.5, `${color}0.10)`);
      grd.addColorStop(1, `${color}0)`);
      g.globalCompositeOperation = "screen";
      g.fillStyle = grd;
      g.fillRect(0, 0, 1280, 720);
      g.globalCompositeOperation = "source-over";
    }

    // dust motes
    for (const d of this.dust) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.y < -10 || d.x < -10 || d.x > 1290) Object.assign(d, this.spawn(), { y: 730 });
      g.beginPath();
      g.fillStyle = `rgba(240,220,170,${d.a})`;
      g.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      g.fill();
    }

    this.overlays();
  }

  private renderStatic(): void {
    const g = this.ctx;
    g.clearRect(0, 0, 1280, 720);
    this.overlays();
  }

  private overlays(): void {
    const g = this.ctx;
    if (this.fx.fog) {
      g.fillStyle = `rgba(20,16,14,${Math.min(0.6, this.fx.fog)})`;
      g.fillRect(0, 0, 1280, 720);
    }
    if (this.fx.vignette) {
      const grd = g.createRadialGradient(640, 340, 200, 640, 360, 820);
      grd.addColorStop(0, "rgba(0,0,0,0)");
      grd.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, this.fx.vignette)})`);
      g.fillStyle = grd;
      g.fillRect(0, 0, 1280, 720);
    }
    if (this.fx.tint) {
      g.fillStyle = this.fx.tint;
      g.fillRect(0, 0, 1280, 720);
    }
  }
}
