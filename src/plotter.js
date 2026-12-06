const colors = ['#a1f0c3', '#80b8ff', '#ffb785', '#f59de2'];
const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export function parseSample(line) {
  const tokens = line.trim().split(/[\s,;]+/);
  const sample = Object.create(null);
  if (tokens.length > 4) return null;
  for (const [index, token] of tokens.entries()) {
    const pair = /^(?:([a-z][a-z0-9_]{0,19})[:=])?(.+)$/i.exec(token);
    if (!pair || !number.test(pair[2]) || !Number.isFinite(Number(pair[2]))) return null;
    sample[pair[1] || (tokens.length === 1 ? 'value' : `value${index + 1}`)] = Number(pair[2]);
  }
  return sample;
}

export function serialPlotter(canvas, legend) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const points = [];
  let pending = '';
  let frame = 0;
  function draw() {
    frame = 0;
    const { width, height } = canvas;
    ctx.fillStyle = '#111827';
    ctx.fillRect(0, 0, width, height);
    const series = [...new Set(points.flatMap(Object.keys))].slice(0, colors.length);
    const values = points.flatMap((point) => series.flatMap((name) => point[name] === undefined ? [] : [point[name]]));
    const yMin = Math.min(...values), yMax = Math.max(...values);
    if (!values.length) {
      legend.textContent = 'Waiting for numeric serial output.';
      return;
    }
    const spread = yMax - yMin || 1;
    ctx.strokeStyle = '#374663';
    for (let i = 0; i <= 4; i++) {
      const y = 10 + i * (height - 22) / 4;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    series.forEach((name, index) => {
      ctx.strokeStyle = colors[index];
      ctx.lineWidth = 2;
      ctx.beginPath();
      let connected = false;
      points.forEach((point, tick) => {
        const value = point[name];
        if (value === undefined) { connected = false; return; }
        const x = tick * (width - 4) / Math.max(1, points.length - 1) + 2;
        const y = height - 12 - (value - yMin) * (height - 22) / spread;
        if (connected) ctx.lineTo(x, y);
        else { ctx.moveTo(x, y); ctx.lineTo(x + 1, y); }
        connected = true;
      });
      ctx.stroke();
    });
    legend.replaceChildren(...series.map((name, index) => {
      const label = document.createElement('span');
      label.style.color = colors[index];
      label.textContent = `${name}: ${points.findLast((point) => point[name] !== undefined)[name]}`;
      return label;
    }));
  }
  function queue() { if (!frame) frame = requestAnimationFrame(draw); }
  return {
    push(text) {
      const lines = (pending + text).split(/\r?\n/);
      pending = lines.pop().slice(-2048);
      for (const line of lines) {
        const sample = parseSample(line);
        if (sample) points.push(sample);
      }
      if (points.length > 120) points.splice(0, points.length - 120);
      queue();
    },
    clear() { pending = ''; points.length = 0; queue(); },
  };
}
