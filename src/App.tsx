"use client";
import { VisualDownloads } from "./app/lab/VisualDownloads";
import {
  createInitialDemoState,
  demoReducer,
  getStageCommand,
  resolveDemoKeyAction,
} from "./components/demo/controller";
import { useReducer, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { del, get, set } from "idb-keyval";
import {
  mc,
  path,
  selectCurrentObservations,
  selectTrackObservation,
  stop,
} from "./core/math";
import { Info, Validation, names, save } from "./Info";
import { analyzeDetailed } from "./core/analyze";
import { extractAllTrackBundles } from "./core/trajectories";
import { MeasurementPanel } from "./components/measurements";
import { CounterfactualPanel } from "./components/simulation";
import { UncertaintyPanel } from "./components/uncertainty";
import { ValidationDashboard } from "./components/validation";
import { MethodologyView } from "./components/methodology";
import { ExperimentalMultiCameraLab } from "./components/multicamera";
import {
  buildExportReport,
  createLabStore,
  formatTracksCsv,
  parseAndMigrateProject,
} from "./app/session";
import { SESSION_SCHEMA_VERSION, type TimeSource } from "./types/session";
import { NavigationHeader } from "./app/lab/NavigationHeader";
import { HeroSection } from "./app/lab/HeroSection";
import { DemoBar } from "./app/lab/DemoBar";
import { AnalysisToolbar } from "./app/lab/AnalysisToolbar";
import { ViewportSplit } from "./app/lab/ViewportSplit";
import { createCameraScreen } from "./core/camera/screen";
import { useCamera } from "./components/calibration/useCamera";
import { CameraEditor } from "./components/calibration/CameraEditor";
import { CalibrationPanel } from "./app/lab/CalibrationPanel";
import { TrackEditorPanel } from "./components/tracks";
import { TracksPanel } from "./app/lab/TracksPanel";
import { UncertaintySimPanel } from "./app/lab/UncertaintySimPanel";
import { ProjectActionsBar } from "./app/lab/ProjectActionsBar";
import { fmt } from "./app/lab/format";

export default function App({ route }: { route: string }) {
  const [page, sub] = route.split("/");
  const home = !page;
  const demo = page === "demo";
  const valid = page === "validation";
  const work = page === "workspace";
  const k = Number(sub) || 0;

  const [light, setLight] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <main className={light ? "light" : ""}>
      <NavigationHeader
        page={page}
        home={home}
        light={light}
        menuOpen={menuOpen}
        onToggleTheme={() => setLight((prev) => !prev)}
        onToggleMenu={() => setMenuOpen((prev) => !prev)}
      />
      {home && <HeroSection />}
      {(home || demo || work || valid) && (
        <Lab {...{ home, demo, work, valid }} k={names[k] ? k : 0} />
      )}
      {page === "methodology" ? (
        <MethodologyView />
      ) : page === "multicamera" ? (
        <ExperimentalMultiCameraLab />
      ) : (
        !demo && !work && !valid && <Info route={page} />
      )}
      <footer>
        Research prototype. Results require independent verification.　
        <a href="/documentation">Documentation</a>　
        <a href="/privacy">Privacy</a>　
        <a href="/multicamera">Experimental multi-camera</a>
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
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const [store] = useState(() => createLabStore(k, names[k]));
  const state = useStore(store);

  const [url, setUrl] = useState("/" + k + ".mp4");
  const [{ stage, auto }, dispatch] = useReducer(
    demoReducer,
    createInitialDemoState(),
  );
  const [editing, setEditing] = useState(false);
  const [cpuOnly, setCpuOnly] = useState(false);
  const isFirstSyntheticLoad = useRef(true);

  useEffect(() => {
    const fetchController = new AbortController();
    let token = store.getState().sourceToken;
    if (isFirstSyntheticLoad.current) {
      isFirstSyntheticLoad.current = false;
    } else {
      controllerRef.current?.abort();
      token = store.getState().switchToSynthetic(k, names[k]);
      setUrl("/" + k + ".mp4");
    }

    const v = videoRef.current;
    if (v && v.readyState >= 1) {
      store.getState().setMetadata(v.duration, v.videoWidth, v.videoHeight);
      v.currentTime = store.getState().clock.time;
    }

    fetch("/run" + k + ".json", { signal: fetchController.signal })
      .then((r) => r.json())
      .then((boxes) => {
        if (
          !fetchController.signal.aborted &&
          !store.getState().busy &&
          store.getState().provenance === "none" &&
          !fileRef.current?.files?.length &&
          !videoRef.current?.src.startsWith("blob:")
        ) {
          store.getState().applyPrecomputedRows(token, boxes);
        }
      })
      .catch(() => {
        // Aborted or unavailable synthetic run
      });

    if (location.search.includes("import")) fileRef.current?.focus();

    return () => {
      fetchController.abort();
      controllerRef.current?.abort();
    };
  }, [k, store]);

  useEffect(() => {
    const file = state.sourceFile;
    if (file) {
      const objectUrl = URL.createObjectURL(file);
      setUrl(objectUrl);
      return () => URL.revokeObjectURL(objectUrl);
    }
    setUrl("/" + k + ".mp4");
  }, [state.sourceFile, k]);

  function seek(t: number, timeSource: TimeSource = "seek") {
    const clamped = store.getState().seekClock(t, timeSource);
    const v = videoRef.current;
    if (v) {
      v.currentTime = clamped;
      store.getState().seekClock(v.currentTime, timeSource);
    }
  }

  function pause() {
    videoRef.current?.pause();
    store.getState().setPlaying(false);
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (store.getState().clock.playing) {
      pause();
    } else {
      v.playbackRate = store.getState().clock.rate;
      v.play()
        .then(() => store.getState().setPlaying(true))
        .catch(() => store.getState().setMessage("Playback unavailable"));
    }
  }

  useEffect(() => {
    if (!state.clock.playing) return;
    const element = videoRef.current;
    if (element && typeof element.requestVideoFrameCallback === "function") {
      let handle = 0;
      const tick: VideoFrameRequestCallback = (_, metadata) => {
        if (!store.getState().clock.playing) return;
        store.getState().seekClock(metadata.mediaTime, "playback");
        handle = element.requestVideoFrameCallback(tick);
      };
      handle = element.requestVideoFrameCallback(tick);
      return () => element.cancelVideoFrameCallback(handle);
    }
    let raf = 0;
    function frame() {
      const v = videoRef.current;
      if (v) store.getState().seekClock(v.currentTime, "playback");
      raf = requestAnimationFrame(frame);
    }
    frame();
    return () => cancelAnimationFrame(raf);
  }, [state.clock.playing, store]);

  const camera = useCamera(
    state.sourceToken,
    state.source.kind === "local",
    state.points,
    state.source.aspect,
  );
  const project = camera.result.projector;
  const unit: "m" | "px" = project ? "m" : "px";
  const gap = 1.55 / state.actualHz;

  const paths = useMemo(
    () =>
      Array.from(new Set(state.rows.map((b) => b.id)))
        .map((trackId) =>
          path(
            state.rows.filter((b) => b.id === trackId),
            project,
            gap,
            state.smooth,
          ),
        )
        .filter((samples) => samples.length > 0),
    [state.rows, project, gap, state.smooth],
  );

  const measurementBundles = useMemo(
    () =>
      work ? extractAllTrackBundles(state.rows, project, { maxGapS: gap }) : [],
    [work, state.rows, project, gap],
  );

  const current = useMemo(
    () => selectCurrentObservations(paths, state.clock.time, state.actualHz),
    [paths, state.clock.time, state.actualHz],
  );

  const track = useMemo(
    () => paths.find((a) => a[0]?.id === state.selectedTrackId) || [],
    [paths, state.selectedTrackId],
  );

  const selectedObservation = useMemo(
    () => selectTrackObservation(current, state.selectedTrackId),
    [current, state.selectedTrackId],
  );

  const closest = useMemo(() => {
    const map = new Map(paths[1]?.map((b) => [b.t, b]));
    return paths[0]
      ?.flatMap((a) => {
        const other = map.get(a.t);
        return other
          ? [{ t: a.t, d: Math.hypot(a.X - other.X, a.Y - other.Y) }]
          : [];
      })
      .sort((a, b) => a.d - b.d)[0];
  }, [paths]);

  const interval = useMemo(
    () =>
      selectedObservation && !state.clock.playing && camera.canSample
        ? mc(
            track,
            state.points,
            gap,
            track.indexOf(selectedObservation),
            state.uncertainty.noise,
            state.uncertainty.seed,
            state.uncertainty.samples,
            state.smooth,
          )
        : [],
    [
      selectedObservation,
      camera.canSample,
      state.clock.playing,
      track,
      state.points,
      gap,
      state.uncertainty.noise,
      state.uncertainty.seed,
      state.uncertainty.samples,
      state.smooth,
      project,
    ],
  );

  const ghost =
    state.simActive && state.simOrigin && state.clock.time >= state.simOrigin.t
      ? {
          ...state.simOrigin,
          X:
            state.simOrigin.X +
            stop(
              state.simSpeed,
              state.simDelay,
              state.simMu,
              state.clock.time - state.simOrigin.t,
            ) *
              Math.cos(state.simOrigin.angle),
          Y:
            state.simOrigin.Y +
            stop(
              state.simSpeed,
              state.simDelay,
              state.simMu,
              state.clock.time - state.simOrigin.t,
            ) *
              Math.sin(state.simOrigin.angle),
        }
      : undefined;

  function beginSimulation() {
    if (selectedObservation && project && isFinite(selectedObservation.speed)) {
      store.getState().startSimulation(selectedObservation);
    }
  }

  useEffect(() => {
    if (!demo) return;
    const cmd = getStageCommand(stage, {
      closestTimeSec: closest?.t,
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    store.getState().setOverlays({ lines: cmd.showLines, grid: cmd.showGrid });
    pause();
    if (cmd.seekToSec !== null) seek(cmd.seekToSec, "demo");
    if (auto && cmd.playback === "play") {
      if (cmd.seekToSec === null) seek(0, "demo");
      togglePlay();
    }
    if (cmd.simulation === "off" || stage >= 9)
      store.getState().resetSimulation();
    if (cmd.simulation === "start") beginSimulation();
    if (cmd.simulation === "compare" && state.simActive)
      store.getState().updateSimulation({ simDelay: cmd.simulationDelaySec });
    const timer = auto
      ? setTimeout(
          () => dispatch({ type: "TICK_ADVANCE" }),
          cmd.spec.durationSec * 1000,
        )
      : undefined;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      if (e.key === " " && target.closest("button,a")) return;
      const action = resolveDemoKeyAction({
        key: e.key,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        targetTagName: target.tagName,
        isContentEditable: target.isContentEditable,
      });
      if (action) {
        e.preventDefault();
        dispatch(action);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [stage, auto, demo]);

  function loadLocalFile(file: File) {
    if (file.size > 500e6) {
      store.getState().setMessage("Limit 500 MB");
      return;
    }
    pause();
    controllerRef.current?.abort();
    store.getState().switchToLocalFile(file);
  }

  async function runAnalysis() {
    if (state.busy) return;
    if (auto) dispatch({ type: "INTERRUPT" });
    pause();
    store.getState().resetSimulation();
    store.getState().setBusy(true);
    const runToken = store.getState().sourceToken;
    controllerRef.current = new AbortController();
    const { start, end, hz, mode, analysisWidth, clock } = store.getState();
    try {
      if (!(
        end > start &&
        start >= 0 &&
        end <= clock.duration &&
        hz >= 1 &&
        hz <= 30 &&
        (end - start) * hz <= 1800
      )) {
        throw Error("Choose a valid interval up to 1,800 samples");
      }
      const sourceFile = store.getState().sourceFile;
      const signal = controllerRef.current.signal;
      // The WebCodecs demux path uses a full source buffer. Bound that allocation.
      let sourceBuffer =
        sourceFile && sourceFile.size <= 32 * 1024 * 1024
          ? await sourceFile.arrayBuffer()
          : null;
      if (
        !sourceFile &&
        store.getState().source.kind === "synthetic" &&
        typeof VideoDecoder !== "undefined"
      ) {
        const response = await fetch(`/${k}.mp4`, { signal });
        if (response.ok) sourceBuffer = await response.arrayBuffer();
      }
      const cameraScreen = sourceFile ? createCameraScreen() : undefined;
      const result = await analyzeDetailed({
        cpuOnly,
        cameraScreen,
        video: videoRef.current,
        sourceBuffer,
        color: mode === "Color",
        config: { startSec: start, endSec: end, hz, widthPx: analysisWidth },
        signal,
        progress: (statusText) => {
          if (store.getState().sourceToken !== runToken) return;
          store.getState().setMessage(statusText);
          if (videoRef.current) {
            store
              .getState()
              .seekClock(videoRef.current.currentTime, "analysis");
          }
        },
      });
      const data = result.rows;
      if (
        store
          .getState()
          .applyAnalysisResult(runToken, data, hz, mode, analysisWidth)
      ) {
        if (cameraScreen) camera.record(cameraScreen.summary());
        seek(data[0]?.t ?? start, "analysis");
        store
          .getState()
          .setMessage(
            `${mode} · ${data.length} detections · ${result.decodeBackend} · ${result.timingSource} · ${result.frames.length} frames` +
              (result.variableFrameRate ? " · VFR" : "") +
              (result.inference
                ? ` · ${result.inference.activeBackend} · ${result.inference.cacheState} · ${result.inference.integrityState}` +
                  (result.inference.fallbackReason
                    ? ` · ${result.inference.fallbackReason}`
                    : "")
                : ""),
          );
      }
    } catch (e) {
      if (store.getState().sourceToken === runToken) {
        store.getState().setMessage(String(e));
      }
    } finally {
      if (store.getState().sourceToken === runToken) {
        store.getState().setBusy(false);
      }
    }
  }

  const makeReport = () => ({
    ...buildExportReport(
      state,
      project,
      paths,
      selectedObservation,
      closest,
      interval,
    ),
    camera: camera.report,
  });

  async function exportPdf() {
    const report = makeReport();
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF();
    doc.text(
      `ReCrash AI   /   Research prototype V${SESSION_SCHEMA_VERSION}`,
      15,
      20,
    );
    doc.setFontSize(10);
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 360;
    const size = Math.min(640 / state.source.aspect, 360);
    c.getContext("2d")!.drawImage(
      videoRef.current!,
      (640 - size * state.source.aspect) / 2,
      0,
      size * state.source.aspect,
      size,
    );
    doc.addImage(c.toDataURL(), "PNG", 15, 29, 130, 73);
    doc.text(
      "Speed by time (" +
        unit +
        "/s), 0 to " +
        fmt(state.clock.duration) +
        " s",
      15,
      112,
    );
    const peak = Math.max(0.01, ...track.map((a) => a.speed || 0));
    doc.setDrawColor(15, 130, 180);
    const safeDuration = state.clock.duration > 0 ? state.clock.duration : 1;
    track.forEach((a) => {
      if (isFinite(a.speed))
        doc.circle(
          16 + (172 * a.t) / safeDuration,
          145 - (29 * a.speed) / peak,
          0.5,
        );
    });
    let y = 155;
    for (const line of doc.splitTextToSize(
      [
        new Date().toISOString(),
        report.name,
        state.engine,
        state.message,
        "Track " +
          state.selectedTrackId +
          " at " +
          fmt(state.clock.time) +
          " s | speed " +
          fmt(selectedObservation?.speed ?? NaN) +
          " " +
          unit +
          "/s",
        "Simulation quantiles 5-95% " +
          interval.slice(0, 2).map(fmt).join(" - "),
        "Research prototype. Results require independent verification.",
        "Active track corrections: " + state.ledger.operations.length,
        ...state.ledger.operations.map(
          (edit) => edit.timestampIso + " " + edit.summary,
        ),
        "Legacy quick-entry log includes changes even if undone. See JSON trackAudit for replay.",
        JSON.stringify({
          ...report,
          rows: undefined,
          paths: undefined,
          session: undefined,
        }),
        "Time (s)     X     Y     speed",
        ...track.map((pt) => [pt.t, pt.X, pt.Y, pt.speed].map(fmt).join("   ")),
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

  function editObservation() {
    const input = prompt(
      "Track ID, time, x, y, width, height in analysis pixels",
      [
        state.selectedTrackId,
        selectedObservation?.t ?? state.clock.time,
        selectedObservation?.x ?? 0,
        selectedObservation?.y ?? 0,
        selectedObservation?.w ?? 30,
        selectedObservation?.h ?? 20,
      ].join(","),
    );
    if (!input) return;
    const parts = input.split(",").map(Number);
    const [trackId, t, x, y, w, h] = parts;
    if (
      parts.length !== 6 ||
      !parts.every(Number.isFinite) ||
      !Number.isSafeInteger(trackId) ||
      x < 0 ||
      y < 0 ||
      x + w > 480.001 ||
      y + h > 480 / state.source.aspect + 1 ||
      trackId < 1 ||
      w <= 0 ||
      h <= 0 ||
      t < 0 ||
      t > state.clock.duration
    ) {
      store.getState().setMessage("Invalid observation");
      return;
    }
    store.getState().applyManualObservation(selectedObservation, {
      id: trackId,
      t,
      x,
      y,
      w,
      h,
      label: "manual",
    });
  }

  function saveLocally() {
    set("project", {
      schemaVersion: SESSION_SCHEMA_VERSION,
      cameraConfig: camera.active,
      source: state.sourceFile,
      session: makeReport().session,
      k,
    })
      .then(() => store.getState().setMessage("Saved locally"))
      .catch(() => store.getState().setMessage("Storage unavailable"));
  }

  async function restoreLocally() {
    const raw = await get("project");
    if (!raw) {
      store.getState().setMessage("No saved project");
      return;
    }
    const migrated = parseAndMigrateProject(raw, names);
    if (!migrated.ok) {
      store.getState().setMessage(migrated.error);
      return;
    }
    if (migrated.project.k !== k) {
      store
        .getState()
        .setMessage("Open workspace/" + migrated.project.k + " first");
      return;
    }
    pause();
    controllerRef.current?.abort();
    camera.restore(
      store.getState().restoreProject(migrated.project),
      raw.cameraConfig,
    );
    if (videoRef.current) {
      videoRef.current.currentTime = migrated.project.session.clock.time;
    }
  }

  return (
    <div
      className="lab"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (work && !state.busy && e.dataTransfer.files[0]) {
          loadLocalFile(e.dataTransfer.files[0]);
        }
      }}
    >
      {!home && (
        <h2>
          {work
            ? state.source.name
            : demo
              ? "Guided demonstration"
              : "Validation laboratory"}
          　<a href="/examples">Examples ↗</a>
        </h2>
      )}
      {demo && (
        <DemoBar
          stage={stage}
          auto={auto}
          onToggleAuto={() => dispatch({ type: "TOGGLE_AUTO" })}
          onRestart={() => {
            pause();
            seek(0, "demo");
            dispatch({ type: "RESTART" });
          }}
          onBack={() => dispatch({ type: "PREV" })}
          onNext={() => dispatch({ type: "NEXT" })}
        />
      )}
      {work && (
        <AnalysisToolbar
          cpuOnly={cpuOnly}
          onCpuOnly={setCpuOnly}
          fileRef={fileRef}
          busy={state.busy}
          mode={state.mode}
          analysisWidth={state.analysisWidth}
          start={state.start}
          end={state.end}
          hz={state.hz}
          duration={state.clock.duration}
          videoWidth={videoRef.current?.videoWidth}
          videoHeight={videoRef.current?.videoHeight}
          message={state.message}
          onSelectFile={loadLocalFile}
          onChangeMode={(mode) => store.getState().setMode(mode)}
          onChangeWidth={(w) => store.getState().setAnalysisWidth(w)}
          onChangeStart={(start) => store.getState().setRange({ start })}
          onChangeEnd={(end) => store.getState().setRange({ end })}
          onChangeHz={(hz) => store.getState().setRange({ hz })}
          onRunOrCancel={() =>
            state.busy ? controllerRef.current?.abort() : runAnalysis()
          }
        />
      )}
      <ViewportSplit
        workspace={work}
        selectedId={state.selectedTrackId}
        autoOrbit={
          demo &&
          stage === 5 &&
          auto &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches
        }
        guideStage={demo ? stage : undefined}
        videoRef={videoRef}
        url={url}
        isLocal={state.source.kind === "local"}
        aspect={state.source.aspect}
        busy={state.busy}
        time={state.clock.time}
        duration={state.clock.duration}
        playing={state.clock.playing}
        rate={state.clock.rate}
        actualHz={state.actualHz}
        lines={state.lines}
        grid={state.grid}
        calibrating={state.calibrating}
        points={state.points}
        metric={!!project}
        paths={paths}
        current={current}
        ghost={ghost}
        gap={gap}
        closest={closest}
        onSelectTrack={(id) => store.getState().selectTrack(id)}
        onAddCalibrationPoint={(u, v) => {
          camera.clear();
          store.getState().addCalibrationPoint(u, v);
        }}
        onEnded={() => {
          pause();
          store.getState().seekClock(state.clock.duration, "playback");
        }}
        onError={() =>
          store
            .getState()
            .setMessage("Cannot decode. Try H.264 MP4 or VP9 WebM.")
        }
        onLoadedMetadata={(v) => {
          store.getState().setMetadata(v.duration, v.videoWidth, v.videoHeight);
          v.currentTime = Math.min(store.getState().clock.time, v.duration);
        }}
        onSeek={(t) => seek(t, "seek")}
        onPause={pause}
        onTogglePlay={() => {
          if (auto) dispatch({ type: "INTERRUPT" });
          togglePlay();
        }}
        onChangeRate={(rate) => {
          store.getState().setRate(rate);
          if (videoRef.current) videoRef.current.playbackRate = rate;
        }}
        onToggleLines={() =>
          store.getState().setOverlays({ lines: !state.lines })
        }
        onToggleGrid={() => store.getState().setOverlays({ grid: !state.grid })}
      />
      {!work && (
        <div className="bar caption">
          {names[k]} · {state.message}
          <a href={"/workspace/" + k}>Open workspace ↗</a>
        </div>
      )}
      {!home && !state.sourceFile && (
        <button disabled={state.busy} onClick={runAnalysis}>
          Re-run Analysis From Video
        </button>
      )}
      {work && (
        <CameraEditor
          key={state.sourceToken}
          camera={camera}
          points={state.points}
          rows={state.rows}
          onApply={(refs) => {
            store.getState().setCalibrationPoints(refs);
            store.getState().setCalibrating(false);
          }}
        />
      )}
      {work && (
        <CalibrationPanel
          points={state.points}
          project={project}
          calibrating={state.calibrating}
          onStartPicking={() => {
            camera.clear();
            store.getState().setCalibrationPoints([]);
            store.getState().setCalibrating(true);
          }}
          onToggleReferences={() =>
            store.getState().setCalibrating(!state.calibrating)
          }
          onUpdatePoint={(index, coordIndex, value) => {
            camera.clear();
            const copy = structuredClone(state.points);
            copy[index][coordIndex] = value;
            store.getState().setCalibrationPoints(copy);
          }}
        />
      )}
      {(work || demo) && (
        <div className="split">
          <TracksPanel
            paths={paths}
            selectedTrackId={state.selectedTrackId}
            selectedObservation={selectedObservation}
            track={track}
            unit={unit}
            engine={state.engine}
            actualHz={state.actualHz}
            smooth={state.smooth}
            time={state.clock.time}
            duration={state.clock.duration}
            closest={closest}
            onSelectTrack={(id) => store.getState().selectTrack(id)}
            onToggleSmooth={() => store.getState().setSmooth(!state.smooth)}
            onEditObservation={editObservation}
          />
          <UncertaintySimPanel
            uncertainty={state.uncertainty}
            interval={interval}
            unit={unit}
            canStartSim={
              !!(
                project &&
                selectedObservation &&
                isFinite(selectedObservation.speed)
              )
            }
            simActive={state.simActive}
            simOrigin={state.simOrigin}
            simSpeed={state.simSpeed}
            simDelay={state.simDelay}
            simMu={state.simMu}
            onChangeUncertainty={(patch) =>
              store.getState().setUncertainty(patch)
            }
            onStartSim={beginSimulation}
            onChangeSimSpeed={(simSpeed) =>
              store.getState().updateSimulation({ simSpeed })
            }
            onChangeSimDelay={(simDelay) =>
              store.getState().updateSimulation({ simDelay })
            }
            onChangeSimMu={(simMu) =>
              store.getState().updateSimulation({ simMu })
            }
            onResetSim={() => store.getState().resetSimulation()}
          />
        </div>
      )}
      {work && (
        <>
          <article>
            <button
              type="button"
              aria-expanded={editing}
              onClick={() => {
                pause();
                setEditing(!editing);
              }}
            >
              {editing ? "Hide track editor" : "Open track editor"} ·{" "}
              {state.ledger.operations.length} active edits
            </button>
            {editing &&
              (state.busy || state.clock.playing ? (
                <p>Pause playback and finish processing to edit tracks.</p>
              ) : (
                <TrackEditorPanel
                  key={state.sourceToken}
                  ledger={state.ledger}
                  selectedTrackId={state.selectedTrackId}
                  currentTime={state.clock.time}
                  duration={state.clock.duration}
                  frameHeight={480 / state.source.aspect}
                  timeMatchToleranceSeconds={0.5 / state.actualHz + 0.0001}
                  onSelectTrack={state.selectTrack}
                  onLedgerChange={state.setLedger}
                />
              ))}
          </article>
          <MeasurementPanel
            bundles={measurementBundles}
            selectedTrackId={state.selectedTrackId}
            comparisonTrackId={
              paths.find((item) => item[0]?.id !== state.selectedTrackId)?.[0]
                ?.id
            }
            currentTimeS={state.clock.time}
            onSeekTimeS={(time) => seek(time, "seek")}
          />
          <CounterfactualPanel
            paths={paths}
            unit={unit}
            selectedTrackId={state.selectedTrackId}
            currentTimeSec={state.clock.time}
            maxGapSec={gap}
            durationSec={state.clock.duration}
          />
          {selectedObservation && !state.clock.playing && camera.canSample && (
            <UncertaintyPanel
              rows={state.rows}
              points={state.points}
              gapS={gap}
              trackId={state.selectedTrackId}
              selectedTrackIndex={track.indexOf(selectedObservation)}
              currentTimeS={state.clock.time}
            />
          )}
        </>
      )}
      {valid && (
        <ValidationDashboard
          sceneIndex={k}
          rows={state.rows}
          onDownload={save}
        />
      )}
      {(valid || (demo && stage === 9) || home) && (
        <Validation rows={state.rows} k={k} />
      )}
      {demo && stage === 10 && <MethodologyView />}
      {work && (
        <fieldset disabled={state.busy} className="project-tools">
          <ProjectActionsBar
            onSaveLocal={saveLocally}
            onRestoreLocal={() =>
              restoreLocally().catch(() =>
                store.getState().setMessage("Cannot read saved project"),
              )
            }
            onDeleteLocal={() =>
              del("project")
                .then(() => store.getState().setMessage("Deleted saved copy"))
                .catch(() => store.getState().setMessage("Deletion failed"))
            }
            onExportJson={() =>
              save("analysis.json", JSON.stringify(makeReport()))
            }
            onExportCsv={() => save("tracks.csv", formatTracksCsv(paths, unit))}
            onExportPdf={() =>
              void exportPdf().catch(() =>
                store
                  .getState()
                  .setMessage("PDF unavailable. Load a decodable frame first."),
              )
            }
          />
          <VisualDownloads key={state.sourceToken} makeReport={makeReport} />
        </fieldset>
      )}
    </div>
  );
}
