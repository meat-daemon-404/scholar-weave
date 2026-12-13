import { memo, useEffect, useRef } from 'react';

// A single static engraving behind the metric controls. Each leaf is a curved
// ruled surface, sampled back to front. No animation loop or document data.
function drawBook(ctx: CanvasRenderingContext2D, compact: boolean) {
  let seed = 37062;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const { PI, sin } = Math;
  // Keep thin strokes separated when the book occupies only half a phone.
  const leaves = compact ? 5 : 15;
  const lines = compact ? 5 : 11;
  const scale = compact ? 1 : 2;
  ctx.canvas.width = 620 * scale;
  ctx.canvas.height = 380 * scale;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, 620, 380);
  ctx.lineCap = 'round';
  function light(x: number, y: number, r: number, color: string) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, color);
    glow.addColorStop(1, '#06298900');
    ctx.fillStyle = glow;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  function star(x: number, y: number, r: number) {
    light(x, y, r * 3, '#498aff7d');
    light(x, y, r, '#5deaffee');
    ctx.fillStyle = '#edffff';
    ctx.fillRect(x - r, y - 0.44, r * 2, 0.88);
    ctx.fillRect(x - 0.44, y - r, 0.88, r * 2);
  }
  ctx.globalCompositeOperation = 'lighter';
  light(320, 228, 248, '#144cc693');
  light(85, 144, 145, '#1c37cf46');
  light(509, 154, 149, '#5137ba51');
  for (let i = 0; i < 920; i++) {
    ctx.fillStyle = i % 5 ? '#85c3ff' : '#b5faff';
    const s = random() ** 3 * 1.6 + 0.45;
    ctx.globalAlpha = random() ** 2 * 0.72;
    ctx.fillRect(random() * 620, random() * 380, s, s);
  }
  ctx.globalAlpha = 1;
  // Parabolic paths over the two pages, like citations converging on a passage.
  for (let j = 0; j < 7; j++) {
    const a = j % 2 ? -1 : 1;
    const x = 310 + a * (154 + j * 31);
    ctx.beginPath();
    ctx.moveTo(310, 224);
    ctx.bezierCurveTo(310 + a * 125, 128 - j * 13, x, 154 - j * 22, x + a * 48, 40 + j * 8);
    ctx.setLineDash(j % 3 ? [1, 5] : []);
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = j % 2 ? '#56c9ff55' : '#949bff5a';
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const [x, y, r] of [
    [158, 69, 5],
    [500, 106, 4],
    [421, 43, 3],
    [284, 170, 4],
    [564, 73, 6],
    [222, 145, 3],
    [95, 135, 4],
    [44, 230, 4],
  ] as const)
    star(x, y, r);
  ctx.globalCompositeOperation = 'source-over';

  for (const side of [-1, 1]) {
    // u goes from the binding to the edge, v from the far to the near corner.
    function point(u: number, v: number, leaf = 0): [number, number] {
      const x = 310 + side * u * (179 + v * 65 + leaf * 10);
      const y =
        205 +
        82 * v -
        u * (66 - leaf * 24) -
        (40 - leaf * 17) * sin(PI * u ** 0.74) +
        4 * sin(u * PI * 2) * v +
        leaf * 13;
      return [x, y];
    }
    const blue = ctx.createLinearGradient(310, 0, 310 + side * 252, 0);
    blue.addColorStop(0, '#3675fc');
    blue.addColorStop(0.18, '#2edbff');
    blue.addColorStop(0.52, side < 0 ? '#6bdcff' : '#6ca6ff');
    blue.addColorStop(0.9, side < 0 ? '#7eacff' : '#a69fff');
    blue.addColorStop(1, '#dedfff');
    const page = ctx.createLinearGradient(310, 0, 310 + side * 249, 0);
    page.addColorStop(0, '#132668');
    page.addColorStop(0.07, '#1356b0');
    page.addColorStop(0.32, side < 0 ? '#188dd2' : '#3381d8');
    page.addColorStop(0.65, side < 0 ? '#1a57b8' : '#3c56cb');
    page.addColorStop(1, side < 0 ? '#15308b' : '#5c41b2');

    function trace(leaf: number) {
      ctx.beginPath();
      ctx.moveTo(...point(0, 0, leaf));
      for (let i = 1; i <= 64; i++) ctx.lineTo(...point(i / 64, 0, leaf));
      ctx.lineTo(...point(1, 1, leaf));
      for (let i = 63; i >= 0; i--) ctx.lineTo(...point(i / 64, 1, leaf));
      ctx.closePath();
    }
    // The loose threads above the fore edge curl away from the bound sheet.
    for (let n = 0; n < 16; n++) {
      const z = n / 15;
      ctx.beginPath();
      ctx.moveTo(310, 278);
      ctx.bezierCurveTo(
        310 + side * 64,
        150 - z * 44,
        310 + side * 167,
        202 + z * 14,
        310 + side * (240 + 65 * z),
        116 - z * 74,
      );
      ctx.strokeStyle = blue;
      ctx.lineWidth = n % 5 === 0 ? 1 : 0.6;
      ctx.globalAlpha = 0.13 + 0.36 * (1 - z);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (let j = leaves; j >= 0; j--) {
      const leaf = (j / leaves) ** 1.4;
      trace(leaf);
      ctx.fillStyle = j === 0 ? page : '#0b2465';
      ctx.fill();
      ctx.lineWidth = j === 0 || j === leaves ? (compact ? 3 : 1.5) : compact ? 1.6 : 0.75;
      ctx.strokeStyle = blue;
      ctx.globalAlpha = j === 0 || j === leaves ? 1 : 0.3 + (j % 4) * 0.1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = blue;
    for (let row = 0; !compact && row <= 24; row++) {
      const v = row / 24;
      ctx.lineWidth = row === 24 || row === 0 ? 1.6 : 0.65;
      ctx.globalAlpha = row === 24 || row === 0 ? 0.74 : 0.18;
      ctx.beginPath();
      for (let j = 0; j <= 64; j++) ctx.lineTo(...point(j / 64, v));
      ctx.stroke();
    }
    for (let j = 1; !compact && j <= 65; j++) {
      ctx.lineWidth = j === 65 ? 1.7 : 0.57;
      ctx.globalAlpha = j === 65 ? 0.94 : 0.18;
      ctx.beginPath();
      ctx.moveTo(...point(j / 65, 0));
      ctx.lineTo(...point(j / 65, 1));
      ctx.stroke();
    }
    // Interrupted strokes follow the paper curvature and read as typeset rows.
    for (let row = 0; row < lines; row++) {
      const v = 0.1 + (row * 0.77) / (lines - 1);
      const end = row === 0 ? 0.54 : row === lines - 1 ? 0.63 : 0.91;
      for (let u = 0.115; u < end;) {
        const next = Math.min(end, u + 0.025 + random() * 0.105);
        ctx.beginPath();
        for (let i = 0; i <= 8; i++) ctx.lineTo(...point(u + ((next - u) * i) / 8, v));
        ctx.lineWidth = (row === 0 ? 2.7 : 1.45) * (compact ? 2 : 1);
        ctx.globalAlpha = row === 0 ? 0.82 : 0.22 + random() * 0.38;
        ctx.strokeStyle = '#91eaff';
        ctx.stroke();
        u = next + 0.015;
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.globalCompositeOperation = 'lighter';
  light(310, 203, 62, '#31abff');
  light(310, 203, 15, '#caffff');
  for (let i = 0; i < 220; i++) {
    const v = random() ** 1.5,
      dir = random() * 2 - 1;
    const x = 310 + dir * (12 + v * 183);
    const y = 224 - 113 * v - Math.abs(dir) * 38 + random() * 23;
    const size = 0.45 + random() ** 4 * 1.85;
    ctx.globalAlpha = 0.18 + random() * 0.77;
    ctx.fillStyle = '#9edcff';
    ctx.fillRect(x, y, size, size);
  }
  ctx.globalAlpha = 1;
  star(310, 202, 8);
  ctx.globalCompositeOperation = 'source-over';
}

export const EvidenceSky = memo(function EvidenceSky() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    let compact = ctx.canvas.clientWidth < 325;
    drawBook(ctx, compact);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const width = ctx.canvas.clientWidth;
      if (width && compact !== width < 325) {
        compact = width < 325;
        drawBook(ctx, compact);
      }
    });
    observer.observe(ctx.canvas);
    return () => observer.disconnect();
  }, []);
  return (
    <canvas ref={canvas} className="evidence-sky" aria-hidden="true" width="1240" height="760" />
  );
});
