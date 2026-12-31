import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/** Baked by media-source/drape/bake.mjs. Units are centimetres. */
type DrapeLayout = {
  scale: number;
  frames: number;
  outlines: [start: number, count: number][];
  layout: Record<string, [offset: number, length: number]>;
};

export type DrapeData = {
  body: { position: Float32Array; normal: Float32Array; index: Uint16Array };
  uv: Float32Array;
  panel: Uint8Array;
  trim: Float32Array;
  index: Uint16Array;
  outlines: DrapeLayout["outlines"];
  /** Vertices that share a stitch, as [vertex, representative] pairs. */
  welds: Uint16Array;
  frames: Float32Array[];
  sizes: Record<"S" | "M" | "L", Float32Array>;
};

export type DrapeSize = keyof DrapeData["sizes"];

let request: Promise<DrapeData> | undefined;

export function loadDrape(): Promise<DrapeData> {
  request ??= Promise.all([
    fetch("/mirra/drape/tee.json").then((response) => response.json() as Promise<DrapeLayout>),
    fetch("/mirra/drape/tee.bin").then((response) => response.arrayBuffer()),
  ])
    .then(([meta, buffer]) => decode(meta, buffer))
    .catch((error: unknown) => {
      request = undefined;
      throw error;
    });
  return request;
}

function decode(meta: DrapeLayout, buffer: ArrayBuffer): DrapeData {
  const u16 = (name: string) => new Uint16Array(buffer, ...meta.layout[name]);
  const u8 = (name: string) => new Uint8Array(buffer, ...meta.layout[name]);
  const lengths = (name: string) =>
    Float32Array.from(new Int16Array(buffer, ...meta.layout[name]), (v) => v / meta.scale);

  const panel = u8("panel");
  const all = lengths("frames");
  const size = panel.length * 3;
  const frames = Array.from({ length: meta.frames }, (_, i) =>
    all.subarray(i * size, (i + 1) * size),
  );

  // Several panels can meet at one point, so stitches are merged into groups.
  const parent = Uint16Array.from(panel, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i];
    return i;
  };
  const stitches = u16("stitches");
  for (let i = 0; i < stitches.length; i += 2) parent[root(stitches[i])] = root(stitches[i + 1]);
  const welds: number[] = [];
  new Set(stitches).forEach((vertex) => {
    const target = root(vertex);
    if (target !== vertex) welds.push(vertex, target);
  });

  return {
    body: {
      position: lengths("bodyPosition"),
      normal: Float32Array.from(new Int8Array(buffer, ...meta.layout.bodyNormal), (v) => v / 127),
      index: u16("bodyIndex"),
    },
    uv: lengths("uv"),
    panel,
    trim: Float32Array.from(u8("trim"), (v) => v / 10),
    index: u16("index"),
    outlines: meta.outlines,
    welds: Uint16Array.from(welds),
    frames,
    sizes: { S: lengths("sizeS"), M: frames[frames.length - 1], L: lengths("sizeL") },
  };
}

/** Fine vertical ribs of a cotton jersey, as a tangent space normal map. */
function jerseyNormals() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(size, size);
  const height = (x: number, y: number) => {
    const wale = Math.sin((x / size) * Math.PI * 4);
    const loop = Math.sin((y / size) * Math.PI * 4 + Math.abs(wale) * 2.4);
    return wale * wale * 0.7 + loop * 0.3;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4;
      image.data[i] = 128 + (height(x - 1, y) - height(x + 1, y)) * 150;
      image.data[i + 1] = 128 + (height(x, y - 1) - height(x, y + 1)) * 150;
      image.data[i + 2] = 255;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(1.6, 1.6);
  texture.anisotropy = 8;
  return texture;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};
const range = (value: number, from: number, to: number) => clamp((value - from) / (to - from));

/** Where each panel lies on the cutting sheet: x, y of its top left corner. */
const SHEET: readonly [number, number][] = [
  [-60, 160],
  [2, 160],
  [6.5, 83],
  [-55.5, 83],
];

export type DrapeView = {
  /** Horizontal shift of the subject, as a fraction of the canvas width. */
  shiftX?: number;
  shiftY?: number;
  /** Height of the view in centimetres at the body. */
  height: number;
  centerY: number;
};

