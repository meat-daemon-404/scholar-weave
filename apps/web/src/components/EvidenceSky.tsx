import { memo, useEffect, useRef } from 'react';

// An illustration of threads becoming a page. It has no axes or data semantics.
// A fixed seed and a single draw keep it stable during typing and streaming.
function drawWeave(ctx: CanvasRenderingContext2D) {
  let seed = 37062;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const tau = 2 * Math.PI;
  const bell = (x: number) => Math.exp(-x * x);
  function glow(x: number, y: number, size: number, color: string) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, size);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x - size, y - size, 2 * size, 2 * size);
  }
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 720, 340);
  ctx.globalCompositeOperation = 'lighter';
  glow(492, 188, 234, '#174a9daa');
  glow(651, 91, 165, '#4232bf6b');
  glow(330, 267, 171, '#153dbe99');
  for (let i = 0; i < 1500; i++) {
    ctx.fillStyle = i % 4 === 0 ? '#78fcff' : '#adc5ff';
    ctx.globalAlpha = random() ** 3 * 0.75;
    const size = random() * 1.5 + 0.25;
    ctx.fillRect(random() * 720, random() * 340, size, size);
  }
  ctx.globalAlpha = 1;
  // The back and the front surfaces fold along different contours, like sheets
  // lifted from a spine. Perspective is part of the projection, never animated.
  function height(x: number, z: number, front: boolean) {
    if (front)
      return (
        310 +
        z * 80 -
        109 * bell((x - 340 - 125 * z) / 130) -
        122 * bell((x - 700 + 40 * z) / 108) +
        18 * Math.sin(x / 93 + z * 4)
      );
    return (
      210 +
      z * 138 -
      (128 + 22 * Math.sin(z * 5)) * bell((x - 511 - 80 * z) / 106) -
      54 * bell((x - 190 + 95 * z) / 107) +
      30 * Math.sin(x / 102 + z * 3.7)
    );
  }
  for (const front of [false, true]) {
    const ink = ctx.createLinearGradient(0, 0, 720, 0);
    ink.addColorStop(0, '#2034ad');
    ink.addColorStop(0.32, front ? '#3b70f4' : '#1f4396');
    ink.addColorStop(0.55, front ? '#28dfff' : '#1562ff');
    ink.addColorStop(0.72, front ? '#3d56ff' : '#37d2ff');
    ink.addColorStop(1, front ? '#20a7dd' : '#9855ec');
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    for (let n = 0; n <= 62; n++) {
      const z = n / 62;
      ctx.globalAlpha = (front ? 0.17 : 0.13) + 0.09 * Math.cos(n * 0.3);
      ctx.lineWidth = n % 9 === 0 ? 1.05 : 0.58;
      ctx.beginPath();
      for (let x = 0; x <= 724; x += 3) ctx.lineTo(x, height(x, z, front));
      ctx.stroke();
      // Small points are densest at the crest of the page.
      for (let x = 0; x < 730; x += 6) {
        const px = x + z * (front ? 84 : -98);
        const py = height(px, z, front);
        const radius = 0.2 + random() * (0.5 + z * 0.68);
        ctx.globalAlpha = (0.11 + random() * 0.52) * (1 - z * 0.25);
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, tau);
        ctx.fill();
        ctx.globalAlpha *= 0.68;
        ctx.fillRect(px + random() * 3, py - 28 * random() ** 4, 1, 1);
      }
    }
    for (let x = 0; x <= 820; x += 12) {
      ctx.lineWidth = 0.52;
      ctx.globalAlpha = 0.16;
      ctx.beginPath();
      for (let i = 0; i <= 30; i++) {
        const z = i / 30;
        const px = x + z * (front ? 84 : -98);
        ctx.lineTo(px, height(px, z, front));
      }
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 0.7;
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = i === 0 ? '#9deaff99' : '#739dff54';
    ctx.setLineDash(i % 2 ? [2, 5] : []);
    ctx.beginPath();
    ctx.moveTo(35, 328 - i * 45);
    ctx.bezierCurveTo(330, 324 - i * 92, 475, -60 + i * 142, 748, 105 + i * 25);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const stars = [
    [201, 257],
    [365, 61],
    [604, 42],
    [602, 197],
    [460, 276],
    [682, 116],
    [268, 103],
  ] as const;
  for (const [x, y] of stars) {
    glow(x, y, 16, '#3694fe9e');
    glow(x, y, 4, '#78daff');
    ctx.fillStyle = '#deffff';
    ctx.beginPath();
    ctx.arc(x, y, 1.7, 0, tau);
    ctx.fill();
    ctx.fillRect(x - 6, y - 0.28, 12, 0.56);
    ctx.fillRect(x - 0.28, y - 6, 0.56, 12);
  }
}

export const EvidenceSky = memo(function EvidenceSky() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (context) drawWeave(context);
  }, []);
  return (
    <canvas width="1440" height="680" className="evidence-sky" ref={canvas} aria-hidden="true" />
  );
});
