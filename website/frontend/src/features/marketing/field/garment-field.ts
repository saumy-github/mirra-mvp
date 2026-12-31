import { GARMENTS } from "./garments";

/** Size of one garment in maps.png. A pixel is 0 outside the garment, or its brightness. */
const MAP = { width: 160, height: 200 };
const POINTS = 12000;
const MORPH_MS = 1700;
const TILE_MS = 1000;
/** Tiles across the width of the garment. */
const TILES = 6;
/** Opacity and size of the points, from plain cloth to seams. */
const LEVELS = [
  [0.3, 0.42],
  [0.42, 0.5],
  [0.72, 0.66],
  [1, 0.86],
] as const;
/** An example shopper. */
const MEASUREMENTS = [
  ["Height", "170 cm"],
  ["Chest", "92 cm"],
  ["Waist", "76 cm"],
] as const;
const FONT = '500 11px "Inter Variable", Arial, sans-serif';

export type FieldOptions = {
  /** Where the middle of the garment is on wide screens, as a fraction of the width. */
  center?: number;
  /** Shows the product photo and the measurements that go in. */
  inputs?: boolean;
};

type Shape = {
  x: Float32Array;
  y: Float32Array;
  tone: Float32Array;
  /** The points of each level, faintest first, so drawing does not have to sort them. */
  levels: number[][];
  /** The tiles that hold enough of the garment to be worth opening. */
  tiles: Set<string>;
};
type Tracker = { x: number; y: number; size: number; name?: string; born: number };
type Spot = { x: number; y: number };

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

function loadImage(source: string) {
  const image = new Image();
  image.src = source;
  return image.decode().then(() => image);
}

/** Picks points from a garment, more of them where there are seams, folds and edges. */
function readShape(pixels: ImageData, tile: number): Shape {
  const cells: { x: number; y: number; tone: number; rank: number }[] = [];
  for (let y = 0; y < MAP.height; y += 1) {
    for (let x = 0; x < MAP.width; x += 1) {
      const tone = pixels.data[(y * pixels.width + tile * MAP.width + x) * 4] / 255;
      if (tone > 0) cells.push({ x, y, tone, rank: Math.random() ** (1 / tone ** 2) });
    }
  }
  cells.sort((a, b) => b.rank - a.rank);
  // Points keep their height when the garment changes, so sleeves turn into sleeves.
  const chosen = cells.slice(0, POINTS).sort((a, b) => a.y - b.y || a.x - b.x);
  const shape: Shape = {
    x: new Float32Array(POINTS),
    y: new Float32Array(POINTS),
    tone: new Float32Array(POINTS),
    levels: LEVELS.map(() => []),
    tiles: new Set(),
  };
  const size = MAP.width / TILES;
  const filled = new Map<string, number>();
  cells.forEach(({ x, y }) => {
    const key = `${Math.floor(x / size)}:${Math.floor(y / size)}`;
    const count = (filled.get(key) ?? 0) + 1;
    filled.set(key, count);
    if (count > size * size * 0.35) shape.tiles.add(key);
  });
  for (let i = 0; i < POINTS; i += 1) {
    const cell = chosen[Math.floor((i / POINTS) * chosen.length)];
    shape.x[i] = cell.x / MAP.width;
    shape.y[i] = cell.y / MAP.height;
    shape.tone[i] = cell.tone;
    shape.levels[Math.min(LEVELS.length - 1, Math.floor(cell.tone * LEVELS.length))].push(i);
  }
  return shape;
}

/** A garment drawn as points, with trackers reading its parts and tiles showing the photo. */
export class GarmentField {
  private readonly context: CanvasRenderingContext2D;
  private readonly delay = Float32Array.from({ length: POINTS }, () => Math.random());
  private readonly swirl = Float32Array.from({ length: POINTS }, () => Math.random() * 6.283);
  private shapes: Shape[] = [];
  private photos = new Map<number, HTMLImageElement>();
  private width = 0;
  private height = 0;
  /** Where the garment photo sits on the canvas. */
  private box = { x: 0, y: 0, width: 0, height: 0 };
  private from = 0;
  private to = 0;
  private changedAt = -MORPH_MS;
  private trackers: Tracker[] = [];
  private tiles = new Map<string, { column: number; row: number; born: number; until: number }>();
  private nextTracker = 0;
  private nextFlash = 2600;
  private loose: Shape | null = null;
  private pointer: (Spot & { at: number }) | null = null;
  private lean = 0;

