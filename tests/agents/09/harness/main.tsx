import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../../src/app/style.css";
import "../../../../src/styles/workspace/workspace.css";
import { Scene, color } from "../../../../src/Scene";
import { Box, calibrate, path, refs } from "../../../../src/core/math";
import {
  BrandFooter,
  BrandHeader,
  BrandHero,
  BrandProfile,
} from "../../../../src/components/brand";
import {
  WorkspaceShell,
  createHistory,
  currentHistoryEntry,
  jumpHistory,
  pushHistory,
  redoHistory,
  undoHistory,
  type TimelineThumbnail,
  type WorkspaceSnapshot,
} from "../../../../src/components/workspace";

function HarnessApp() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [light, setLight] = useState(false);
  const [time, setTime] = useState(2.6);
  const [duration, setDuration] = useState(6);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [showTrajectories, setShowTrajectories] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [smoothWindow, setSmoothWindow] = useState(true);
  const [aspect, setAspect] = useState(16 / 9);
  const [thumbnails, setThumbnails] = useState<TimelineThumbnail[]>([]);

  const [history, setHistory] = useState(() =>
    createHistory<WorkspaceSnapshot>(
      { rows: [], selectedTrackId: 1 },
      "Initial load",
      "Loading synthetic clip run0.json",
      "Synthetic precomputed color",
    ),
  );

  useEffect(() => {
    let active = true;
    fetch("/run0.json")
      .then((r) => r.json())
      .then((raw: Box[]) => {
        if (!active) return;
        // Drop a short 0.5s slice on V-01 (1.1s–1.6s) to verify explicit gap rendering without fabricating interpolation
        const withVerifiedGap = raw.filter(
          (b) => !(b.id === 1 && b.t >= 1.1 && b.t <= 1.6),
        );
        setHistory(
          createHistory<WorkspaceSnapshot>(
            { rows: withVerifiedGap, selectedTrackId: 1 },
            "Loaded run0.json",
            `${withVerifiedGap.length} observations (with verified 0.5 s gap on V-01)`,
            "Synthetic precomputed color",
          ),
        );
      });
    return () => {
      active = false;
    };
  }, []);

  const currentSnap = currentHistoryEntry(history)?.state ?? {
    rows: [],
    selectedTrackId: 1,
  };
  const rows = currentSnap.rows;
  const selectedTrackId = currentSnap.selectedTrackId;

  const project = useMemo(() => calibrate(refs), []);
  const actualHz = 10;
  const gapThreshold = 1.55 / actualHz;

  const paths = useMemo(
    () =>
      Array.from(new Set(rows.map((b) => b.id))).map((trackId) =>
        path(
          rows.filter((b) => b.id === trackId),
          project,
          gapThreshold,
          smoothWindow,
        ),
      ),
    [rows, project, gapThreshold, smoothWindow],
  );

  const current = useMemo(
    () =>
      paths.flatMap((tr) =>
        tr
          .filter((pt) => Math.abs(pt.t - time) <= 0.5 / actualHz + 0.0001)
          .sort((a, b) => Math.abs(a.t - time) - Math.abs(b.t - time))
          .slice(0, 1),
      ),
    [paths, time],
  );

  const closest = useMemo(() => {
    const map = new Map(paths[1]?.map((pt) => [pt.t, pt]));
    return paths[0]
      ?.flatMap((a) => {
        const other = map.get(a.t);
        return other ? [{ t: a.t, d: Math.hypot(a.X - other.X, a.Y - other.Y) }] : [];
      })
      .sort((a, b) => a.d - b.d)[0];
  }, [paths]);

  function handleSeek(nextTime: number) {
    const clamped = Math.max(0, Math.min(nextTime, duration));
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
    setTime(clamped);
  }

  function handleSelectTrack(nextId: number) {
    if (nextId === selectedTrackId) return;
    setHistory((prev) => {
      const snap = currentHistoryEntry(prev)?.state;
      if (!snap) return prev;
      return {
        ...prev,
        entries: prev.entries.map((entry, idx) =>
          idx === prev.cursor
            ? { ...entry, state: { ...entry.state, selectedTrackId: nextId } }
            : entry,
        ),
      };
    });
  }

  function handleEditObservation() {
    const newBox: Box = {
      id: selectedTrackId,
      t: Number(time.toFixed(3)),
      x: 210,
      y: 120,
      w: 32,
      h: 22,
      label: "manual",
    };
    const nextRows = [
      ...rows.filter(
        (r) => !(r.id === selectedTrackId && Math.abs(r.t - newBox.t) < 0.001),
      ),
      newBox,
    ].sort((a, b) => a.t - b.t);

    setHistory((prev) =>
      pushHistory(
        prev,
        { rows: nextRows, selectedTrackId },
        {
          label: `Manual box V-${String(selectedTrackId).padStart(2, "0")}`,
          detail: `Updated at ${newBox.t.toFixed(2)} s`,
          category: "manual-edit",
          provenance: "Manual user correction",
        },
      ),
    );
  }

  const videoSlot = (
    <div className="media" style={{ aspectRatio: aspect }}>
      <video
        ref={videoRef}
        muted
        playsInline
        src="/0.mp4"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          setDuration(v.duration || 6);
          setAspect((v.videoWidth || 16) / (v.videoHeight || 9));
          v.currentTime = Math.min(time, v.duration || 6);
          setThumbnails(
            Array.from({ length: 6 }, (_, i) => {
              const t = ((v.duration || 6) * i) / 5;
              return { time: Number(t.toFixed(3)), label: `${t.toFixed(2)} s` };
            }),
          );
        }}
      />
      <svg viewBox={`0 0 480 ${480 / aspect}`} aria-label="Video track overlay">
        {showTrajectories &&
          current.map((b) => (
            <g
              key={b.id}
              data-video-track={b.id}
              data-selected={b.id === selectedTrackId ? "true" : "false"}
              onClick={() => handleSelectTrack(b.id)}
              style={{ cursor: "pointer" }}
            >
              <rect
                x={b.x - 3}
                y={b.y - 3}
                width={b.w + 6}
                height={b.h + 6}
                fill="transparent"
                stroke={color(b.id)}
                strokeWidth={b.id === selectedTrackId ? 2.6 : 1.4}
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
      </svg>
      <small>CAM 01 · {time.toFixed(3)} s</small>
    </div>
  );

  const sceneSlot = (
    <Scene
      paths={paths}
      current={current}
      t={time}
      lines={showTrajectories}
      grid={showGrid}
      synthetic={true}
      metric={Boolean(project)}
      choose={handleSelectTrack}
      gap={gapThreshold}
    />
  );

  return (
    <main className={light ? "light" : ""}>
      <BrandHeader
        currentPage="workspace"
        light={light}
        onToggleTheme={() => setLight((prev) => !prev)}
      />
      <BrandHero />
      <div className="lab">
        <WorkspaceShell
          provenance={{
            mediaOrigin: "SYNTHETIC",
            sourceName: "Intersection collision (0.mp4)",
            detectorEngine: "Precomputed color",
            sampleRateHz: actualHz,
            coordinateFrame: project ? "ESTIMATED_METERS" : "PIXEL_SPACE",
            unit: project ? "m" : "px",
            timeSource: "APPROXIMATE_SEEK",
            statusMessage: "Precomputed · color segmentation",
            calibrationNote: "4-point normalized DLT (no independent check)",
          }}
          time={time}
          duration={duration}
          playing={playing}
          rate={rate}
          paths={paths}
          current={current}
          selectedTrackId={selectedTrackId}
          gapThreshold={gapThreshold}
          showTrajectories={showTrajectories}
          showGrid={showGrid}
          smoothWindow={smoothWindow}
          closest={closest}
          thumbnails={thumbnails}
          history={history}
          videoSlot={videoSlot}
          sceneSlot={sceneSlot}
          trackColor={color}
          onSeek={handleSeek}
          onTogglePlay={() => setPlaying((p) => !p)}
          onChangeRate={(r) => {
            setRate(r);
            if (videoRef.current) videoRef.current.playbackRate = r;
          }}
          onSelectTrack={handleSelectTrack}
          onToggleTrajectories={() => setShowTrajectories((v) => !v)}
          onToggleGrid={() => setShowGrid((v) => !v)}
          onToggleSmoothWindow={() => setSmoothWindow((v) => !v)}
          onEditObservation={handleEditObservation}
          onUndo={() => setHistory((prev) => undoHistory(prev))}
          onRedo={() => setHistory((prev) => redoHistory(prev))}
          onJumpHistory={(idx) => setHistory((prev) => jumpHistory(prev, idx))}
        />
        <BrandProfile />
      </div>
      <BrandFooter />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<HarnessApp />);
