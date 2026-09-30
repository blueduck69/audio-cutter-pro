import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin, { type Region } from "wavesurfer.js/plugins/regions";
import { Download, LoaderCircle, Pause, Play, RotateCcw, RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  applyEnhanceSettings,
  buildEnhanceChain,
  formatDuration,
  formatTimecode,
  normalizeGain,
  volumeMultiplier,
  type EnhanceSettings,
  type Selection,
} from "@/lib/audio-engine";

type Props = {
  file: File;
  settings: EnhanceSettings;
  /** Peak amplitude of the whole file, used for the live normalize preview. */
  peak: number;
  onSelectionChange: (selection: Selection) => void;
  onExport: () => void;
  exporting: boolean;
  exportProgress: number;
};

type AudioGraph = {
  ctx: AudioContext;
  chain: ReturnType<typeof buildEnhanceChain>;
  fadeGain: GainNode;
  volumeGain: GainNode;
};

type HandleSide = "start" | "end";

/** Shortest selection we allow, in seconds. */
const MIN_SELECTION = 0.1;
/** Invisible grab area. Wide enough for a thumb, drawn from the visual bar only. */
const HANDLE_HIT_WIDTH = 28;
/** Width of the visible green / red bar — unchanged from the original design. */
const HANDLE_BAR_WIDTH = 11;
/** The grab area is centred on the edge, so the bar keeps sitting exactly on it. */
const HANDLE_EDGE_OFFSET = HANDLE_HIT_WIDTH / 2;

