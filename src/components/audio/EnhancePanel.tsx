import {
  Gauge,
  RefreshCcw,
  SlidersHorizontal,
  Sparkle,
  TrendingDown,
  TrendingUp,
  Volume2,
  Music4,
  type LucideIcon,
} from "lucide-react";

import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  formatSignedDb,
  DEFAULT_SETTINGS,
  type EnhanceSettings,
} from "@/lib/audio-engine";

type Props = {
  settings: EnhanceSettings;
  onChange: (patch: Partial<EnhanceSettings>) => void;
  onReset: () => void;
};

function SliderRow({
  icon: Icon,
  label,
  value,
  display,
  min,
  max,
  step,
  onChange,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex w-[104px] shrink-0 items-center gap-2">
        <Icon className="size-4 shrink-0 text-slate-500" />
        <span className="truncate text-sm font-medium text-slate-700">
          {label}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([next]) => onChange(next)}
        className="flex-1"
        aria-label={label}
      />
      <div className="w-[72px] shrink-0 rounded-lg border bg-slate-50 px-2 py-1 text-center text-xs font-semibold tabular-nums text-slate-700">
        {display}
      </div>
    </div>
  );
}

export function EnhancePanel({ settings, onChange, onReset }: Props) {
  return (
    <Card className="gap-0 py-0 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_18px_40px_-28px_rgba(15,23,42,0.28)]">
      <CardHeader className="flex-row items-center justify-between gap-4 border-b py-5">
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
            <SlidersHorizontal className="size-5" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Audio enhancement
            </h2>
            <p className="text-xs text-muted-foreground">
              Refine the tone, level and timing. Every change is audible
              instantly.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onReset}
          disabled={JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS)}
          className="shrink-0 gap-1.5 text-slate-600"
        >
          <RefreshCcw className="size-3.5" />
          Reset
        </Button>
      </CardHeader>

      <CardContent className="grid gap-x-8 gap-y-5 py-6 md:grid-cols-2">
        <SliderRow
          icon={SlidersHorizontal}
          label="Bass"
          value={settings.bass}
          display={formatSignedDb(settings.bass)}
          min={-12}
          max={12}
          step={0.5}
          onChange={(bass) => onChange({ bass })}
        />
        <SliderRow
          icon={Music4}
          label="Treble"
          value={settings.treble}
          display={formatSignedDb(settings.treble)}
          min={-12}
          max={12}
          step={0.5}
          onChange={(treble) => onChange({ treble })}
        />
        <SliderRow
          icon={Volume2}
          label="Volume"
          value={settings.volume}
          display={`${Math.round(settings.volume)}%`}
          min={0}
          max={200}
          step={5}
          onChange={(volume) => onChange({ volume })}
        />
        <SliderRow
          icon={Sparkle}
          label="Clarity"
          value={settings.clarity}
          display={`+${Math.round(settings.clarity)}`}
          min={0}
          max={10}
          step={1}
          onChange={(clarity) => onChange({ clarity })}
        />
        <SliderRow
          icon={Gauge}
          label="Speed"
          value={settings.speed}
          display={`${settings.speed.toFixed(2)}x`}
          min={0.5}
          max={2}
          step={0.05}
          onChange={(speed) => onChange({ speed })}
        />
        <SliderRow
          icon={TrendingUp}
          label="Fade In"
          value={settings.fadeIn}
          display={`${settings.fadeIn}s`}
          min={0}
          max={10}
          step={0.5}
          onChange={(fadeIn) => onChange({ fadeIn })}
        />
        <SliderRow
          icon={TrendingDown}
          label="Fade Out"
          value={settings.fadeOut}
          display={`${settings.fadeOut}s`}
          min={0}
          max={10}
          step={0.5}
          onChange={(fadeOut) => onChange({ fadeOut })}
        />
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <RefreshCcw className="size-4 shrink-0 text-slate-500" />
            <div>
              <p className="text-sm font-medium text-slate-700">Normalize</p>
              <p className="text-[11px] text-muted-foreground">
                Sets a consistent, confident level
              </p>
            </div>
          </div>
          <Switch
            checked={settings.normalize}
            onCheckedChange={(normalize) => onChange({ normalize })}
            className="data-[state=checked]:bg-emerald-500"
            aria-label="Normalize audio"
          />
        </div>

        <p className="text-[11px] leading-relaxed text-slate-400 md:col-span-2">
          Tip: a short fade in and fade out keeps a ringtone from starting or
          ending abruptly.
        </p>
      </CardContent>
    </Card>
  );
}