export class DrapeScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(20, 1, 10, 1200);
  private readonly turn = new Group();
  private readonly cloth: Mesh<BufferGeometry, MeshPhysicalMaterial>;
  private readonly body: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly outline: LineSegments<BufferGeometry, LineBasicMaterial>;
  private readonly position: BufferAttribute;
  private readonly normal: BufferAttribute;
  private readonly sheet: Float32Array;
  private readonly disposables: { dispose: () => void }[] = [];
  private readonly bodyUniforms = {
    uLines: { value: 0 },
    uScan: { value: 400 },
    uLineColor: { value: new Color("#ffffff") },
    uScanColor: { value: new Color("#ffffff") },
    uAlpha: { value: 1 },
  };
  private readonly clothUniforms = { uFill: { value: 1 } };
  private view: DrapeView = { height: 100, centerY: 112 };

  constructor(
    canvas: HTMLCanvasElement,
    private readonly data: DrapeData,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const environment = pmrem.fromScene(room, 0.04);
    this.scene.environment = environment.texture;
    this.scene.environmentIntensity = 0.26;
    this.scene.environmentRotation.set(0, 0.6, 0);
    pmrem.dispose();
    room.dispose();
    this.disposables.push(environment);

    const key = new DirectionalLight("#fff8f1", 2.3);
    key.position.set(-120, 260, 190);
    key.target.position.set(0, 115, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, {
      left: -75,
      right: 75,
      top: 75,
      bottom: -75,
      near: 50,
      far: 600,
    });
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.5;
    key.shadow.radius = 5;
    const rim = new DirectionalLight("#e6edff", 1.6);
    rim.position.set(170, 190, -170);
    rim.target.position.set(0, 115, 0);
    this.scene.add(key, key.target, rim, rim.target, new AmbientLight("#ffffff", 0.12), this.turn);

    const { body } = data;
    const bodyGeometry = new BufferGeometry();
    bodyGeometry.setAttribute("position", new BufferAttribute(body.position, 3));
    bodyGeometry.setAttribute("normal", new BufferAttribute(body.normal, 3));
    // The hands are faded out completely, so they must not cast shadows either.
    const drawn: number[] = [];
    for (let t = 0; t < body.index.length; t += 3) {
      if (Math.abs(body.position[body.index[t] * 3]) < 49)
        drawn.push(...body.index.slice(t, t + 3));
    }
    bodyGeometry.setIndex(drawn);
    this.body = new Mesh(bodyGeometry, this.createBodyMaterial());
    this.body.castShadow = true;
    this.body.receiveShadow = true;

    const clothGeometry = new BufferGeometry();
    this.position = new BufferAttribute(data.sizes.M.slice(), 3);
    this.normal = new BufferAttribute(new Float32Array(data.sizes.M.length), 3);
    clothGeometry.setAttribute("position", this.position);
    clothGeometry.setAttribute("normal", this.normal);
    clothGeometry.setAttribute("uv", new BufferAttribute(data.uv, 2));
    clothGeometry.setAttribute("trim", new BufferAttribute(data.trim, 2));
    clothGeometry.setIndex(new BufferAttribute(data.index, 1));
    this.cloth = new Mesh(clothGeometry, this.createClothMaterial());
    this.cloth.castShadow = true;
    this.cloth.receiveShadow = true;
    this.cloth.frustumCulled = false;

    const outlineIndex = data.outlines.flatMap(([start, count]) =>
      Array.from({ length: count }, (_, i) => [start + i, start + ((i + 1) % count)]).flat(),
    );
    const outlineGeometry = new BufferGeometry();
    outlineGeometry.setAttribute("position", this.position);
    outlineGeometry.setIndex(outlineIndex);
    this.outline = new LineSegments(
      outlineGeometry,
      new LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0 }),
    );
    this.outline.frustumCulled = false;
    this.disposables.push(
      bodyGeometry,
      clothGeometry,
      outlineGeometry,
      this.outline.material,
      this.body.material,
      this.cloth.material,
    );
    this.turn.add(this.body, this.cloth, this.outline);

    this.sheet = new Float32Array(data.panel.length * 3);
    data.panel.forEach((panel, i) => {
      const [x, y] = SHEET[panel];
      this.sheet[i * 3] = x + data.uv[i * 2];
      this.sheet[i * 3 + 1] = y - data.uv[i * 2 + 1];
      this.sheet[i * 3 + 2] = 30;
    });
    this.updateNormals(1);
    this.setBodyInFront(true);
  }

  /** The faded forearms have to blend over the finished shirt, so they are drawn last. */
  private setBodyInFront(front: boolean) {
    this.body.renderOrder = front ? 2 : 0;
    this.cloth.renderOrder = 1;
    this.outline.renderOrder = 1;
  }

  private createBodyMaterial() {
    const material = new MeshStandardMaterial({
      color: "#a9aaa9",
      roughness: 0.62,
      transparent: true,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.bodyUniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vBody;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBody = position;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vBody;
          uniform float uLines;
          uniform float uScan;
          uniform float uAlpha;
          uniform vec3 uLineColor;
          uniform vec3 uScanColor;`,
        )
        .replace(
          "#include <dithering_fragment>",
          `#include <dithering_fragment>
          float slice = vBody.y / 1.5;
          float w = fwidth(slice);
          float line = 1.0 - smoothstep(0.0, 1.0, abs(fract(slice - 0.5) - 0.5) / max(w, 1e-4) - 0.35);
          line *= 1.0 - smoothstep(0.35, 0.75, w);
          float facing = clamp(vNormal.z, 0.0, 1.0);
          vec3 contour = uLineColor * mix(0.95, 0.42, facing);
          float edge = 1.0 - smoothstep(0.0, 2.2, abs(vBody.y - uScan));
          float scanned = 1.0 - smoothstep(-0.2, 0.2, vBody.y - uScan);
          float reach = 1.0 - smoothstep(38.0, 50.0, abs(vBody.x));
          float hips = smoothstep(68.0, 82.0, vBody.y);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(contour, uScanColor, edge), uLines);
          gl_FragColor.a = mix(1.0, max(line * 0.95, edge * 0.8), uLines) * scanned * reach * hips * uAlpha;`,
        );
    };
    return material;
  }

  private createClothMaterial() {
    const jersey = jerseyNormals();
    if (jersey) this.disposables.push(jersey);
    const material = new MeshPhysicalMaterial({
      color: "#1b1c1d",
      roughness: 0.92,
      sheen: 0.55,
      sheenRoughness: 0.55,
      sheenColor: new Color("#ffffff"),
      side: DoubleSide,
      normalMap: jersey,
      normalScale: new Vector2(0.22, 0.22),
      transparent: true,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.clothUniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nattribute vec2 trim;\nvarying vec2 vTrim;\nvarying vec2 vCloth;",
        )
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTrim = trim;\nvCloth = uv;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec2 vTrim;\nvarying vec2 vCloth;\nuniform float uFill;",
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          // Neck rib, its seam, and the twin needle row above each hem.
          float px = fwidth(vTrim.x) * 0.7;
          float rib = 1.0 - smoothstep(2.0 - px, 2.0 + px, vTrim.x);
          float seam = 1.0 - smoothstep(0.05, 0.05 + px * 1.6, abs(vTrim.x - 2.0));
          float hx = fwidth(vTrim.y) * 0.7;
          float hem = 1.0 - smoothstep(0.03, 0.03 + hx * 1.6, abs(vTrim.y - 2.0));
          diffuseColor.rgb *= 1.0 - 0.45 * max(seam, hem * 0.7) - rib * 0.06;
          if (!gl_FrontFacing) diffuseColor.rgb *= 0.55;
          diffuseColor.a *= uFill;`,
        );
    };
    return material;
  }

  setColor(value: string) {
    const target = this.cloth.material.color;
    target.set(value);
    const light = target.getHSL({ h: 0, s: 0, l: 0 }).l;
    this.cloth.material.sheen = light > 0.5 ? 0.05 : 0.22;
    this.cloth.material.sheenColor.set(value).lerp(new Color("#ffffff"), 0.35);
  }

  /** Colour of the measuring lines and of the pattern outlines. */
  setLineColor(value: string) {
    this.bodyUniforms.uScanColor.value.set(value);
    this.bodyUniforms.uLineColor.value.set(value).lerp(new Color("#ffffff"), 0.45);
    this.outline.material.color.set(value);
  }

  setView(view: DrapeView) {
    this.view = view;
    this.frame();
  }

  setTurn(radians: number, tilt = 0) {
    this.turn.rotation.set(tilt, radians, 0);
    this.turn.position.set(0, 112 * (1 - Math.cos(tilt)), -112 * Math.sin(tilt));
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.frame();
  }

  private frame() {
    const { height, centerY, shiftX = 0, shiftY = 0 } = this.view;
    const distance = height / 2 / Math.tan((this.camera.fov * Math.PI) / 360);
    this.camera.position.set(0, centerY + 3, distance);
    this.camera.lookAt(0, centerY, 0);
    this.camera.updateProjectionMatrix();
    // Shift the picture, not the subject, so perspective stays the same.
    this.camera.projectionMatrix.elements[8] = -shiftX * 2;
    this.camera.projectionMatrix.elements[9] = -shiftY * 2;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
  }

  /** Blend of the three simulated sizes on the same body. */
  setSizes(weights: Record<DrapeSize, number>) {
    const { S, M, L } = this.data.sizes;
    const out = this.position.array;
    for (let i = 0; i < out.length; i += 1) {
      out[i] = S[i] * weights.S + M[i] * weights.M + L[i] * weights.L;
    }
    this.position.needsUpdate = true;
    this.updateNormals(1);
  }

  /** 0 to 1: scan the body, cut the panels, bring them round, sew and drape. */
  setStory(progress: number) {
    const { frames, panel } = this.data;
    const out = this.position.array;
    const arranged = frames[0];
    const sim = range(progress, 0.62, 0.97);

    if (sim > 0) {
      const at = sim * (frames.length - 1);
      const from = Math.min(frames.length - 2, Math.floor(at));
      const mix = at - from;
      const [a, b] = [frames[from], frames[from + 1]];
      for (let i = 0; i < out.length; i += 1) out[i] = a[i] + (b[i] - a[i]) * mix;
    } else {
      const moves = [0, 1, 2, 3].map((p) =>
        smooth(range(progress, 0.44 + p * 0.02, 0.58 + p * 0.012)),
      );
      for (let i = 0; i < panel.length; i += 1) {
        const t = moves[panel[i]];
        // The back swings behind the body instead of passing through it.
        const swing = Math.sin(t * Math.PI) * (panel[i] === 1 ? 34 : 6);
        for (let c = 0; c < 3; c += 1) {
          const k = i * 3 + c;
          out[k] = this.sheet[k] + (arranged[k] - this.sheet[k]) * t;
        }
        out[i * 3] += swing;
      }
    }
    this.position.needsUpdate = true;
    this.updateNormals(smooth(range(sim, 0.12, 0.3)));

    const drawn = smooth(range(progress, 0.24, 0.33));
    const fill = smooth(range(progress, 0.44, 0.6));
    const visible = drawn > 0.001;
    this.cloth.visible = visible;
    this.clothUniforms.uFill.value = 0.1 * drawn + 0.9 * fill;
    this.cloth.castShadow = fill > 0.6;
    this.cloth.material.depthWrite = fill > 0.5;
    this.setBodyInFront(fill === 1);
    this.outline.visible = visible && fill < 1;
    this.outline.material.opacity = drawn * (1 - fill);
    this.bodyUniforms.uScan.value = 64 + smooth(range(progress, 0, 0.2)) * 112;
    this.bodyUniforms.uAlpha.value = 1 - 0.9 * drawn * (1 - smooth(range(progress, 0.44, 0.56)));
    this.bodyUniforms.uLines.value = 1 - smooth(range(progress, 0.5, 0.66));
  }

  private updateNormals(welded: number) {
    const { index, welds } = this.data;
    const p = this.position.array;
    const n = this.normal.array;
    n.fill(0);
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
      const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
      const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
      const x = uy * vz - uz * vy;
      const y = uz * vx - ux * vz;
      const z = ux * vy - uy * vx;
      for (const i of [a, b, c]) {
        n[i] += x;
        n[i + 1] += y;
        n[i + 2] += z;
      }
    }
    if (welded > 0) {
      const share = welded * 0.92;
      const sums = new Map<number, [number, number, number]>();
      const sumFor = (root: number) => {
        let sum = sums.get(root);
        if (!sum) {
          sum = [n[root * 3], n[root * 3 + 1], n[root * 3 + 2]];
          sums.set(root, sum);
        }
        return sum;
      };
      for (let i = 0; i < welds.length; i += 2) {
        const sum = sumFor(welds[i + 1]);
        for (let c = 0; c < 3; c += 1) sum[c] += n[welds[i] * 3 + c];
      }
      const apply = (vertex: number, root: number) => {
        const sum = sumFor(root);
        for (let c = 0; c < 3; c += 1) {
          n[vertex * 3 + c] += (sum[c] - n[vertex * 3 + c]) * share;
        }
      };
      for (let i = 0; i < welds.length; i += 2) apply(welds[i], welds[i + 1]);
      sums.forEach((_, root) => apply(root, root));
    }
    for (let i = 0; i < n.length; i += 3) {
      const length = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      n[i] /= length;
      n[i + 1] /= length;
      n[i + 2] /= length;
    }
    this.normal.needsUpdate = true;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposables.forEach((item) => item.dispose());
    this.renderer.dispose();
  }
}
