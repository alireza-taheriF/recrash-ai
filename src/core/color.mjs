export function detect(data, w, h) {
  let boxes = [[], []];
  for (let j = 0; j < data.length; j += 4) {
    let r = data[j],
      g = data[j + 1],
      b = data[j + 2],
      x = (j / 4) % w,
      y = Math.floor(j / 4 / w);
    let i =
      b > 80 && b > 1.5 * g && b > 2 * r
        ? 0
        : r > 86 && r > 2 * g && r > 2 * b
          ? 1
          : -1;
    if (i >= 0) boxes[i].push([x, y]);
  }
  return boxes.flatMap((points, i) => {
    if (points.length < 60) return [];
    // Reject isolated pixels and small signal lamps using local density
    const bins = new Map(),
      key = (x, y) => Math.floor(x / 12) + 1000 * Math.floor(y / 12);
    for (let [x, y] of points)
      bins.set(key(x, y), (bins.get(key(x, y)) || 0) + 1);
    let dense = points.filter(([x, y]) => bins.get(key(x, y)) >= 18);
    if (!dense.length) return [];
    let center = dense.sort((a, b) => a[0] - b[0])[dense.length >> 1];
    let group = dense.filter(
      ([x, y]) => Math.hypot(x - center[0], y - center[1]) < w * 0.17,
    );
    if (group.length < w * h * 0.0005) return [];
    let xs = group.map((p) => p[0]).sort((a, b) => a - b),
      ys = group.map((p) => p[1]).sort((a, b) => a - b);
    let cut = Math.floor(group.length * 0.045);
    xs = xs.slice(cut, -cut);
    ys = ys.slice(cut, -cut);
    let x = Math.min(...xs),
      y = Math.min(...ys);
    return [
      {
        id: i + 1,
        x,
        y,
        w: Math.max(...xs) - x,
        h: Math.max(...ys) - y,
        label: i ? "red" : "blue",
      },
    ];
  });
}
