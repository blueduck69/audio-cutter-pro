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

function paintRegion(region: Region) {
  const element = region.element;
  if (!element) return;
  element.style.background = "rgba(37, 99, 235, 0.10)";
  element.style.borderRadius = "4px";
  element.style.boxShadow = "inset 0 0 0 1px rgba(37, 99, 235, 0.28)";

  const handles: Array<[Element | null, string, string]> = [
    [element.querySelector('[part*="region-handle-left"]'), "#10b981", "Selection start"],
    [element.querySelector('[part*="region-handle-right"]'), "#ef4444", "Selection end"],
  ];
  for (const [handle, color, label] of handles) {
    if (!(handle instanceof HTMLElement)) continue;
    Object.assign(handle.style, {
      width: "11px",
      top: "0px",
      height: "100%",
      border: "none",
      borderLeft: "none",
      borderRight: "none",
      borderRadius: "5px",
      background: color,
      boxShadow: "0 2px 6px rgba(15, 23, 42, 0.28)",
      display: "flex",
      alignItems: "flex-start",
      justifyContent: "center",
      paddingTop: "4px",
      cursor: "ew-resize",
    });
    handle.innerHTML =
      '<span class="ws-handle-grip"><span></span><span></span></span>';
    handle.setAttribute("aria-label", label);
    handle.setAttribute("title", label);
  }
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
      if (durationRef.current <= 0) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(
        1,
        Math.max(0, (event.clientX - rect.left) / rect.width),
      );
      wavesurfer.setTime(ratio * durationRef.current);
    };
    container.addEventListener("click", onWaveformClick);

    // Live readouts update locally; the parent only hears about the final range
    // so dragging a handle stays smooth.
    regions.on("region-update", (region) => {
      selectionRef.current = { start: region.start, end: region.end };
      setSelection(selectionRef.current);
    });
    regions.on("region-updated", (region) => {
      updateSelection({ start: region.start, end: region.end });
    });

    wavesurfer.on("ready", (loadedDuration) => {
      durationRef.current = loadedDuration;
      setDuration(loadedDuration);
      const region = regions.addRegion({
        id: "selection",
        start: 0,
        end: loadedDuration,
        drag: false,
        resize: true,
        minLength: 0.1,
        color: "rgba(37, 99, 235, 0.10)",
      });
      paintRegion(region);
      updateSelection({ start: 0, end: loadedDuration });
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
    await wavesurfer.playPause().catch(() => undefined);
  }, [resume]);

  const previewSelection = useCallback(async () => {
    const wavesurfer = wavesurferRef.current;
    if (!wavesurfer || selectionDuration <= 0) return;
    await resume();
    // play(start, end) seeks to `start` and pauses again at `end`.
    await wavesurfer
      .play(selectionRef.current.start, selectionRef.current.end)
      .catch(() => undefined);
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
        end. Click anywhere on the waveform to move the playhead.
      </p>
    </div>
  );
}
