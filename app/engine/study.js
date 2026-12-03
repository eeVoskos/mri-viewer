// Group DICOM header records into display series (port of the original Python build_study).

export function describe(description, color) {
  const name = description.toLowerCase();
  const plane = name.includes("sag") ? "Sagittal" : name.includes("cor") ? "Coronal" : name.includes("tra") ? "Axial" : "Mixed views";
  if (name.includes("snapshot")) return ["Saved snapshots", "Reference", "Saved images"];
  if (name.includes("localizer")) return ["Localizer", "Reference", plane];
  if (name.includes("high_res")) {
    let label = "T1 · High resolution";
    if (name.includes("left")) label += " · left";
    if (name.includes("right")) label += " · right";
    return [label, "T1", plane];
  }
  if (name.includes("t2")) return ["T2 · " + (name.endsWith("_w") ? "Water" : name.endsWith("_f") ? "Fat" : "In phase"), "T2", plane];
  if (name.includes("adc")) return ["Diffusion · ADC", "Diffusion", plane];
  if (name.includes("tracew")) return ["Diffusion · Trace", "Diffusion", plane];
  if (name.includes("nonfs")) return ["T1 · Non-fat-suppressed", "T1", plane];
  for (const [suffix, label] of [["_wi", "Wash-in"], ["_wo", "Wash-out"], ["_ttp", "Time to peak"], ["_pei", "Enhancement integral"]])
    if (name.endsWith(suffix)) return [label + (color ? " · color" : ""), "Maps", plane];
  if (name.includes("mip")) return ["Subtraction · Projection", "Projection", plane];
  if (name.includes("_sub")) return ["T1 · Subtraction", "Dynamic", plane];
  if (name.includes("test")) return ["T1 · Dynamic test", "Dynamic", plane];
  if (name.includes("dyn")) return ["T1 · Dynamic", "Dynamic", plane];
  return [description || "Unnamed sequence", "Other", plane];
}

// records: header records from dicom.js. Returns the public study and per-series frame sources.
export function buildStudy(records, fileCount, nonImageFiles) {
  if (!records.length) throw new Error("No DICOM images were found in this folder.");
  const groups = new Map();
  for (const r of records) {
    if (!groups.has(r.uid)) groups.set(r.uid, []);
    groups.get(r.uid).push(r);
  }
  const ordered = [...groups.values()].sort((a, b) => a[0].seriesNumber - b[0].seriesNumber || a[0].samples - b[0].samples);
  const series = [], sources = {};
  ordered.forEach((items, idx) => {
    items.sort((a, b) => a.instance - b.instance || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const first = items[0], color = first.samples > 1, description = first.description || "Unnamed sequence";
    const [title, category, plane] = describe(description, color);
    const frames = [], locations = [];
    for (const r of items) for (let frame = 0; frame < r.frames; frame++) {
      frames.push({rows: r.rows, columns: r.columns, center: r.center, width: r.width, spacing: r.spacing,
        orientation: r.orientation, position: r.position, instance: r.instance || frames.length + 1, thickness: r.thickness});
      locations.push({record: r, frame});
    }
    const id = `s${String(idx).padStart(2, "0")}`;
    sources[id] = locations;
    series.push({id, number: first.seriesNumber, title, description, category, plane, color, frames});
  });
  const preferred = series.find(s => s.title.includes("High resolution") && s.plane === "Axial") ?? series.find(s => !s.color && s.frames.length > 1) ?? series[0];
  return [{series, defaultSeries: preferred.id, fileCount, imageCount: series.reduce((n, s) => n + s.frames.length, 0), nonImageFiles}, sources];
}
