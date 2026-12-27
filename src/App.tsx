"use client";
import { useEffect, useRef, useState, useMemo } from "react";
import {
  Play,
  Pause,
  Upload,
  ArrowUpRight,
  Sun,
  Moon,
  Video,
  Box as Cube,
  Maximize,
  SkipBack,
  SkipForward,
  Route,
  Grid2x2,
  Crosshair,
  ChevronRight,
  Menu,
} from "lucide-react";
import { get, set, del } from "idb-keyval";
import { Scene, color } from "./Scene";
import { Box, path, refs, calibrate, mc, Point, stop } from "./core/math";
import { Info, Validation, names, save } from "./Info";
import { analyze } from "./core/analyze";
const fmt = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : "—");
const stages = [
  "Source footage",
  "Track identities",
  "Road grid",
  "Spatial reconstruction",
  "Closest approach",
  "Orbit the scene",
  "Speed uncertainty",
  "Reaction delay",
  "Compare simulation",
  "Synthetic error",
  "Limitations",
  "Import footage",
];
export default function App({ route }: { route: string }) {
  let [page, sub] = route.split("/"),
    home = !page,
    demo = page === "demo",
    valid = page === "validation",
    work = page === "workspace",
    k = Number(sub) || 0;
  let [light, L] = useState(false),
    [menu, M] = useState(false);
  return (
    <main className={light ? "light" : ""}>
      <header>
        <nav>
          <a className="brand" href="/">
            <img src="/icon.svg" width="36" alt="" />
            ReCrash <em>AI</em>
          </a>
          <div className={menu ? "links open" : "links"}>
            {[
              "Overview",
              "Examples",
              "Validation",
              "Methodology",
              "Research",
              "About",
            ].map((a, i) => (
              <a
                className={
                  (i ? a.toLowerCase() === page : home) ? "active" : ""
                }
                key={a}
                href={i ? "/" + a.toLowerCase() : "/"}
              >
                {a}
              </a>
            ))}
          </div>
          <button title="Theme" onClick={() => L(!light)}>
            {light ? <Moon /> : <Sun />}
          </button>
          <a className="btn nav" href="/workspace">
            Workspace <ArrowUpRight />
          </a>
          <button className="mobile" title="Menu" onClick={() => M(!menu)}>
            <Menu />
          </button>
        </nav>
      </header>
      {home && (
        <div className="hero">
          <span className="pill">
            <i />
            Research Prototype <b /> V1.0
          </span>
          <h1>
            From ordinary footage
            <br />
            <em>to spatial reconstruction.</em>
          </h1>
          <p>
            Analyze vehicle motion, reconstruct collision scenarios and examine
            <br className="wide" /> the uncertainty behind every estimate.
          </p>
          <div className="actions">
            <a className="btn primary" href="/demo">
              <Play fill="currentColor" />
              Launch Interactive Demo
            </a>
            <a className="btn" href="/workspace?import">
              <Upload />
              Analyze Your Video
            </a>
            <a className="more" href="/validation">
              Explore Validation <ChevronRight />
            </a>
          </div>
        </div>
      )}
      {(home || demo || work || valid) && (
        <Lab {...{ home, demo, work, valid }} k={names[k] ? k : 0} />
      )}
      {!demo && !work && !valid && <Info route={page} />}
      <footer>
        Research prototype. Results require independent verification.　
        <a href="/documentation">Documentation</a>　
        <a href="/privacy">Privacy</a>
      </footer>
    </main>
  );
}
function Lab({
  home,
  demo,
  work,
  valid,
  k,
}: {
  home: boolean;
  demo: boolean;
  work: boolean;
  valid: boolean;
  k: number;
}) {
  const video = useRef<HTMLVideoElement>(null),
    file = useRef<HTMLInputElement>(null),
    controller = useRef<AbortController | null>(null);
  let [engine, Engine] = useState("Precomputed color"),
    [actualHz, Actual] = useState(10);
  let [source, S] = useState<File>(),
    [url, U] = useState("/" + k + ".mp4"),
    [rows, R] = useState<Box[]>([]),
    [points, P] = useState<number[][]>(refs),
    [id, I] = useState(1),
    [time, T] = useState(2.6),
    [duration, D] = useState(6),
    [playing, A] = useState(false),
    [rate, F] = useState(1),
    [lines, B] = useState(true),
    [grid, G] = useState(true),
    [message, H] = useState("Loading…"),
    [busy, Q] = useState(false),
    [hz, Z] = useState(10),
    [width, W] = useState(480),
    [start, J] = useState(0),
    [end, E] = useState(6),
    [mode, O] = useState("Color"),
    [smooth, Y] = useState(true),
    [noise, N] = useState(1),
    [seed, K] = useState(42),
    [samples, C] = useState(200),
    [sim, V] = useState(false),
    [mu, Mu] = useState(0.65),
    [delay, De] = useState(0.8),
    [speed, Sp] = useState(5),
    [origin, Or] = useState<Point>(),
    [stage, St] = useState(0),
    [auto, Au] = useState(false),
    [history, Hist] = useState<string[]>([]),
    [aspect, Aspect] = useState(16 / 9),
    [cal, Cal] = useState(false);
  useEffect(() => {
    let active = true;
    let v = video.current!;
    if (v.readyState >= 1) {
      D(v.duration);
      E(v.duration);
      Aspect(v.videoWidth / v.videoHeight);
      v.currentTime = time;
    }
    fetch("/run" + k + ".json")
      .then((r) => r.json())
      .then((b) => {
        if (
          active &&
          !file.current?.files?.length &&
          !video.current?.src.startsWith("blob:")
        ) {
          R(b);
          H("Precomputed · color segmentation");
        }
      });
    if (location.search.includes("import")) file.current?.focus();
    return () => {
      active = false;
      controller.current?.abort();
    };
  }, [k]);
  useEffect(() => {
    if (source) {
      let u = URL.createObjectURL(source);
      U(u);
      return () => URL.revokeObjectURL(u);
    }
  }, [source]);
  function seek(t: number) {
    let v = video.current;
    if (v) {
      v.currentTime = Math.max(0, Math.min(t, duration));
      T(v.currentTime);
    }
  }
  function pause() {
    video.current?.pause();
    A(false);
  }
  function toggle() {
    let v = video.current!;
    if (playing) pause();
    else {
      v.playbackRate = rate;
      v.play()
        .then(() => A(true))
        .catch(() => H("Playback unavailable"));
    }
  }
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    function frame() {
      T(video.current!.currentTime);
      raf = requestAnimationFrame(frame);
    }
    frame();
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  let project = useMemo(() => calibrate(points), [points]),
    unit = project ? "m" : "px",
    gap = 1.55 / actualHz;
  let paths = useMemo(
    () =>
      Array.from(new Set(rows.map((b) => b.id))).map((i) =>
        path(
          rows.filter((b) => b.id === i),
          project,
          gap,
          smooth,
        ),
      ),
    [rows, project, gap, smooth],
  );
  let current = paths.flatMap((a) =>
    a
      .filter((b) => Math.abs(b.t - time) <= 0.5 / actualHz + 0.0001)
      .sort((a, b) => Math.abs(a.t - time) - Math.abs(b.t - time))
      .slice(0, 1),
  );
  let track = paths.find((a) => a[0]?.id === id) || [],
    b = current.find((b) => b.id === id);
  let closest = useMemo(() => {
    let map = new Map(paths[1]?.map((b) => [b.t, b]));
    return paths[0]
      ?.flatMap((a) => {
        let b = map.get(a.t);
        return b ? [{ t: a.t, d: Math.hypot(a.X - b.X, a.Y - b.Y) }] : [];
      })
      .sort((a, b) => a.d - b.d)[0];
  }, [paths]);
  let interval = useMemo(
    () =>
      b && !playing && (!points.length || project)
        ? mc(track, points, gap, track.indexOf(b), noise, seed, samples, smooth)
        : [],
    [b, playing, track, points, gap, noise, seed, samples, smooth, project],
  );
  let ghost =
    sim && origin && time >= origin.t
      ? {
          ...origin,
          X:
            origin.X +
            stop(speed, delay, mu, time - origin.t) * Math.cos(origin.angle),
          Y:
            origin.Y +
            stop(speed, delay, mu, time - origin.t) * Math.sin(origin.angle),
        }
      : undefined;
  function begin() {
    if (b && project && isFinite(b.speed)) {
      Or(b);
      Sp(b.speed);
      V(true);
    }
  }
  useEffect(() => {
    if (!demo) return;
    B(stage > 0);
    G(stage >= 2);
    if (stage === 4) {
      pause();
      seek(closest?.t ?? 4);
    }
    if (stage === 6) {
      pause();
      seek(2.5);
    }
    if (stage === 7) begin();
    if (stage === 8) {
      De(0.25);
      seek(4);
    }
    if (stage === 11) Au(false);
    let timer = auto
      ? setTimeout(() => St(Math.min(11, stage + 1)), 8500)
      : undefined;
    function key(e: KeyboardEvent) {
      if (e.key === "ArrowRight") St(Math.min(11, stage + 1));
      if (e.key === "ArrowLeft") St(Math.max(0, stage - 1));
    }
    window.addEventListener("keydown", key);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", key);
    };
  }, [stage, auto]);
  function load(f: File) {
    if (f.size > 500e6) return H("Limit 500 MB");
    pause();
    S(f);
    Engine("No analysis");
    Cal(false);
    R([]);
    P([]);
    O("YOLOX");
    T(0);
    V(false);
    Hist([]);
    H("Local · uncalibrated");
  }
  async function run() {
    pause();
    V(false);
    Q(true);
    controller.current = new AbortController();
    try {
      if (!(
        end > start &&
        start >= 0 &&
        end <= duration &&
        hz >= 1 &&
        hz <= 30 &&
        (end - start) * hz <= 1800
      ))
        throw Error("Choose a valid interval up to 1,800 samples");
      let data = await analyze(
        video.current!,
        mode === "Color",
        hz,
        start,
        end,
        width,
        controller.current.signal,
        (s) => {
          H(s);
          T(video.current!.currentTime);
        },
      );
      Actual(hz);
      Engine(mode);
      R(data);
      I(data[0]?.id || 1);
      Hist([]);
      H(mode + " · " + data.length + " detections");
      seek(data[0]?.t ?? start);
    } catch (e) {
      H(String(e));
    } finally {
      Q(false);
    }
  }
  let report = {
    version: "1.0",
    name: source?.name || names[k],
    duration,
    rows,
    points,
    calibrationFit: project?.diagnostics ?? null,
    hz: actualHz,
    history,
    seed,
    noise,
    samples,
    interval,
    time,
    id,
    closest,
    unit,
    paths,
    engine,
    message,
    smooth,
    simulation: sim ? { origin, delay, speed, mu } : null,
  };
  async function pdf() {
    let { jsPDF } = await import("jspdf"),
      doc = new jsPDF();
    doc.text("ReCrash AI   /   Research prototype V1.0", 15, 20);
    doc.setFontSize(10);
    let c = document.createElement("canvas");
    c.width = 640;
    c.height = 360;
    let size = Math.min(640 / aspect, 360);
    c.getContext("2d")!.drawImage(
      video.current!,
      (640 - size * aspect) / 2,
      0,
      size * aspect,
      size,
    );
    doc.addImage(c.toDataURL(), "PNG", 15, 29, 130, 73);
    doc.text(
      "Speed by time (" + unit + "/s), 0 to " + fmt(duration) + " s",
      15,
      112,
    );
    let peak = Math.max(0.01, ...track.map((a) => a.speed || 0));
    doc.setDrawColor(15, 130, 180);
    track.forEach((a) => {
      if (isFinite(a.speed))
        doc.circle(
          16 + (172 * a.t) / duration,
          145 - (29 * a.speed) / peak,
          0.5,
        );
    });
    let y = 155;
    for (let line of doc.splitTextToSize(
      [
        new Date().toISOString(),
        report.name,
        engine,
        message,
        "Track " +
          id +
          " at " +
          fmt(time) +
          " s | speed " +
          fmt(b?.speed ?? NaN) +
          " " +
          unit +
          "/s",
        "Simulation quantiles 5-95% " +
          interval.slice(0, 2).map(fmt).join(" - "),
        "Research prototype. Results require independent verification.",
        JSON.stringify({ ...report, rows: undefined, paths: undefined }),
        "Time (s)     X     Y     speed",
        ...track.map((b) => [b.t, b.X, b.Y, b.speed].map(fmt).join("   ")),
      ].join("\n"),
      178,
    )) {
      if (y > 280) {
        doc.addPage();
        y = 18;
      }
      doc.text(line, 15, y);
      y += 5;
    }
    doc.save("analysis.pdf");
  }
  function edit() {
    let input = prompt(
      "Track ID, time, x, y, width, height in analysis pixels",
      [id, b?.t ?? time, b?.x ?? 0, b?.y ?? 0, b?.w ?? 30, b?.h ?? 20].join(
        ",",
      ),
    );
    if (!input) return;
    let a = input.split(",").map(Number),
      [i, t, x, y, w, h] = a;
    if (
      a.length !== 6 ||
      !a.every(Number.isFinite) ||
      !Number.isInteger(i) ||
      i < 1 ||
      w <= 0 ||
      h <= 0 ||
      t < 0 ||
      t > duration
    )
      return H("Invalid observation");
    Hist([...history, JSON.stringify({ before: b, after: a })]);
    R(
      [
        ...rows.filter((r) => !(b && r.t === b.t && r.id === id)),
        { id: i, t, x, y, w, h, label: "manual" },
      ].sort((a, b) => a.t - b.t),
    );
    I(i);
    V(false);
  }
  return (
    <div
      className="lab"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (work && !busy && e.dataTransfer.files[0])
          load(e.dataTransfer.files[0]);
      }}
    >
      {!home && (
        <h2>
          {work
            ? source?.name || names[k]
            : demo
              ? "Guided demonstration"
              : "Validation laboratory"}
          　<a href="/examples">Examples ↗</a>
        </h2>
      )}
      {demo && (
        <article className="bar">
          {stage + 1}/12　{stages[stage]}
          <button
            onClick={() => {
              Au(!auto);
              if (!auto && !playing) toggle();
              else pause();
            }}
          >
            {auto ? "Pause" : "Auto guide"}
          </button>
          <button onClick={() => St(0)}>Restart</button>
          <button disabled={!stage} onClick={() => St(stage - 1)}>
            Back
          </button>
          <button disabled={stage === 11} onClick={() => St(stage + 1)}>
            Next
          </button>
          <a href="/workspace?import">Import ↗</a>
        </article>
      )}
      {work && (
        <article>
          <div className="bar">
            <input
              type="file"
              accept="video/*"
              disabled={busy}
              ref={file}
              onChange={(e) => {
                if (e.target.files?.[0]) load(e.target.files[0]);
              }}
            />
            <select value={mode} onChange={(e) => O(e.target.value)}>
              <option>YOLOX</option>
              <option>Color</option>
            </select>
            <select value={width} onChange={(e) => W(+e.target.value)}>
              {[320, 480, 960].map((x) => (
                <option key={x} value={x}>
                  {x}px
                </option>
              ))}
            </select>
            {[
              ["Start", start, J],
              ["End", end, E],
              ["Hz", hz, Z],
            ].map(([label, v, f]) => (
              <label key={String(label)}>
                {String(label)}{" "}
                <input
                  type="number"
                  value={Number(v)}
                  onChange={(e) => (f as typeof J)(+e.target.value)}
                />
              </label>
            ))}
            <button
              className="primary"
              onClick={() => (busy ? controller.current?.abort() : run())}
            >
              {busy ? "Cancel" : "Run analysis"}
            </button>
          </div>
          <p>
            {mode === "YOLOX" && hz > 0 && 1 / hz > 0.6 && (
              <strong>
                Samples exceed the 0.6 s tracking window. Use at least 2 Hz to
                link observations.{" "}
              </strong>
            )}
            {message} · {video.current?.videoWidth} ×{" "}
            {video.current?.videoHeight} · {fmt(duration)} s ·{" "}
            {Math.ceil((end - start) * hz)} seeks · approximate timing ·{" "}
            {mode === "Color" ? "RGB worker" : "YOLOX-Nano 0.1.1rc0 · WASM CPU"}
          </p>
        </article>
      )}
      <div className="panel" inert={busy}>
        <div className="split">
          <div>
            <div className="title">
              <Video />
              Source footage <span>{source ? "LOCAL" : "SYNTHETIC"}</span>
            </div>
            <div className="media" style={{ aspectRatio: aspect }}>
              <video
                muted
                playsInline
                src={url}
                ref={video}
                onEnded={() => {
                  pause();
                  T(duration);
                }}
                onError={() => H("Cannot decode. Try H.264 MP4 or VP9 WebM.")}
                onLoadedMetadata={(e) => {
                  let v = e.currentTarget;
                  D(v.duration);
                  E(Math.min(v.duration, 60));
                  Aspect(v.videoWidth / v.videoHeight);
                  v.currentTime = Math.min(time, v.duration);
                }}
              />
              <svg
                viewBox={"0 0 480 " + 480 / aspect}
                onClick={(e) => {
                  if (cal && points.length < 4) {
                    let r = e.currentTarget.getBoundingClientRect();
                    P([
                      ...points,
                      [
                        ((e.clientX - r.left) * 480) / r.width,
                        ((e.clientY - r.top) * 480) / r.width,
                        0,
                        0,
                      ],
                    ]);
                  }
                }}
              >
                {lines &&
                  current.map((b) => (
                    <g
                      key={b.id}
                      onClick={() => I(b.id)}
                      style={{ cursor: "pointer" }}
                    >
                      <polyline
                        points={paths
                          .find((a) => a[0]?.id === b.id)
                          ?.filter((a) => a.t <= time && a.t > time - 1.6)
                          .map((a) => [a.x + a.w / 2, a.y + a.h * 0.7])
                          .join(" ")}
                        fill="none"
                        stroke={color(b.id)}
                        strokeWidth="2"
                      />
                      <rect
                        x={b.x - 3}
                        y={b.y - 3}
                        width={b.w + 6}
                        height={b.h + 6}
                        fill="transparent"
                        stroke={color(b.id)}
                        strokeWidth="1.6"
                      />
                      <rect
                        x={b.x - 4}
                        y={Math.max(0, b.y - 19)}
                        width="37"
                        height="16"
                        fill={color(b.id)}
                      />
                      <text
                        x={b.x + 2}
                        y={Math.max(12, b.y - 7)}
                        fontSize="10"
                        fontWeight="bold"
                      >
                        V-{String(b.id).padStart(2, "0")}
                      </text>
                    </g>
                  ))}
                {cal &&
                  points.map(([x, y], i) => (
                    <text key={i} x={x} y={y} fill="yellow">
                      {i + 1}
                    </text>
                  ))}
              </svg>
              <small>CAM 01　·　{time.toFixed(3)} s</small>
            </div>
          </div>
          <div>
            <div className="title">
              <Cube />
              3D reconstruction{" "}
              <span className="cyan">{project ? "ESTIMATED" : "PIXELS"}</span>
            </div>
            <Scene
              paths={paths}
              current={current}
              t={time}
              lines={lines}
              grid={grid}
              synthetic={!source && !!project}
              metric={!!project}
              choose={I}
              ghost={ghost}
              gap={gap}
            />
          </div>
        </div>
        <div className="transport">
          <div className="timeline">
            <input
              aria-label="Time"
              type="range"
              min="0"
              max={duration}
              step=".001"
              value={time}
              style={{
                background:
                  "linear-gradient(to right,#38bdf8 " +
                  (time / duration) * 100 +
                  "%,#384454 0)",
              }}
              onChange={(e) => {
                pause();
                seek(+e.target.value);
              }}
            />
            {closest && (
              <i style={{ left: (closest.t / duration) * 100 + "%" }} />
            )}
          </div>
          <div className="bar">
            <button
              title="Previous sample"
              onClick={() => {
                pause();
                seek(time - 1 / actualHz);
              }}
            >
              <SkipBack />
            </button>
            <button
              className="primary round"
              title={playing ? "Pause" : "Play"}
              onClick={toggle}
            >
              {playing ? <Pause /> : <Play fill="currentColor" />}
            </button>
            <button
              title="Next sample"
              onClick={() => {
                pause();
                seek(time + 1 / actualHz);
              }}
            >
              <SkipForward />
            </button>
            <code>
              {time.toFixed(3)} / {duration.toFixed(2)} s
            </code>
            <select
              aria-label="Rate"
              value={rate}
              onChange={(e) => {
                F(+e.target.value);
                video.current!.playbackRate = +e.target.value;
              }}
            >
              {[0.1, 0.25, 0.5, 1, 2, 4].map((v) => (
                <option key={v} value={v}>
                  {v}×
                </option>
              ))}
            </select>
            <button
              className="event"
              disabled={!closest}
              onClick={() => {
                pause();
                seek(closest.t);
              }}
            >
              <Crosshair />
              Closest approach
            </button>
            <button
              title="Trajectories"
              className={lines ? "active" : ""}
              onClick={() => B(!lines)}
            >
              <Route />
            </button>
            <button
              title="Grid"
              className={grid ? "active" : ""}
              onClick={() => G(!grid)}
            >
              <Grid2x2 />
            </button>
            <button
              title="Fullscreen"
              onClick={(e) =>
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : e.currentTarget.closest(".panel")?.requestFullscreen()
              }
            >
              <Maximize />
            </button>
          </div>
        </div>
      </div>
      {!work && (
        <div className="bar caption">
          {names[k]} · {message}
          <a href={"/workspace/" + k}>Open workspace ↗</a>
        </div>
      )}
      {!home && !source && (
        <button disabled={busy} onClick={run}>
          Re-run Analysis From Video
        </button>
      )}
      {work && (
        <article>
          <h3>
            Road-plane calibration ·{" "}
            {project ? "estimated meters" : "pixel space"}
          </h3>
          <button
            onClick={() => {
              P([]);
              Cal(true);
              V(false);
            }}
          >
            Pick four image points
          </button>{" "}
          <button onClick={() => Cal(!cal)}>Toggle references</button>
          {cal && (
            <>
              <p>
                Click four road points on the footage. Enter known ground X and
                Y in meters. Use a fixed camera and a flat road.
              </p>
              {points.map((a, i) => (
                <div key={i}>
                  {i + 1}　
                  {a.map((v, j) => (
                    <label key={j}>
                      {["u", "v", "X", "Y"][j]}{" "}
                      <input
                        type="number"
                        value={v}
                        onChange={(e) => {
                          let copy = structuredClone(points);
                          copy[i][j] = +e.target.value;
                          P(copy);
                          V(false);
                        }}
                      />
                    </label>
                  ))}
                </div>
              ))}
              {project && (
                <p>
                  Normalized DLT · fit RMSE {fmt(project.diagnostics.rmsePx)} px
                  / {fmt(project.diagnostics.rmseM)} m · condition ratio{" "}
                  {fmt(project.diagnostics.condition)}. Four fitted references
                  cannot independently verify accuracy.
                </p>
              )}
              {points.length === 4 && !project && "Invalid geometry"}
            </>
          )}
        </article>
      )}
      {(work || demo) && (
        <div className="split">
          <article>
            <h3>Vehicle tracks · {unit}</h3>
            {paths.map((a) =>
              a.length ? (
                <button
                  key={a[0].id}
                  className={id === a[0].id ? "active" : ""}
                  onClick={() => I(a[0].id)}
                >
                  V-{a[0].id} ({a.length})
                </button>
              ) : null,
            )}
            <p>
              Evidence · {engine} · {actualHz} Hz
            </p>
            <p>
              {b
                ? b.label +
                  (b.score ? " · detector " + fmt(b.score) : "") +
                  " · " +
                  fmt(b.X) +
                  ", " +
                  fmt(b.Y) +
                  " · speed " +
                  fmt(b.speed) +
                  " " +
                  unit +
                  "/s · acceleration " +
                  fmt(b.acc) +
                  " " +
                  unit +
                  "/s²"
                : "Observation unavailable"}
            </p>
            <button onClick={() => Y(!smooth)}>
              {smooth ? "Wide" : "Short"} derivative window
            </button>{" "}
            <button onClick={edit}>Add / correct box</button>
            <svg viewBox="0 0 360 95">
              {track.map(
                (a) =>
                  isFinite(a.speed) && (
                    <circle
                      key={a.t}
                      cx={(a.t / duration) * 354 + 3}
                      cy={
                        90 -
                        (85 * a.speed) /
                          Math.max(0.1, ...track.map((p) => p.speed || 0))
                      }
                      r="2"
                      fill={color(id)}
                    />
                  ),
              )}
              <path
                d={"M" + (time / duration) * 354 + " 0v95"}
                stroke="#ff6677"
              />
            </svg>
            Speed · 0 to {fmt(duration)} s
            <p>
              First pair minimum {fmt(closest?.d)} {unit} · sampled proxies
              only, contact unconfirmed.
            </p>
          </article>
          <article>
            <h3>Uncertainty · estimated speed</h3>
            <label>
              Pixel σ {noise}
              <input
                type="range"
                min="0"
                max="8"
                step=".25"
                value={noise}
                onChange={(e) => N(+e.target.value)}
              />
            </label>
            Seed{" "}
            <input
              type="number"
              value={seed}
              onChange={(e) => K(+e.target.value)}
            />{" "}
            Samples{" "}
            <input
              type="number"
              min={10}
              max={1000}
              value={samples}
              onChange={(e) => C(Math.max(10, Math.min(1000, +e.target.value)))}
            />
            <p>
              Empirical 5–95% ·{" "}
              {interval.length
                ? interval.slice(0, 2).map(fmt).join(" – ") +
                  " " +
                  unit +
                  "/s · rejected " +
                  interval[2]
                : "Pause on a track"}
            </p>
            <button
              disabled={!project || !b || !isFinite(b.speed)}
              onClick={begin}
            >
              What if? Start here
            </button>
            {sim && (
              <>
                <p>
                  Simulated straight braking · scrub forward from{" "}
                  {fmt(origin!.t)} s
                </p>
                {[
                  ["Speed", speed, Sp, 50],
                  ["Delay", delay, De, 3],
                  ["Friction", mu, Mu, 1],
                ].map(([l, v, f, m]) => (
                  <label key={String(l)}>
                    {String(l)} {fmt(Number(v))}
                    <input
                      type="range"
                      min=".05"
                      max={Number(m)}
                      step=".05"
                      value={Number(v)}
                      onChange={(e) => (f as typeof J)(+e.target.value)}
                    />
                  </label>
                ))}
                Stopping distance {fmt(stop(speed, delay, mu))} m{" "}
                <button onClick={() => V(false)}>Reset</button>
              </>
            )}
          </article>
        </div>
      )}
      {(valid || (demo && stage === 9) || home) && (
        <Validation rows={rows} k={k} />
      )}
      {demo && stage === 10 && <Info route="methodology" />}
      {work && (
        <article className="bar">
          <button
            onClick={() =>
              set("project", { source, report, k })
                .then(() => H("Saved locally"))
                .catch(() => H("Storage unavailable"))
            }
          >
            Save locally
          </button>
          <button
            onClick={async () => {
              let p = await get("project");
              if (!p) return H("No saved project");
              if (p.k !== k) return H("Open workspace/" + p.k + " first");
              if (p.source) load(p.source);
              else {
                S(undefined);
                U("/" + k + ".mp4");
              }
              R(p.report.rows);
              P(p.report.points);
              Actual(p.report.hz);
              Z(p.report.hz);
              Engine(p.report.engine);
              V(false);
              Hist(p.report.history);
              H("Restored local tracks");
            }}
          >
            Restore
          </button>
          <button
            onClick={() => del("project").then(() => H("Deleted saved copy"))}
          >
            Delete saved copy
          </button>
          <button onClick={() => save("analysis.json", JSON.stringify(report))}>
            JSON
          </button>
          <button
            onClick={() =>
              save(
                "tracks.csv",
                "id,time,X,Y,speed,unit\n" +
                  paths
                    .flat()
                    .map((a) => [a.id, a.t, a.X, a.Y, a.speed, unit])
                    .join("\n"),
              )
            }
          >
            CSV
          </button>
          <button onClick={pdf}>PDF report</button>
        </article>
      )}
    </div>
  );
}