const handleColors: Record<HandleSide, string> = {
  start: "#10b981",
  end: "#ef4444",
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function paintRegion(region: Region) {
  const element = region.element;
  if (!element) return;
  element.style.background = "rgba(37, 99, 235, 0.10)";
  element.style.borderRadius = "4px";
  element.style.boxShadow = "inset 0 0 0 1px rgba(37, 99, 235, 0.28)";
}

/**
 * Builds one selection handle: a wide, transparent grab area (comfortable on
 * touch) wrapping the original 11px coloured bar, which stays pinned to the
 * selection edge.
 */
function createSelectionHandle(side: HandleSide) {
  const element = document.createElement("div");
  element.setAttribute("part", `selection-handle selection-handle-${side}`);
  element.setAttribute("role", "slider");
  element.setAttribute("aria-orientation", "horizontal");
  element.setAttribute(
    "aria-label",
    side === "start" ? "Selection start" : "Selection end",
  );
  element.title =
    side === "start" ? "Drag to set the start" : "Drag to set the end";
  Object.assign(element.style, {
    position: "absolute",
    top: "0px",
    left: "0%",
    height: "100%",
    width: `${HANDLE_HIT_WIDTH}px`,
    transform: `translateX(-${HANDLE_EDGE_OFFSET}px)`,
    // Must sit above the regions-container, which the plugin pins at z-index 5.
    zIndex: "6",
    background: "transparent",
    pointerEvents: "auto",
    // Lets a drag travel smoothly on touch instead of scrolling the page.
    touchAction: "none",
    cursor: "ew-resize",
    userSelect: "none",
    WebkitUserSelect: "none",
  });

  const bar = document.createElement("span");
  bar.setAttribute("part", "selection-handle-bar");
  Object.assign(bar.style, {
    position: "absolute",
    top: "0px",
    bottom: "0px",
    width: `${HANDLE_BAR_WIDTH}px`,
    borderRadius: "5px",
    background: handleColors[side],
    boxShadow: "0 2px 6px rgba(15, 23, 42, 0.28)",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    paddingTop: "4px",
    pointerEvents: "none",
  });
  if (side === "start") bar.style.left = `${HANDLE_EDGE_OFFSET}px`;
  else bar.style.right = `${HANDLE_EDGE_OFFSET}px`;
  bar.innerHTML =
    '<span class="ws-handle-grip"><span></span><span></span></span>';

  element.appendChild(bar);
  return element;
}

function tickStep(duration: number) {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  for (const step of steps) {
    if (duration / step <= 10) return step;
  }
  return 600;
}

export function WaveformEditor({
  file,
  settings,
  peak,
  onSelectionChange,
  onExport,
  exporting,
  exportProgress,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wavesurferRef = useRef<WaveSurfer | null>(null);
  const graphRef = useRef<AudioGraph | null>(null);
  const settingsRef = useRef(settings);
  const peakRef = useRef(peak);
  const selectionRef = useRef<Selection>({ start: 0, end: 0 });
  const durationRef = useRef(0);
  /** Timestamp until which clicks on the waveform are ignored (post-drag). */
  const suppressSeekUntilRef = useRef(0);

  // Keep the imperative audio graph in sync with the latest props without
  // re-creating it (refs are only ever read from event handlers / effects).
  useEffect(() => {
    settingsRef.current = settings;
    peakRef.current = peak;
  }, [settings, peak]);

  const [duration, setDuration] = useState(0);
  const [selection, setSelection] = useState<Selection>({ start: 0, end: 0 });
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);

  const updateSelection = useCallback(
    (next: Selection) => {
      selectionRef.current = next;
      setSelection(next);
      onSelectionChange(next);
    },
    [onSelectionChange],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    setLoading(true);
    const regions = RegionsPlugin.create();
    const wavesurfer = WaveSurfer.create({
      container,
      height: 128,
      waveColor: "#c2cddd",
      progressColor: "#2563eb",
      cursorColor: "#1d4ed8",
      cursorWidth: 2,
      normalize: true,
      fillParent: true,
      interact: false,
      hideScrollbar: true,
      backend: "MediaElement",
      plugins: [regions],
    });
    wavesurferRef.current = wavesurfer;

    // Web Audio graph: <audio> -> bass -> treble -> clarity -> fade -> volume -> out
    const media = wavesurfer.getMediaElement();
    let graph: AudioGraph | null = null;
    if (media) {
      try {
        const ctx = new AudioContext();
        const source = ctx.createMediaElementSource(media);
        const chain = buildEnhanceChain(ctx, settingsRef.current);
        const fadeGain = ctx.createGain();
        const volumeGain = ctx.createGain();
        source.connect(chain.input);
        chain.output.connect(fadeGain);
        fadeGain.connect(volumeGain);
        volumeGain.connect(ctx.destination);
        graph = { ctx, chain, fadeGain, volumeGain };
        graphRef.current = graph;

        const applied = settingsRef.current.normalize
          ? normalizeGain(peakRef.current)
          : 1;
        volumeGain.gain.value = Math.min(
          8,
          volumeMultiplier(settingsRef.current) * applied,
        );
      } catch (error) {
        console.warn("[AudioCutter] live preview graph unavailable", error);
      }
    }

    // Click anywhere on the waveform (except after a handle drag) to seek.
    const onWaveformClick = (event: MouseEvent) => {
      // The click that trails a handle drag must not move the playhead.
      if (performance.now() < suppressSeekUntilRef.current) return;
      if (durationRef.current <= 0) return;
      // Same box the handles are measured against, so seeking and dragging agree.
      const rect = wavesurfer.getWrapper().getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(
        1,
        Math.max(0, (event.clientX - rect.left) / rect.width),
      );
      wavesurfer.setTime(ratio * durationRef.current);
    };
    container.addEventListener("click", onWaveformClick);

    /* ------------------------------------------------------------------
       Selection range: one region for the highlight plus two handles we
       drag ourselves. The built-in handles debounce the first 100ms of a
       touch gesture, which makes them feel sticky on phones, so the drag
       is handled here with pointer capture instead.
       ------------------------------------------------------------------ */
    let range: Region | null = null;
    let startHandle: HTMLDivElement | null = null;
    let endHandle: HTMLDivElement | null = null;
    let drag: {
      side: HandleSide;
      pointerId: number;
      secondsPerPixel: number;
      originX: number;
      offset: number;
      moved: boolean;
    } | null = null;
    /** Throttle for live seeking while a handle is dragged during playback. */
    let lastDragSeekAt = 0;

    /**
     * While audio is playing, moving a handle takes the music with it: the
     * playhead jumps to the handle you are holding (green = start, red = end)
     * and keeps rolling from there instead of staying where it was.
     */
    const seekToHandle = (side: HandleSide, force = false) => {
      if (!wavesurfer.isPlaying()) return;
      const now = performance.now();
      // Seeking every pointermove would stutter the media element, so this is
      // limited to roughly every 70ms — except on release, which is exact.
      if (!force && now - lastDragSeekAt < 70) return;
      lastDragSeekAt = now;
      const current = selectionRef.current;
      wavesurfer.setTime(side === "start" ? current.start : current.end);
    };

    const placeHandles = (next: Selection) => {
      const total = durationRef.current;
      if (total <= 0) return;
      const startPercent = (next.start / total) * 100;
      const endPercent = (next.end / total) * 100;
      if (startHandle) {
        startHandle.style.left = `${startPercent}%`;
        startHandle.setAttribute("aria-valuemin", "0");
        startHandle.setAttribute("aria-valuemax", next.end.toFixed(2));
        startHandle.setAttribute("aria-valuenow", next.start.toFixed(2));
      }
      if (endHandle) {
        endHandle.style.left = `${endPercent}%`;
        endHandle.setAttribute("aria-valuemin", next.start.toFixed(2));
        endHandle.setAttribute("aria-valuemax", total.toFixed(2));
        endHandle.setAttribute("aria-valuenow", next.end.toFixed(2));
      }
    };

    /**
     * Single source of truth for the range: region highlight, handle
     * positions and React state always move together. `notify` is only true
     * once a drag settles, so the page doesn't re-render mid-gesture.
     */
    const applyRange = (next: Selection, notify: boolean) => {
      if (notify) {
        updateSelection(next);
      } else {
        selectionRef.current = next;
        setSelection(next);
      }
      range?.setOptions({ start: next.start, end: next.end });
      placeHandles(next);
    };

    const onHandleDown = (side: HandleSide) => (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      // The handles live on the wrapper, so its box is the time→pixel scale.
      const rect = wavesurfer.getWrapper().getBoundingClientRect();
      if (durationRef.current <= 0) return;
      if (rect.width <= 0) return;

      // Don't let the browser scroll the page or select text while dragging.
      event.preventDefault();
      event.stopPropagation();

      const secondsPerPixel = durationRef.current / rect.width;
      const current = selectionRef.current;
      const edge = side === "start" ? current.start : current.end;
      drag = {
        side,
        pointerId: event.pointerId,
        secondsPerPixel,
        originX: rect.left,
        // Preserve the grab distance so the edge never jumps on pointerdown.
        offset: edge - (event.clientX - rect.left) * secondsPerPixel,
        moved: false,
      };
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    };

    const onHandleMove = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      const total = durationRef.current;
      const seconds =
        (event.clientX - drag.originX) * drag.secondsPerPixel + drag.offset;
      const current = selectionRef.current;

      if (drag.side === "start") {
        const start = clamp(seconds, 0, current.end - MIN_SELECTION);
        if (Math.abs(start - current.start) < 0.0005) return;
        applyRange({ start, end: current.end }, false);
      } else {
        const end = clamp(seconds, current.start + MIN_SELECTION, total);
        if (Math.abs(end - current.end) < 0.0005) return;
        applyRange({ start: current.start, end }, false);
      }
      drag.moved = true;
      // Playback follows the handle in real time instead of ignoring the drag.
      seekToHandle(drag.side);
    };

    const onHandleUp = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const { moved, side } = drag;
      drag = null;
      const target = event.currentTarget as HTMLElement;
      try {
        if (target.hasPointerCapture(event.pointerId)) {
          target.releasePointerCapture(event.pointerId);
        }
      } catch {
        // The capture was already released (e.g. pointercancel).
      }
      if (moved) {
        // A click event trails the gesture — ignore it briefly so the playhead
        // stays put, then let normal seeking resume.
        suppressSeekUntilRef.current = performance.now() + 250;
        const current = selectionRef.current;
        if (wavesurfer.isPlaying()) {
          // Land exactly on the handle and keep playing from there.
          seekToHandle(side, true);
        } else {
          // Paused: the playhead waits on the handle so Play resumes from it.
          wavesurfer.setTime(side === "start" ? current.start : current.end);
        }
        updateSelection(current);
      }
    };

    wavesurfer.on("ready", (loadedDuration) => {
      if (range) return;
      durationRef.current = loadedDuration;
      setDuration(loadedDuration);
      // resize:false keeps the library's sticky touch handles out of the way;
      // this element only paints the highlighted selection.
      range = regions.addRegion({
        id: "selection",
        start: 0,
        end: loadedDuration,
        drag: false,
        resize: false,
        minLength: MIN_SELECTION,
        color: "rgba(37, 99, 235, 0.10)",
      });
      paintRegion(range);

      // The plugin drops the region element into the wrapper a tick later, so
      // the handles are mounted on the wrapper itself — same box, same
      // percentages, and available right now.
      const overlay = wavesurfer.getWrapper();
      startHandle = createSelectionHandle("start");
      endHandle = createSelectionHandle("end");
      overlay.append(startHandle, endHandle);
      startHandle.addEventListener("pointerdown", onHandleDown("start"));
      startHandle.addEventListener("pointermove", onHandleMove);
      startHandle.addEventListener("pointerup", onHandleUp);
      startHandle.addEventListener("pointercancel", onHandleUp);
      endHandle.addEventListener("pointerdown", onHandleDown("end"));
      endHandle.addEventListener("pointermove", onHandleMove);
      endHandle.addEventListener("pointerup", onHandleUp);
      endHandle.addEventListener("pointercancel", onHandleUp);

      applyRange({ start: 0, end: loadedDuration }, true);
      setLoading(false);
    });

    wavesurfer.on("play", () => {
      setPlaying(true);
      const current = graphRef.current;
      if (!current) return;
      const now = current.ctx.currentTime;
      const { fadeIn, fadeOut, speed } = settingsRef.current;
      const region = selectionRef.current;
      const span = Math.max(0.05, region.end - region.start) / Math.max(0.25, speed);
      const gain = current.fadeGain.gain;
      gain.cancelScheduledValues(now);
      const startsAtRegion =
        Math.abs(wavesurfer.getCurrentTime() - region.start) < 0.25;
      if (!startsAtRegion || (fadeIn <= 0 && fadeOut <= 0)) {
        gain.setValueAtTime(1, now);
        return;
      }
      const inLength = Math.min(fadeIn, span / 2);
      const outLength = Math.min(fadeOut, span / 2);
      gain.setValueAtTime(inLength > 0 ? 0.0001 : 1, now);
      if (inLength > 0) gain.linearRampToValueAtTime(1, now + inLength);
      if (outLength > 0) {
        gain.setValueAtTime(1, now + Math.max(inLength, span - outLength));
        gain.linearRampToValueAtTime(0.0001, now + span);
      }
    });
    wavesurfer.on("pause", () => {
      setPlaying(false);
      const current = graphRef.current;
      if (!current) return;
      const now = current.ctx.currentTime;
      current.fadeGain.gain.cancelScheduledValues(now);
      current.fadeGain.gain.setValueAtTime(1, now);
    });
    wavesurfer.on("finish", () => setPlaying(false));
    wavesurfer.on("error", (error) => {
      console.error("[AudioCutter] waveform error", error);
      setLoading(false);
    });

    void wavesurfer.loadBlob(file).catch((error: unknown) => {
      if ((error as Error)?.name !== "AbortError") {
        console.error("[AudioCutter] failed to load audio", error);
      }
      setLoading(false);
    });

    return () => {
      container.removeEventListener("click", onWaveformClick);
      startHandle?.remove();
      endHandle?.remove();
      wavesurfer.destroy();
      wavesurferRef.current = null;
      void graph?.ctx.close().catch(() => undefined);
      graphRef.current = null;
    };
  }, [file, updateSelection]);

  // Live enhancement preview
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    applyEnhanceSettings(graph.chain, settings);
    const multiplier = settings.normalize ? normalizeGain(peak) : 1;
    graph.volumeGain.gain.setTargetAtTime(
      Math.min(8, volumeMultiplier(settings) * multiplier),
      graph.ctx.currentTime,
      0.02,
    );
  }, [settings, peak]);

  useEffect(() => {
    wavesurferRef.current?.setPlaybackRate(settings.speed, true);
  }, [settings.speed]);

  const selectionDuration = Math.max(0, selection.end - selection.start);

  const ticks = useMemo(() => {
    if (duration <= 0) return [];
    const step = tickStep(duration);
    const out: Array<{ time: number; percent: number }> = [];
    for (let t = 0; t < duration - step * 0.25; t += step) {
      out.push({ time: t, percent: (t / duration) * 100 });
    }
    return out.filter((tick) => tick.percent <= 88);
  }, [duration]);

  const resume = useCallback(async () => {
    const graph = graphRef.current;
    if (graph && graph.ctx.state !== "running") {
      await graph.ctx.resume().catch(() => undefined);
    }
  }, []);

  const togglePlay = useCallback(async () => {
    const wavesurfer = wavesurferRef.current;
    if (!wavesurfer) return;
    await resume();
    if (wavesurfer.isPlaying()) {
      wavesurfer.pause();
      return;
    }
    // Play from the playhead: 00:00 on a fresh file, or from wherever the user
    // last pointed — a click on the waveform or a handle they dragged.
    await wavesurfer.play().catch(() => undefined);
  }, [resume]);

  const previewSelection = useCallback(async () => {
    const wavesurfer = wavesurferRef.current;
    if (!wavesurfer || selectionDuration <= 0) return;
    await resume();
    const { start, end } = selectionRef.current;
    // play(start, end) seeks to the start handle and stops at the red one, so
    // only the selected portion is heard.
    await wavesurfer.play(start, end).catch(() => undefined);
  }, [resume, selectionDuration]);

  const skip = useCallback(
    async (seconds: number) => {
      const wavesurfer = wavesurferRef.current;
      if (!wavesurfer) return;
      await resume();
      wavesurfer.skip(seconds);
    },
    [resume],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="relative rounded-xl border bg-slate-50/60 p-3">
        {loading && (
          <div className="absolute inset-0 z-20 grid place-items-center rounded-xl bg-white/70">
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              Reading waveform…
            </span>
          </div>
        )}
        <div
          ref={containerRef}
          className="min-h-[120px] w-full cursor-pointer"
        />
      </div>

      <div className="relative h-5 text-[11px] font-medium tabular-nums text-muted-foreground">
        <span className="absolute left-0">00:00</span>
        {ticks.map((tick) => (
          <span
            key={tick.time}
            className="absolute -translate-x-1/2"
            style={{ left: `${tick.percent}%` }}
          >
            {formatDuration(tick.time)}
          </span>
        ))}
        <span className="absolute right-0">{formatDuration(duration)}</span>
      </div>

      <div className="flex flex-col gap-4 border-t pt-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            size="icon-lg"
            onClick={() => void togglePlay()}
            className="size-14 rounded-full bg-blue-600 text-white shadow-sm transition hover:bg-blue-700"
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? (
              <Pause className="size-6 fill-current" />
            ) : (
              <Play className="size-6 fill-current" />
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            onClick={() => void skip(-10)}
            className="relative size-11 rounded-full"
            aria-label="Back 10 seconds"
          >
            <RotateCcw className="size-5" />
            <span className="pointer-events-none absolute inset-0 grid place-items-center text-[9px] font-bold">
              10
            </span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            onClick={() => void skip(10)}
            className="relative size-11 rounded-full"
            aria-label="Forward 10 seconds"
          >
            <RotateCw className="size-5" />
            <span className="pointer-events-none absolute inset-0 grid place-items-center text-[9px] font-bold">
              10
            </span>
          </Button>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          {(
            [
              ["Start", selection.start, "#10b981"],
              ["End", selection.end, "#ef4444"],
              ["Duration", selectionDuration, "#2563eb"],
            ] as const
          ).map(([label, value, color]) => (
            <div
              key={label}
              className="min-w-0 rounded-lg border bg-white px-2.5 py-1.5"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <span
                  className="size-1.5 rounded-full"
                  style={{ background: color }}
                />
                {label}
              </div>
              <div className="font-mono text-sm tabular-nums text-foreground">
                {formatTimecode(value)}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            onClick={() => void previewSelection()}
            disabled={loading || selectionDuration <= 0}
            className="h-11 border-blue-200 bg-blue-50/60 px-4 font-semibold text-blue-700 hover:bg-blue-100 hover:text-blue-800"
          >
            <Play className="size-4 fill-current" />
            Preview Selection
          </Button>
          <Button
            type="button"
            onClick={onExport}
            disabled={exporting || loading}
            className="h-11 bg-blue-600 px-5 font-semibold text-white hover:bg-blue-700"
          >
            {exporting ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {exporting ? `Exporting ${Math.round(exportProgress * 100)}%` : "Export MP3"}
          </Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground lg:text-right">
        Drag the green handle to set the start and the red handle to set the
        end. Slide either one while the track is playing and the music jumps
        straight to it; click anywhere on the waveform to move the playhead.
      </p>
    </div>
  );
}
