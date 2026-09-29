import { Download, Info, LoaderCircle, Pencil } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BITRATES, SAMPLE_RATES } from "@/lib/audio-engine";
import { cn } from "@/lib/utils";

type Props = {
  bitrate: number;
  onBitrateChange: (bitrate: number) => void;
  sampleRate: number;
  onSampleRateChange: (sampleRate: number) => void;
  filename: string;
  onFilenameChange: (filename: string) => void;
  onExport: () => void;
  exporting: boolean;
  exportProgress: number;
  disabled: boolean;
};

export function ExportPanel({
  bitrate,
  onBitrateChange,
  sampleRate,
  onSampleRateChange,
  filename,
  onFilenameChange,
  onExport,
  exporting,
  exportProgress,
  disabled,
}: Props) {
  return (
    <Card className="gap-0 py-0 shadow-sm lg:sticky lg:top-24">
      <CardHeader className="flex-row items-center gap-3 border-b py-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600">
          <Download className="size-5" />
        </span>
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Export Settings
          </h2>
          <p className="text-xs text-muted-foreground">
            Choose quality and format for your MP3 file.
          </p>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-5 py-6">
        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-700">Bitrate</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
            {BITRATES.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onBitrateChange(option)}
                aria-pressed={bitrate === option}
                className={cn(
                  "rounded-lg border px-3 py-2 text-xs font-semibold transition",
                  bitrate === option
                    ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                    : "border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700",
                )}
              >
                {option} kbps
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <p className="text-sm font-medium text-slate-700">Sample Rate</p>
            <Info className="size-3.5 text-slate-400" />
          </div>
          <Select
            value={String(sampleRate)}
            onValueChange={(value) => onSampleRateChange(Number(value))}
          >
            <SelectTrigger className="w-full bg-white">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SAMPLE_RATES.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-700">File Name</p>
          <div className="relative">
            <Input
              value={filename}
              onChange={(event) => onFilenameChange(event.target.value)}
              spellCheck={false}
              className="bg-white pr-9"
            />
            <Pencil className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
          </div>
        </div>

        <div className="space-y-2">
          <Button
            type="button"
            onClick={onExport}
            disabled={disabled || exporting}
            className="h-12 w-full bg-emerald-500 text-base font-semibold text-white shadow-sm hover:bg-emerald-600"
          >
            {exporting ? (
              <>
                <LoaderCircle className="size-5 animate-spin" />
                Encoding… {Math.round(exportProgress * 100)}%
              </>
            ) : (
              <>
                <Download className="size-5" />
                Export MP3
              </>
            )}
          </Button>
          <p className="text-center text-[11px] text-muted-foreground">
            This will download only the selected portion with your enhancements.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
