"use client";

import { Check, Moon, Sun } from "lucide-react";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { palettes, type Palette, type ThemeMode } from "@/lib/theme";
import { saveAppearance } from "./actions";

const modes = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
] as const;

const optionStyle =
  "border-input bg-background hover:bg-accent peer-focus-visible:outline-ring peer-checked:border-ring peer-checked:bg-accent flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border p-3 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2";

export function AppearanceForm({
  palette,
  mode,
}: {
  palette: Palette["id"];
  mode: ThemeMode;
}) {
  const [selectedPalette, setPalette] = useState(palette);
  const [selectedMode, setMode] = useState(mode);
  const [state, action, pending] = useActionState(saveAppearance, {});
  const dirty = selectedPalette !== palette || selectedMode !== mode;

  return (
    <form action={action} className="space-y-6">
      <fieldset
        disabled={pending}
        className="bg-card text-card-foreground min-w-0 rounded-xl border p-4 sm:p-6"
      >
        <legend className="bg-card rounded-md px-2 text-base font-semibold">
          Display mode
        </legend>
        <div className="grid grid-cols-2 gap-3">
          {modes.map(({ id, label, icon: Icon }) => (
            <label key={id}>
              <input
                type="radio"
                name="mode"
                value={id}
                checked={selectedMode === id}
                onChange={() => setMode(id)}
                className="peer sr-only"
              />
              <span className={optionStyle}>
                <Icon
                  className="text-accent-text size-4 shrink-0"
                  aria-hidden="true"
                />
                <span className="font-medium">{label}</span>
                {selectedMode === id && (
                  <Check
                    className="text-accent-text ml-auto size-4"
                    aria-hidden="true"
                  />
                )}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset
        disabled={pending}
        className="bg-card text-card-foreground min-w-0 rounded-xl border p-4 sm:p-6"
      >
        <legend className="bg-card rounded-md px-2 text-base font-semibold">
          Color palette
        </legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {palettes.map((option) => (
            <label key={option.id}>
              <input
                type="radio"
                name="palette"
                value={option.id}
                checked={selectedPalette === option.id}
                onChange={() => setPalette(option.id)}
                className="peer sr-only"
              />
              <span
                className={`${optionStyle} h-full min-h-22 flex-col items-start`}
              >
                <span className="flex w-full justify-between gap-2 text-sm font-medium">
                  {option.name}
                  {selectedPalette === option.id && (
                    <Check
                      className="text-accent-text size-4 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </span>
                <span
                  className="border-input flex overflow-hidden rounded-md border"
                  aria-hidden="true"
                >
                  {option[selectedMode].map((color) => (
                    <span
                      key={color}
                      className="block h-4 w-6"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={pending || !dirty}>
          {pending ? "Saving…" : "Save appearance"}
        </Button>
        {state.error && (
          <p role="alert" className="text-danger text-sm">
            {state.error}
          </p>
        )}
        {state.saved && !dirty && (
          <p role="status" className="text-success text-sm">
            Appearance saved.
          </p>
        )}
      </div>
    </form>
  );
}
