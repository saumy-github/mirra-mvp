// Renders the product UI loops from ui.html.
// Needs playwright-core (npm i --no-save playwright-core), Chrome, and ffmpeg (or FFMPEG=/path).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
const require = createRequire(process.env.PW_FROM || import.meta.url);
const { chromium } = require("playwright-core");
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "../public/mirra");
const url = "file://" + path.join(here, "ui.html");
const FPS = 24;
// slug, view, css width, css height, scale, seconds, extra query
const clips = [
  ["s04-hero-product-page-entry", "pdp", 1024, 576, 1.25, 6, ""],
  ["s17-feature-one-button", "pdp", 960, 800, 1.25, 6, ""],
  ["s18-feature-existing-catalogue", "grid", 960, 800, 1.25, 7, ""],
  ["s20-feature-in-browser", "phonev", 960, 800, 1.25, 8, ""],
  ["s21-feature-brand-owned", "store", 960, 800, 1.25, 7, ""],
  ["s22-feature-seven-day-launch", "editor", 960, 800, 1.25, 8, ""],
];
const b = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--allow-file-access-from-files"],
});
const open = async (v, w, h, s, x, p = 0) => {
  const page = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: s });
  await page.goto(`${url}?v=${v}&p=${p}${x}`, { waitUntil: "load" });
  await page.evaluate(() =>
    Promise.all([
      document.fonts.ready,
      ...[...document.images].filter((i) => i.src).map((i) => i.decode()),
    ]),
  );
  return page;
};
const clip = async ([slug, v, w, h, s, secs, x]) => {
  const page = await open(v, w, h, s, x);
  const ff = spawn(
    process.env.FFMPEG || "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-c:v",
      "mjpeg",
      "-r",
      FPS,
      "-i",
      "-",
      "-an",
      "-vf",
      "scale=in_range=pc:out_range=tv,format=yuv420p",
      "-c:v",
      "libx264",
      "-crf",
      "20",
      "-profile:v",
      "high",
      "-movflags",
      "+faststart",
      path.join(out, "video", slug + ".mp4"),
    ].map(String),
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const n = secs * FPS;
  for (let i = 0; i < n; i++) {
    await page.evaluate((p) => window.setP(p), i / n);
    const shot = await page.screenshot({ type: "jpeg", quality: 95 });
    if (!ff.stdin.write(shot)) await new Promise((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  const code = await new Promise((r) => ff.on("close", r));
  if (code) throw new Error(slug);
  // Poster is the first frame, so there is no jump when playback starts.
  await page.evaluate(() => window.setP(0));
  fs.writeFileSync(path.join(out, "posters", slug + ".png"), await page.screenshot());
  console.log(slug);
};
await Promise.all(clips.map(clip));
await b.close();