  /** Called when a photo has loaded, for a picture that is not redrawn all the time. */
  onPhoto?: () => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    start = 0,
    private readonly options: FieldOptions = {},
  ) {
    this.from = start;
    this.to = start;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is not available");
    this.context = context;
  }

  async load() {
    const map = await loadImage("/mirra/garments/maps.png");
    const reader = document.createElement("canvas");
    reader.width = map.width;
    reader.height = map.height;
    const context = reader.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas is not available");
    context.drawImage(map, 0, 0);
    const pixels = context.getImageData(0, 0, map.width, map.height);
    this.shapes = GARMENTS.map((_, tile) => readShape(pixels, tile));
    this.loadPhoto(this.to);
  }

  private loadPhoto(index: number) {
    if (this.photos.has(index)) return;
    // The tiles are an extra: without the photo, the points are still complete.
    loadImage(GARMENTS[index].photo).then(
      (photo) => {
        this.photos.set(index, photo);
        this.onPhoto?.();
      },
      () => undefined,
    );
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = Math.min(window.devicePixelRatio, 2);
    this.canvas.width = clientWidth * ratio;
    this.canvas.height = clientHeight * ratio;
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.width = clientWidth;
    this.height = clientHeight;
    const alone = !this.options.inputs && this.options.center === undefined;
    const narrow = alone || clientWidth <= 900;
    const height = narrow
      ? Math.min(clientHeight * (alone ? 0.92 : 1), clientWidth * 1.2)
      : Math.min(clientHeight * 0.94, clientWidth * 0.45);
    const width = height * (MAP.width / MAP.height);
    this.box = {
      x: clientWidth * (narrow ? 0.5 : (this.options.center ?? 0.5)) - width / 2,
      y: (clientHeight - height) / 2 + (narrow ? 0 : clientHeight * 0.02),
      width,
      height,
    };
    this.trackers = [];
    this.tiles.clear();
  }

  /** The opening: loose points come together as the first garment. */
  gather(now: number) {
    const { tone, levels, tiles } = this.shapes[this.to];
    this.loose = {
      x: Float32Array.from({ length: POINTS }, () => Math.random() * 3 - 1),
      y: Float32Array.from({ length: POINTS }, () => Math.random() * 1.2 - 0.1),
      tone,
      levels,
      tiles,
    };
    this.changedAt = now;
    this.nextTracker = now + MORPH_MS * 0.8;
    this.nextFlash = now + MORPH_MS + 900;
  }

  show(index: number, now: number) {
    if (index === this.to) return;
    this.loose = null;
    this.from = this.to;
    this.to = index;
    this.changedAt = now;
    this.trackers = [];
    this.tiles.clear();
    this.nextTracker = now + MORPH_MS * 0.8;
    this.nextFlash = now + MORPH_MS + 1500;
    this.loadPhoto(index);
    this.loadPhoto((index + 1) % GARMENTS.length);
  }

  /** Shows the photo in the tiles under the pointer. */
  point(x: number, y: number, now: number) {
    this.pointer = { x, y, at: now };
    const size = this.box.width / TILES;
    const column = Math.floor((x - this.box.x) / size);
    const row = Math.floor((y - this.box.y) / size);
    this.openTile(column, row, now + TILE_MS);
    const right = (x - this.box.x) / size - column > 0.5 ? 1 : -1;
    const down = (y - this.box.y) / size - row > 0.5 ? 1 : -1;
    this.openTile(column + right, row, now + TILE_MS * 0.6);
    this.openTile(column, row + down, now + TILE_MS * 0.6);
  }

  leave() {
    this.pointer = null;
  }

  private openTile(column: number, row: number, until: number) {
    const key = `${column}:${row}`;
    if (!this.shapes[this.to]?.tiles.has(key)) return;
    const open = this.tiles.get(key);
    this.tiles.set(key, {
      column,
      row,
      born: open?.born ?? performance.now(),
      until: Math.max(until, open?.until ?? 0),
    });
  }

  /** Where a spot on the garment is on the canvas, with its slow turn and sway. */
  private place(x: number, y: number, time: number): Spot {
    const side = (x - 0.5) * 2;
    const depth = Math.sqrt(Math.max(0, 1 - side * side)) * 0.34;
    const angle = Math.sin(time * 0.0005) * 0.2 + this.lean;
    const turned = side * Math.cos(angle) + depth * Math.sin(angle);
    const sway = Math.sin(time * 0.0011 + y * 5) * 0.012 * y;
    return {
      x: this.box.x + (0.5 + turned / 2 + sway) * this.box.width,
      y: this.box.y + (y + Math.sin(time * 0.0009 + x * 4) * 0.003) * this.box.height,
    };
  }

  draw(now: number) {
    if (!this.shapes.length || !this.width) return;
    const { context } = this;
    context.clearRect(0, 0, this.width, this.height);
    const aim = this.pointer ? (this.pointer.x / this.width - 0.5) * 0.35 : 0;
    this.lean += (aim - this.lean) * 0.05;
    this.drawPoints(now);
    this.updateTrackers(now);
    this.drawTiles(now);
    this.drawPaths(now);
    this.drawTrackers(now);
  }

  /** One finished picture with every part marked, for people who prefer no motion. */
  drawStill() {
    this.changedAt = -MORPH_MS;
    this.trackers = [];
    this.nextTracker = 0;
    this.nextFlash = Infinity;
    for (let i = 0; i < 6; i += 1) this.draw(i * 500);
  }

  private drawPoints(now: number) {
    const { context, delay, swirl } = this;
    const a = this.loose ?? this.shapes[this.from];
    const b = this.shapes[this.to];
    const progress = clamp((now - this.changedAt) / MORPH_MS);
    const cell = this.box.width / MAP.width;
    context.fillStyle = "#fff";
    LEVELS.forEach(([alpha, size], level) => {
      context.globalAlpha = alpha;
      const dot = Math.max(1, cell * size);
      for (const i of b.levels[level]) {
        const t = progress === 1 ? 1 : ease(clamp(progress * 1.5 - delay[i] * 0.5));
        const loose = Math.sin(t * Math.PI) * 0.07;
        const x = a.x[i] + (b.x[i] - a.x[i]) * t + Math.cos(swirl[i]) * loose;
        const y = a.y[i] + (b.y[i] - a.y[i]) * t + Math.sin(swirl[i]) * loose;
        const spot = this.place(x, y, now);
        context.fillRect(spot.x, spot.y, dot, dot);
      }
    });
    context.globalAlpha = 1;
  }

  private updateTrackers(now: number) {
    if (now < this.nextTracker) return;
    const { parts } = GARMENTS[this.to];
    const shape = this.shapes[this.to];
    const named = this.trackers.filter((tracker) => tracker.name);
    const part = parts.find(([name]) => !named.some((tracker) => tracker.name === name));
    if (part) {
      this.trackers.push({ name: part[0], x: part[1], y: part[2], size: 46, born: now });
    }
    const i = Math.floor(Math.random() * POINTS);
    this.trackers.push({
      x: shape.x[i],
      y: shape.y[i],
      size: 16 + Math.random() * 26,
      born: now,
    });
    const plain = this.trackers.filter((tracker) => !tracker.name);
    if (plain.length > 9) this.trackers.splice(this.trackers.indexOf(plain[0]), 1);
    this.nextTracker = now + 330;
  }

  private drawTiles(now: number) {
    const photo = this.photos.get(this.to);
    if (!photo || now - this.changedAt < MORPH_MS) return;
    const { context } = this;

    // Without a pointer, a few neighbouring tiles open by themselves now and then.
    if (now > this.nextFlash) {
      if (!this.pointer || now - this.pointer.at > 2500) {
        let column = 1 + Math.floor(Math.random() * (TILES - 2));
        let row = 1 + Math.floor(Math.random() * (TILES - 1));
        for (let i = 0; i < 5; i += 1) {
          this.openTile(column, row, now + 900 + i * 110);
          if (Math.random() > 0.5) column += Math.random() > 0.5 ? 1 : -1;
          else row += Math.random() > 0.5 ? 1 : -1;
        }
      }
      this.nextFlash = now + 2300;
    }

    const size = this.box.width / TILES;
    const source = photo.width / TILES;
    this.tiles.forEach((tile, key) => {
      if (tile.until < now) {
        this.tiles.delete(key);
        return;
      }
      const x = this.box.x + tile.column * size;
      const y = this.box.y + tile.row * size;
      context.globalAlpha = clamp((now - tile.born) / 130) * clamp((tile.until - now) / 280);
      context.drawImage(
        photo,
        tile.column * source,
        tile.row * source,
        source,
        source,
        x,
        y,
        size + 0.5,
        size + 0.5,
      );
    });
    context.globalAlpha = 1;
  }

  /** What goes in: the merchant's photo and the shopper's measurements. */
  private inputs() {
    if (!this.options.inputs || this.width <= 1100) return [];
    return [
      { x: this.width * 0.13, y: this.height * 0.27, name: "Your product photo" },
      { x: this.width * 0.87, y: this.height * 0.7, name: "Your shopper’s measurements" },
    ];
  }

  private drawPaths(now: number) {
    const { context } = this;
    const spots = this.trackers.map((tracker) => this.place(tracker.x, tracker.y, now));
    context.strokeStyle = "rgb(255 255 255 / 75%)";
    context.lineWidth = 1;
    context.setLineDash([5, 5]);
    context.lineDashOffset = -now * 0.022;
    const arc = (a: Spot, b: Spot, bend: number) => {
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.quadraticCurveTo((a.x + b.x) / 2 - dy * bend, (a.y + b.y) / 2 + dx * bend, b.x, b.y);
      context.stroke();
    };
    for (let i = 2; i < spots.length; i += 2) arc(spots[i - 2], spots[i], 0.26);
    // The photo reads the upper parts and the measurements the lower, clear of the headline.
    this.inputs().forEach((input, index) => {
      this.trackers.forEach((tracker, i) => {
        if (tracker.name && tracker.y > 0.5 === (index === 1))
          arc(input, spots[i], index ? 0.22 : -0.22);
      });
    });
    context.setLineDash([]);
  }

  private tag(text: string, x: number, y: number) {
    const { context } = this;
    const width = context.measureText(text).width + 12;
    context.fillStyle = "#fff";
    context.fillRect(x, y, width, 20);
    context.fillStyle = "#0562ef";
    context.fillText(text, x + 6, y + 14);
  }

  private drawTrackers(now: number) {
    const { context } = this;
    context.font = FONT;
    this.trackers.forEach((tracker) => {
      const { x, y } = this.place(tracker.x, tracker.y, now);
      const arrive = ease(clamp((now - tracker.born) / 420));
      const half = (tracker.size / 2) * (1.8 - 0.8 * arrive);
      const corner = half * 0.5;
      context.globalAlpha = arrive;
      context.strokeStyle = "#fff";
      context.beginPath();
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        context.moveTo(x + sx * half, y + sy * (half - corner));
        context.lineTo(x + sx * half, y + sy * half);
        context.lineTo(x + sx * (half - corner), y + sy * half);
      }
      context.stroke();
      if (tracker.name) this.tag(tracker.name, x - half, y - half - 21);
    });
    context.globalAlpha = 1;
    this.drawInputs();
  }

  private drawInputs() {
    const { context } = this;
    const [product, shopper] = this.inputs();
    if (!product || !shopper) return;
    const photo = this.photos.get(this.to) ?? this.photos.get(this.from);
    if (photo) context.drawImage(photo, product.x - 44, product.y - 55, 88, 110);
    const left = shopper.x - 80;
    this.tag(product.name, product.x - 44, product.y - 76);
    this.tag(shopper.name, left, shopper.y - 21);
    context.fillStyle = "#fff";
    MEASUREMENTS.forEach(([name, value], i) => {
      context.fillText(name, left, shopper.y + 19 + i * 19);
      context.fillText(value, left + 70, shopper.y + 19 + i * 19);
    });
  }
}
