import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  AudioLines,
  CloudUpload,
  Cpu,
  Music4,
  RefreshCcw,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EnhancePanel } from "@/components/audio/EnhancePanel";
import { ExportPanel } from "@/components/audio/ExportPanel";
import { WaveformEditor } from "@/components/audio/WaveformEditor";
import {
  computePeak,
  decodeAudioFile,
  DEFAULT_SETTINGS,
  downloadBlob,
  encodeMp3,
  formatBytes,
  formatDuration,
  MAX_FILE_BYTES,
  renderSelection,
  baseName,
  type EnhanceSettings,
  type Selection,
} from "@/lib/audio-engine";
import { cn } from "@/lib/utils";

function fileExtension(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toUpperCase() : "AUDIO";
}

export default function AudioCutter() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [peak, setPeak] = useState(1);
  const [duration, setDuration] = useState(0);
  const [decoding, setDecoding] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [settings, setSettings] = useState<EnhanceSettings>(DEFAULT_SETTINGS);
  const [selection, setSelection] = useState<Selection>({ start: 0, end: 0 });
  const [bitrate, setBitrate] = useState<number>(128);
  const [sampleRate, setSampleRate] = useState<number>(44100);
  const [filename, setFilename] = useState("audio-cut.mp3");
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  const loadFile = useCallback(async (next: File) => {
    if (next.size > MAX_FILE_BYTES) {
      toast.error("File is too large", {
        description: `Please pick an audio file under ${formatBytes(MAX_FILE_BYTES)}.`,
      });
      return;
    }
    if (next.type && !next.type.startsWith("audio/")) {
      toast.error("Unsupported file", {
        description: "Please choose an MP3, WAV, M4A, AAC, OGG or FLAC file.",
      });
      return;
    }

    setDecoding(true);
    try {
      const buffer = await decodeAudioFile(next);
      setAudioBuffer(buffer);
      setPeak(Math.max(computePeak(buffer, 0, buffer.duration), 0.0001));
      setDuration(buffer.duration);
      setSelection({ start: 0, end: buffer.duration });
      setSettings(DEFAULT_SETTINGS);
      setFilename(`${baseName(next.name)}-cut.mp3`);
      setFile(next);
    } catch (error) {
      console.error("[AudioCutter] decode failed", error);
      toast.error("Could not read that audio file", {
        description: "The browser was unable to decode it. Try a different file.",
      });
    } finally {
      setDecoding(false);
    }
  }, []);

  const reset = useCallback(() => {
    setFile(null);
    setAudioBuffer(null);
    setSelection({ start: 0, end: 0 });
    setDuration(0);
    setSettings(DEFAULT_SETTINGS);
    setFilename("audio-cut.mp3");
    setExportProgress(0);
    if (inputRef.current) inputRef.current.value = "";
  }, []);

  const patchSettings = useCallback((patch: Partial<EnhanceSettings>) => {
    setSettings((current) => ({ ...current, ...patch }));
  }, []);

  const handleSelectionChange = useCallback((next: Selection) => {
    setSelection(next);
  }, []);

  const handleExport = useCallback(async () => {
    if (!audioBuffer || selection.end - selection.start <= 0.05) return;
    setExporting(true);
    setExportProgress(0);
    try {
      // Let the button render its loading state before the heavy work starts.
      await new Promise((resolve) => setTimeout(resolve, 60));

      const selectionPeak = computePeak(audioBuffer, selection.start, selection.end);
      const rendered = await renderSelection(
        audioBuffer,
        selection,
        settings,
        sampleRate,
        selectionPeak,
      );
      const blob = await encodeMp3(rendered, bitrate, (ratio) =>
        setExportProgress(Math.min(0.98, ratio * 0.98)),
      );

      const trimmed = filename.trim() || "audio-cut.mp3";
      const finalName = /\.mp3$/i.test(trimmed) ? trimmed : `${trimmed}.mp3`;
      downloadBlob(blob, finalName);
      setExportProgress(1);
      toast.success("MP3 exported", {
        description: `${finalName} · ${formatBytes(blob.size)}`,
      });
    } catch (error) {
      console.error("[AudioCutter] export failed", error);
      toast.error("Export failed", {
        description: "Try a shorter selection or a lower sample rate.",
      });
    } finally {
      setExporting(false);
    }
  }, [audioBuffer, bitrate, filename, sampleRate, selection, settings]);

  // Block the browser from opening dropped files when they miss the dropzone.
  useEffect(() => {
    const prevent = (event: DragEvent) => event.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  const accept = useMemo(
    () => "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus",
    [],
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="min-h-screen bg-slate-50/70"
    >
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 text-white shadow-sm">
              <AudioLines className="size-6" />
            </span>
            <div className="leading-tight">
              <h1 className="text-lg font-semibold tracking-tight text-slate-900">
                Audio Cutter
              </h1>
              <p className="text-xs text-muted-foreground">
                Cut · Enhance · Download
              </p>
            </div>
          </div>
          <div className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
            <ShieldCheck className="size-4 text-emerald-500" />
            <span className="font-semibold text-emerald-600">100% Online</span>
            <span className="text-slate-300">•</span>
            <span>No Upload</span>
            <span className="text-slate-300">•</span>
            <span>Your Audio Stays in Your Browser</span>
          </div>
          <span className="flex items-center gap-1.5 rounded-full border border-emerald-100 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 sm:hidden">
            <ShieldCheck className="size-3.5" />
            No Upload
          </span>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-100 bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
            <Sparkles className="size-3.5" />
            Free · No signup · Studio-grade MP3 export
          </span>
          <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Cut, enhance and export audio in your browser
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base">
            Trim any MP3, WAV, M4A or AAC file, shape the sound with bass,
            treble, clarity and fades, then download a clean MP3. Everything is
            processed locally on your device.
          </p>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragActive(false);
            const dropped = event.dataTransfer.files?.[0];
            if (dropped) void loadFile(dropped);
          }}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed bg-white px-6 py-12 text-center transition",
            dragActive
              ? "border-blue-500 bg-blue-50/60"
              : "border-slate-200 hover:border-blue-300 hover:bg-blue-50/30",
          )}
        >
          <span className="grid size-14 place-items-center rounded-full bg-blue-50 text-blue-600">
            <CloudUpload className="size-7" />
          </span>
          <p className="text-base font-semibold text-slate-800">
            {decoding
              ? "Reading your audio file…"
              : "Drop your audio file here or click to upload"}
          </p>
          <p className="text-sm text-muted-foreground">
            Supports MP3, WAV, M4A, AAC (Max {formatBytes(MAX_FILE_BYTES)})
          </p>
          <input
            ref={inputRef}
            type="file"
            accept={accept}
            className="hidden"
            onChange={(event) => {
              const picked = event.target.files?.[0];
              if (picked) void loadFile(picked);
            }}
          />
        </div>

        {file && audioBuffer && (
          <>
            <Card className="gap-0 py-0 shadow-sm">
              <CardHeader className="flex-row flex-wrap items-center justify-between gap-4 border-b py-5">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 text-white">
                    <Music4 className="size-6" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {file.name}
                      </p>
                      <Badge className="border-transparent bg-blue-50 text-[10px] font-semibold text-blue-700">
                        {fileExtension(file.name)}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Duration: {formatDuration(duration)} · Size:{" "}
                      {formatBytes(file.size)}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={reset}
                  className="gap-1.5 text-slate-600"
                >
                  <RefreshCcw className="size-3.5" />
                  Reset
                </Button>
              </CardHeader>
              <CardContent className="py-6">
                <WaveformEditor
                  file={file}
                  settings={settings}
                  peak={peak}
                  onSelectionChange={handleSelectionChange}
                  onExport={() => void handleExport()}
                  exporting={exporting}
                  exportProgress={exportProgress}
                />
              </CardContent>
            </Card>

            <div className="grid gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <EnhancePanel
                  settings={settings}
                  onChange={patchSettings}
                  onReset={() => setSettings(DEFAULT_SETTINGS)}
                />
              </div>
              <ExportPanel
                bitrate={bitrate}
                onBitrateChange={setBitrate}
                sampleRate={sampleRate}
                onSampleRateChange={setSampleRate}
                filename={filename}
                onFilenameChange={setFilename}
                onExport={() => void handleExport()}
                exporting={exporting}
                exportProgress={exportProgress}
                disabled={!audioBuffer}
              />
            </div>
          </>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          {[
            {
              icon: ShieldCheck,
              title: "Private by design",
              copy: "Files are decoded and encoded in your browser. Nothing is ever uploaded.",
            },
            {
              icon: Cpu,
              title: "Real audio processing",
              copy: "Web Audio filters for bass, treble and clarity, rendered offline for the export.",
            },
            {
              icon: WifiOff,
              title: "No servers, no queues",
              copy: "Encoding runs on your device, so exports start the moment you click.",
            },
          ].map((item) => (
            <div
              key={item.title}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <span className="grid size-9 place-items-center rounded-lg bg-slate-50 text-slate-600">
                <item.icon className="size-4" />
              </span>
              <p className="mt-3 text-sm font-semibold text-slate-900">
                {item.title}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {item.copy}
              </p>
            </div>
          ))}
        </div>

        <p className="pb-4 text-center text-xs text-muted-foreground">
          Audio Cutter runs entirely on the Web Audio API and lamejs — no
          servers, no accounts, no uploads.
        </p>
      </main>
    </motion.div>
  );
}
