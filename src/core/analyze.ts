import { Box, track } from "./math";
export async function analyze(
  video: HTMLVideoElement,
  color: boolean,
  hz: number,
  start: number,
  end: number,
  width: number,
  signal: AbortSignal,
  progress: (s: string) => void,
) {
  let worker = new Worker("/worker.mjs", { type: "module" }),
    canvas = document.createElement("canvas"),
    rows: Box[] = [];
  let w = (canvas.width = width),
    h = (canvas.height = Math.round(
      (w * video.videoHeight) / video.videoWidth,
    ));
  let ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  let fail: (e: Error) => void;
  let abort = new Promise<never>((_, reject) => {
    fail = reject;
  });
  signal.onabort = () => fail(Error("Cancelled"));
  worker.onerror = (e) => fail(Error(e.message));
  try {
    for (let i = 0; i < Math.min(1800, Math.ceil((end - start) * hz)); i++) {
      let t = start + i / hz;
      progress(
        (i ? "Processing" : "Loading detector") +
          " · " +
          i +
          " / " +
          Math.ceil((end - start) * hz),
      );
      await Promise.race([
        abort,
        new Promise<void>((resolve) => {
          video.onseeked = () => resolve();
          video.currentTime = t;
        }),
      ]);
      ctx.drawImage(video, 0, 0, w, h);
      let { data } = ctx.getImageData(0, 0, w, h);
      let boxes = await Promise.race([
        abort,
        new Promise<Box[]>((resolve, reject) => {
          worker.onmessage = (e) =>
            typeof e.data === "string"
              ? reject(Error(e.data))
              : resolve(e.data);
          worker.postMessage({ w, h, data, color }, [data.buffer]);
        }),
      ]);
      for (let b of boxes) {
        b.t = t;
        for (let key of ["x", "y", "w", "h"] as const) b[key] *= 480 / w;
      }
      if (!color) track(rows, boxes, t);
      rows.push(...boxes);
    }
    return rows;
  } finally {
    worker.terminate();
    video.onseeked = null;
  }
}
