import { defaultFeel, feelGroups, feelPresets, normalizeFeel, sameFeel } from "./feel";
import type { Feel } from "./feel";

const STORAGE_KEY = "textSvgParticle:feel:v1";

function readFeel(): Feel {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null) return normalizeFeel(JSON.parse(saved));
    const legacyKeys = Object.keys(localStorage).filter(key => key.endsWith("-particle-feel-v1"));
    if (legacyKeys.length !== 1) return { ...defaultFeel };
    const [legacyKey] = legacyKeys;
    const feel = normalizeFeel(JSON.parse(localStorage.getItem(legacyKey) ?? "null"));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(feel));
      localStorage.removeItem(legacyKey);
    } catch {
      // Keep using the loaded settings even when migration cannot be saved.
    }
    return feel;
  } catch {
    return { ...defaultFeel };
  }
}

function saveFeel(feel: Feel) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(feel));
  } catch {
    // The preview also works when the browser blocks storage.
  }
}

export function setupTuner(panel: HTMLDetailsElement, onFeel: (feel: Feel) => void) {
  const presets = panel.querySelector<HTMLSelectElement>("#feel-preset")!;
  const reset = panel.querySelector<HTMLButtonElement>("#feel-reset")!;
  const fields = panel.querySelector<HTMLElement>("#feel-fields")!;
  let feel = readFeel();
  const updateFields: (() => void)[] = [];

  function updatePreset() {
    presets.value = Object.entries(feelPresets).find(([, preset]) => sameFeel(feel, preset))?.[0] ?? "custom";
    reset.disabled = sameFeel(feel, defaultFeel);
  }

  for (const { label, controls } of feelGroups) {
    const group = document.createElement("fieldset");
    const title = document.createElement("legend");
    title.textContent = label;
    group.append(title);
    for (const { key, label: caption, min, max, step, unit } of controls) {
      const field = document.createElement("label");
      field.className = "feel-control";
      const name = document.createElement("span");
      name.textContent = caption;
      const value = document.createElement("span");
      value.className = "feel-value";
      value.setAttribute("aria-hidden", "true");
      const range = document.createElement("input");
      range.type = "range";
      range.name = key;
      range.min = String(min);
      range.max = String(max);
      range.step = String(step);
      range.setAttribute("aria-label", caption);
      if (key === "gatherTime") range.setAttribute("aria-describedby", "feel-note");
      const refresh = () => {
        range.value = String(feel[key]);
        const text = `${range.value}${unit}`;
        value.textContent = text;
        const spokenUnit = unit === " px" ? " 像素" : unit === " s" ? " 秒" : unit === " /s" ? " 每秒" : unit;
        range.setAttribute("aria-valuetext", `${range.value}${spokenUnit}`);
      };
      range.addEventListener("input", () => {
        feel = { ...feel, [key]: range.valueAsNumber };
        refresh();
        updatePreset();
        onFeel(feel);
      });
      range.addEventListener("change", () => saveFeel(feel));
      field.append(name, value, range);
      group.append(field);
      updateFields.push(refresh);
    }
    fields.append(group);
  }

  function apply(next: Feel) {
    feel = { ...next };
    updateFields.forEach(refresh => refresh());
    updatePreset();
    onFeel(feel);
  }

  presets.addEventListener("change", () => {
    const preset = feelPresets[presets.value as keyof typeof feelPresets];
    if (!preset) return;
    apply(preset);
    saveFeel(feel);
  });
  reset.addEventListener("click", () => {
    apply(defaultFeel);
    saveFeel(feel);
  });
  if (matchMedia("(max-width: 860px)").matches) panel.open = false;
  apply(feel);
}
