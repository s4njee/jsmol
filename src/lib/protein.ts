/*
 * protein.ts — the imperative Three.js scene for the protein viewer.
 *
 * Owns the renderer, camera, orbit controls, lighting, post-fx composer and
 * the rAF loop (all mirroring the A* design reference's scene setup), plus
 * the representation/color rebuild, residue-level ray picking and the
 * DOM-projected hover label. The Solid store talks to this class through
 * ViewerCallbacks; the class talks to the store through the same callbacks.
 */
import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { SVGRenderer } from 'three/examples/jsm/renderers/SVGRenderer.js';
import { FxComposer } from './postfx.js';
import { EffectComposer, EffectPass, RenderPass, SMAAEffect } from 'postprocessing';
import { buildCartoon } from './cartoon.js';
import { basePairsFor, buildNucleic, type BasePair, type NucleicStyle } from './nucleic.js';
import { computeBonds, buildBondMesh } from './bonds.js';
import { buildContourMesh } from './density.js';
import { buildSurface } from './surface.js';
import type { SurfaceMesh } from './surface.js';
import type { DensityMap } from './map.js';
import type { BondPair } from './bonds.js';
import { baseColor, elementColor, elementRadius, residueColor, residueBFactor } from './colors.js';
import type { ColorCtx } from './colors.js';
import type { Atom, Protein, Residue } from './pdb.js';
import type { ColorMode, ExportOptions, FigureConfig, FxRow, HueMode, Representation, SolvationReadout, SurfaceInfo } from './types.js';
import { setPngDpi } from './export.js';
import { SolvationSim } from './solvation/sim.js';

export interface SolvationViewConfig {
  showSim: boolean;
  count: number;
  temp: number;
  showWaters: boolean;
  waterScale: number;
}

export interface ViewerCallbacks {
  onPick?: (res: Residue | null) => void;
  onHover?: (res: Residue | null) => void;
  onFx?: (rows: FxRow[]) => void;
  onStatus?: (text: string, color: string) => void;
  onHue?: (mode: HueMode) => void;
  onSolvation?: (readout: SolvationReadout | null) => void;
  /** Fires once per surface build with the grid it actually resolved (backlog3 1.7). */
  onSurface?: (info: SurfaceInfo) => void;
}

/**
 * Whether the viewer should avoid unprompted animation. Figure mode turns the
 * effects off by choice; this turns the involuntary ones off for people who
 * have asked their system for less movement (backlog3 3.1, backlog 8.7).
 */
/** Relative luminance test, so the overlays can pick a readable palette. */
function isDarkColor(hex: string): boolean {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b < 0.45;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

const isWater = (a: Atom): boolean => a.resName === 'HOH' || a.resName === 'WAT' || a.resName === 'DOD';

const SS_NAME: Record<string, string> = { H: 'Helix', S: 'Strand', C: 'Coil' };

export class ProteinViewer {
  private host: HTMLElement;
  private cb: ViewerCallbacks;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  /** The camera currently rendering. Perspective normally, orthographic in
   *  figure mode — every molecular figure in every journal is orthographic,
   *  because perspective makes the far side of a barrel look smaller than the
   *  near side and readers take that as a claim about the structure. */
  private camera!: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private perspCamera!: THREE.PerspectiveCamera;
  private orthoCamera?: THREE.OrthographicCamera;
  private controls!: TrackballControls;
  private ro?: ResizeObserver;
  private fx?: FxComposer;

  private group: THREE.Group | null = null;
  private labelEl: HTMLDivElement | null = null;
  private scaleBar: HTMLDivElement | null = null;
  private axesCanvas: HTMLCanvasElement | null = null;

  // Surface-white hover highlight: instead of an overlay sphere, the hovered /
  // selected residue's own rendered surface turns white. Cartoon & backbone
  // recolor per-vertex (via the cartoon `residueId` attribute); spheres and
  // ball-stick recolor the atom-mesh instance colors. These hold the live
  // color buffers plus a pristine copy of the base colors to restore.
  private colorAttrs: THREE.BufferAttribute[] = [];
  private baseColors: Float32Array[] = [];
  private resIdAttrs: THREE.BufferAttribute[] = [];
  private atomColor: THREE.InstancedBufferAttribute | null = null;
  private atomBaseColors: Float32Array | null = null;
  private atomResIds: Int32Array | null = null;

  /** Ball-and-stick bonds depend only on coordinates — computed once per structure. */
  private cachedBonds: { forProtein: Protein | null; atoms: Atom[]; pairs: BondPair[] } | null = null;

  /**
   * The surface mesh depends only on coordinates too, and marching it costs
   * far more than any other representation — so it survives colour-scheme
   * changes, which only rewrite the vertex colours (backlog 3.4).
   */
  private cachedSurface: { forProtein: Protein | null; atoms: Atom[]; mesh: SurfaceMesh } | null = null;

  /** Per-structure B-factor range for the 'bfactor' colour scheme. */
  private bMin = 0;
  private bMax = 100;

  /** Electron-density overlays (backlog2 2.1). */
  private densityMaps: DensityMap[] | null = null;
  private densityCfg = { show: false, index: 0, levelSigma: 1 };
  private densityMesh: THREE.Mesh | null = null;

  private protein: Protein | null = null;
  private representation: Representation = 'backbone';
  private nucleicStyle: NucleicStyle = 'ladder';
  private showBasePairs = false;
  private colorMode: ColorMode = 'ss';

  private residues: Residue[] = [];
  private hetAtoms: Atom[] = [];
  /** Crystallographic waters (HOH/WAT/DOD), for the static water overlay. */
  private waterAtoms: Atom[] = [];
  private atomToResidue = new Map<Atom, Residue>();

  /** Explicit-water simulation (physics worker + forcefield). */
  private solvation?: SolvationSim;
  private solCfg: SolvationViewConfig = { showSim: false, count: 1200, temp: 300, showWaters: false, waterScale: 1 };
  private staticWaterGroup: THREE.Group | null = null;
  private resIndex = new Map<Residue, number>();
  private chainIndexOf = new Map<string, number>();

  private pickCenter = new Float32Array(0);
  private pickRadius = new Float32Array(0);

  private dummy = new THREE.Object3D();
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2(-2, -2);
  private pointerActive = false;
  private dragging = false;

  private hoverRes: Residue | null = null;
  private selRes: Residue | null = null;

  /** Figure mode (backlog3 3.1). Off is the app's normal, effects-on look. */
  private figure: FigureConfig = { on: false, background: '#ffffff' };
  /** Framing radius of the current structure, so fog can be retuned on a background change. */
  private lastRadius = 0;
  private lights!: {
    ambient: THREE.AmbientLight;
    key: THREE.DirectionalLight;
    fill: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
    sky: THREE.HemisphereLight;
  };
  /** The plain render path used in figure mode: render + optional AO, nothing else. */
  private figureComposer?: EffectComposer;

  private alive = true;
  private raf = 0;
  private last = 0;
  private hoverFrame = 0;

  constructor(host: HTMLElement, callbacks?: ViewerCallbacks) {
    // Dev-only handle. The viewer is created imperatively from Canvas and is
    // otherwise unreachable from the console, which makes anything involving
    // the render graph painful to diagnose in a running page.
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__viewer = this;
    this.host = host;
    this.cb = callbacks ?? {};
    this.initScene();
  }

  /* ------------------------------------------------------------ lifecycle */

  load(protein: Protein): void {
    this.protein = protein;
    this.residues = [];
    this.atomToResidue = new Map();
    this.resIndex = new Map();
    this.chainIndexOf = new Map();
    for (const chain of protein.chains) {
      if (!this.chainIndexOf.has(chain.id)) this.chainIndexOf.set(chain.id, this.chainIndexOf.size);
      for (const res of chain.residues) {
        this.resIndex.set(res, this.residues.length);
        this.residues.push(res);
        for (const a of res.atoms) this.atomToResidue.set(a, res);
      }
    }
    this.hetAtoms = protein.hetAtoms.filter((a) => !isWater(a));
    this.waterAtoms = protein.hetAtoms.filter(isWater);
    this.cachedBonds = null;
    this.cachedSurface = null;
    let bMin = Infinity;
    let bMax = -Infinity;
    for (const res of this.residues) {
      const b = residueBFactor(res);
      if (b < bMin) bMin = b;
      if (b > bMax) bMax = b;
    }
    this.bMin = Number.isFinite(bMin) ? bMin : 0;
    this.bMax = Number.isFinite(bMax) ? bMax : 100;
    this.hoverRes = null;
    this.selRes = null;
    // A new structure has no density overlay until its maps are fetched.
    this.densityMaps = null;
    this.rebuildDensity();
    this.buildPickSpheres();
    this.framed = false;
    this.rebuild();
    this.rebuildStaticWaters();
    this.ensureSolvation();
    this.solvation?.setProtein(protein);
    // The load glitch is part of the demo aesthetic; in figure mode nothing
    // should fire unprompted, and prefers-reduced-motion says the same thing.
    if (!this.figure.on && !prefersReducedMotion()) this.fx?.triggerGlitch();
    this.cb.onFx?.(this.getFxRows());
  }

  /**
   * Solvation overlay + simulation config. The static crystallographic-water
   * overlay rebuilds immediately; the sim keeps its own enabled/count/temp
   * state and only rebuilds when its inputs actually change.
   */
  applySolvation(cfg: SolvationViewConfig): void {
    this.solCfg = { ...this.solCfg, ...cfg };
    this.rebuildStaticWaters();
    const sim = this.solvation;
    if (!sim) return;
    sim.setCount(cfg.count);
    sim.setTemp(cfg.temp);
    sim.setEnabled(cfg.showSim);
  }

  private ensureSolvation(): void {
    if (this.solvation) return;
    this.solvation = new SolvationSim(this.scene, {
      onReadout: (r) => this.cb.onSolvation?.(r),
      // Reframe once the box is known so the whole solvent is in view.
      onBuilt: () => {
        this.framed = false;
        this.frameCamera();
      },
      onError: (message) => this.cb.onStatus?.(`Solvation — ${message}`, '#e0603c'),
    });
  }

  /** Crystallographic waters as a translucent instanced cloud (scene-level, so
   *  it survives representation / color-scheme rebuilds like the density map). */
  private rebuildStaticWaters(): void {
    if (this.staticWaterGroup) {
      this.scene.remove(this.staticWaterGroup);
      this.disposeGroup(this.staticWaterGroup);
      this.staticWaterGroup = null;
    }
    const atoms = this.waterAtoms;
    if (!this.solCfg.showWaters || !atoms.length) return;

    const group = new THREE.Group();
    const mesh = this.sphereInstances(atoms, () => '#76ecff', this.solCfg.waterScale);
    mesh.name = 'waters';
    const mat = mesh.material as THREE.MeshStandardMaterial;
    mat.transparent = true;
    mat.opacity = 0.5;
    mat.depthWrite = false;
    mat.emissive = new THREE.Color(0x76ecff);
    mat.emissiveIntensity = 0.35;
    group.add(mesh);
    this.scene.add(group);
    this.staticWaterGroup = group;
  }

  setRepresentation(rep: Representation): void {
    if (rep === this.representation) return;
    this.representation = rep;
    this.rebuild();
  }

  /** Change base rendering in nucleic-aware ribbon modes without reloading. */
  setNucleicStyle(style: NucleicStyle): void {
    if (style === this.nucleicStyle) return;
    this.nucleicStyle = style;
    this.rebuild();
  }

  /**
   * Base pairs for the loaded structure. Detection is shared with the header's
   * stat and only asked for when the rungs are actually drawn, so switching
   * representations or colour schemes never re-runs it.
   */
  private basePairs(): BasePair[] {
    return this.protein ? basePairsFor(this.protein) : [];
  }

  setShowBasePairs(show: boolean): void {
    if (show === this.showBasePairs) return;
    this.showBasePairs = show;
    this.rebuild();
  }

  setColorMode(mode: ColorMode): void {
    if (mode === this.colorMode) return;
    this.colorMode = mode;
    this.rebuild();
  }

  getFxRows(): FxRow[] {
    const on = (n: string) => !!(this.fx && this.fx.isEnabled(n));
    return [
      { key: '4', name: 'Scanlines', on: on('scanline') || on('barrel') },
      { key: 'z', name: 'Databend', on: on('databend') },
      { key: 'x', name: 'X-ray', on: on('xray') },
      { key: 'c', name: 'Chromatic aberration', on: on('chromatic') },
      { key: 'v', name: 'Hue cycle', on: on('hueSat') },
      { key: 'b', name: 'Pixel mosaic', on: on('pixel') },
      { key: 'n', name: 'Thermal vision', on: on('thermal') },
    ];
  }

  /** Start/Stop the hue cycle (Stop saves the current color). */
  toggleHue(): void {
    if (!this.fx) return;
    this.cb.onStatus?.(this.fx.toggleHue(), '#b6a692');
    this.cb.onFx?.(this.getFxRows());
    this.cb.onHue?.(this.fx.getHueMode());
  }

  /**
   * Select a residue programmatically (sequence strip click): pin the white
   * surface highlight and push the selection to the info panel, same as a 3D
   * click.
   */
  selectResidue(res: Residue | null): void {
    this.selRes = res;
    this.cb.onPick?.(res);
    this.applySurfaceWhite();
  }

  /** Apply the fetched density maps + contour settings; rebuilds the overlay. */
  applyDensity(maps: DensityMap[] | null, cfg: { show: boolean; index: number; levelSigma: number }): void {
    this.densityMaps = maps;
    this.densityCfg = { ...this.densityCfg, ...cfg };
    this.rebuildDensity();
  }

  private rebuildDensity(): void {
    if (this.densityMesh) {
      this.scene.remove(this.densityMesh);
      (this.densityMesh.geometry as THREE.BufferGeometry).dispose();
      (this.densityMesh.material as THREE.Material).dispose();
      this.densityMesh = null;
    }
    const maps = this.densityMaps;
    if (!maps || !maps.length || !this.densityCfg.show) return;
    const map = maps[this.densityCfg.index] ?? maps[0];
    const level = this.densityCfg.levelSigma;
    const mesh =
      map.name === 'Fo-Fc'
        ? buildContourMesh(map, level, level >= 0 ? 0x5fd35f : 0xe0603c)
        : buildContourMesh(map, level, 0x4a9bff);
    this.scene.add(mesh);
    this.densityMesh = mesh;
  }

  /** Reset the hue cycle and any saved color back to normal. */
  restartHue(): void {
    if (!this.fx) return;
    this.cb.onStatus?.(this.fx.restartHue(), '#b6a692');
    this.cb.onFx?.(this.getFxRows());
    this.cb.onHue?.(this.fx.getHueMode());
  }

  /**
   * Deterministic export at print resolution (backlog3 3.4).
   * Renders off the animation loop at target pixel dimensions and target DPI,
   * injecting the PNG `pHYs` physical resolution chunk.
   */
  async exportImage(options: ExportOptions): Promise<Blob> {
    const { width: targetW, height: targetH, dpi, transparent = false } = options;

    const savedPixelRatio = this.renderer.getPixelRatio();
    const savedBg = this.scene.background;

    const targetAspect = targetW / targetH;

    if (transparent) {
      this.scene.background = null;
    }

    if (this.camera instanceof THREE.OrthographicCamera) {
      const halfH = (this.camera.top - this.camera.bottom) / 2;
      this.camera.left = -halfH * targetAspect;
      this.camera.right = halfH * targetAspect;
      this.camera.updateProjectionMatrix();
    } else {
      this.perspCamera.aspect = targetAspect;
      this.perspCamera.updateProjectionMatrix();
    }

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(targetW, targetH, false);

    if (this.figure.on && this.figureComposer) {
      this.figureComposer.setSize(targetW, targetH);
      this.figureComposer.render(0);
    } else if (!this.figure.on && this.fx) {
      this.fx.resize(targetW, targetH);
      this.fx.render(0);
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    const rawBlob = await new Promise<Blob>((resolve, reject) => {
      this.renderer.domElement.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to generate canvas blob'));
      }, 'image/png');
    });

    const rawArray = new Uint8Array(await rawBlob.arrayBuffer());
    const withDpi = setPngDpi(rawArray, dpi);
    const finalBlob = new Blob([withDpi.buffer as ArrayBuffer], { type: 'image/png' });

    const liveW = this.host.clientWidth || 800;
    const liveH = this.host.clientHeight || 600;
    this.scene.background = savedBg;
    this.renderer.setPixelRatio(savedPixelRatio);
    this.renderer.setSize(liveW, liveH, true);

    this.perspCamera.aspect = liveW / liveH;
    this.perspCamera.updateProjectionMatrix();
    this.resizeOrtho(liveW, liveH);

    if (this.figure.on && this.figureComposer) {
      this.figureComposer.setSize(liveW, liveH);
    } else if (this.fx) {
      this.fx.resize(liveW, liveH);
    }

    return finalBlob;
  }

  /**
   * Export the 3D scene as a scalable vector graphic (SVG) (backlog3 3.5).
   * Projects the current camera view (orthographic or perspective) to vector
   * polygons, lines, and vertex colors using SVGRenderer.
   */
  exportSvg(options?: { width?: number; height?: number }): string {
    const width = options?.width || this.host.clientWidth || 800;
    const height = options?.height || this.host.clientHeight || 600;

    const svgRenderer = new SVGRenderer();
    svgRenderer.setSize(width, height);
    svgRenderer.setPrecision(3);
    svgRenderer.setQuality('high');

    svgRenderer.render(this.scene, this.camera);

    const serializer = new XMLSerializer();
    let svgString = serializer.serializeToString(svgRenderer.domElement);
    if (!svgString.startsWith('<?xml')) {
      svgString = '<?xml version="1.0" encoding="UTF-8"?>\n' + svgString;
    }
    return svgString;
  }

  dispose(): void {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.keyHandler);
    this.ro?.disconnect();
    this.solvation?.dispose();
    this.solvation = undefined;
    this.disposeGroup(this.scene);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.host) this.host.removeChild(this.renderer.domElement);
    if (this.labelEl && this.labelEl.parentNode === this.host) this.host.removeChild(this.labelEl);
    this.host.innerHTML = '';
    this.scene.clear();
  }

  /* ------------------------------------------------------------- scene */

  private initScene(): void {
    const THREE_ = THREE;
    const host = this.host;

    const renderer = new THREE_.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth || 800, host.clientHeight || 600);
    // Color management (backlog3 3.7): deliberate sRGB color space and tone mapping
    renderer.outputColorSpace = THREE_.SRGBColorSpace;
    renderer.toneMapping = THREE_.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.domElement.style.display = 'block';
    host.appendChild(renderer.domElement);

    const scene = new THREE_.Scene();
    const bg = this.bgColor();
    scene.background = new THREE_.Color(bg);
    scene.fog = new THREE_.FogExp2(bg, 0.004);

    const camera = new THREE_.PerspectiveCamera(45, (host.clientWidth || 800) / (host.clientHeight || 600), 0.1, 1000);
    this.perspCamera = camera;

    // Two rigs, swapped by figure mode. The screen rig is lit for the dark
    // amber theme and leans on a warm rim light for separation; that same rim
    // light on white paper tints the underside of everything a dirty orange,
    // which is not something you want in a figure.
    const ambient = new THREE_.AmbientLight(0xffffff, 0.55);
    scene.add(ambient);
    const key = new THREE_.DirectionalLight(0xffffff, 1.1);
    key.position.set(6, 10, 8);
    scene.add(key);
    const fill = new THREE_.DirectionalLight(0xffffff, 0);
    fill.position.set(-6, -4, 8);
    scene.add(fill);
    const rim = new THREE_.DirectionalLight(0xffb870, 0.45);
    rim.position.set(-8, -4, -6);
    scene.add(rim);
    // Sky/ground light: brighter from above than below, which is the cue that
    // makes a curved surface read as curved. Off for the screen look.
    const sky = new THREE_.HemisphereLight(0xffffff, 0x7a7268, 0);
    scene.add(sky);
    this.lights = { ambient, key, fill, rim, sky };

    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.controls = this.makeControls(camera);

    // Hover label. (Hover emphasis recolors the residue's own surface to white
    // rather than drawing an overlay sphere — see applySurfaceWhite.)
    const label = document.createElement('div');
    label.className = 'hover-label';
    host.appendChild(label);
    this.labelEl = label;

    // Ångström scale bar (backlog2 5.4), updated each frame. Hidden until a
    // structure is loaded.
    const scaleBar = document.createElement('div');
    scaleBar.className = 'scale-bar';
    scaleBar.style.opacity = '0';
    scaleBar.innerHTML = '<div class="line"></div><span>—</span>';
    host.appendChild(scaleBar);
    this.scaleBar = scaleBar;

    // Axis orientation gizmo (top-right corner).
    const axesCanvas = document.createElement('canvas');
    axesCanvas.className = 'axes-gizmo';
    host.appendChild(axesCanvas);
    this.axesCanvas = axesCanvas;

    // Pointer interaction.
    renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    renderer.domElement.addEventListener('pointerleave', this.onPointerLeave);
    renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.keyHandler);

    this.ro = new ResizeObserver(() => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      // Unlike OrbitControls, a trackball caches the element's position and
      // size to map pointer movement onto the sphere — stale values make
      // rotation drift off-centre after any resize.
      this.controls?.handleResize();
      this.perspCamera.aspect = w / h;
      this.perspCamera.updateProjectionMatrix();
      this.resizeOrtho(w, h);
      if (this.fx) this.fx.resize(w, h);
      this.figureComposer?.setSize(w, h);
    });
    this.ro.observe(host);

    this.fx = new FxComposer(renderer, scene, camera, { bloomEnabled: true });

    this.last = performance.now();
    this.loop();
  }

  /* ------------------------------------------------- figure mode (3.1) */

  /**
   * Trackball rather than orbit.
   *
   * OrbitControls pins the camera's up vector to +Y, which is what gives it a
   * stable horizon — and what clamps vertical dragging to a half turn
   * (minPolarAngle 0 to maxPolarAngle PI). Horizontal dragging spins freely,
   * so the model appears to rotate 360 degrees one way and stop dead at 180 the
   * other. Raising those limits does not help: past the pole the up vector
   * inverts and the view flips.
   *
   * A trackball has no up vector to preserve, so rotation is unbounded in every
   * direction — which is how PyMOL and ChimeraX both behave, and what anyone
   * used to a molecular viewer expects. The axis gizmo in the corner is what
   * replaces the fixed horizon as the orientation cue.
   *
   * Controls bind to one camera for life, so swapping cameras means rebuilding
   * them; both the initial setup and every figure-mode toggle need exactly this.
   */
  private makeControls(camera: THREE.Camera): TrackballControls {
    // Constructed detached, then connected from the render loop once the canvas
    // is really in the page — see connectControls(). TrackballControls measures its element in the constructor
    // (getBoundingClientRect plus ownerDocument.documentElement), and Solid's
    // ref callback fires while the node still belongs to the inert template
    // document — which has no documentElement, so measuring there throws.
    // OrbitControls never measured anything up front, which is why this only
    // showed up on the swap. `domElement = null` is the library's own supported
    // way to defer: the constructor skips both connect() and handleResize().
    const controls = new TrackballControls(camera, null);
    controls.rotateSpeed = 2.2;
    controls.zoomSpeed = 1.0;
    controls.panSpeed = 0.6;
    // Inertia, so a flick keeps turning briefly instead of stopping dead. This
    // is the trackball equivalent of the orbit damping it replaces.
    controls.staticMoving = false;
    controls.dynamicDampingFactor = 0.15;
    controls.addEventListener('start', () => {
      this.dragging = true;
    });
    controls.addEventListener('end', () => {
      this.dragging = false;
    });
    return controls;
  }

  /**
   * Attach the trackball to the canvas once the canvas is actually in the page.
   *
   * Deferred because TrackballControls measures its element as it connects, and
   * Solid's ref callback fires while the node still belongs to the inert
   * template document — which has no documentElement, so measuring there throws
   * outright. Driven from the render loop rather than a one-shot callback so it
   * cannot be missed, and so a camera swap (which rebuilds the controls) picks
   * itself up on the very next frame.
   */
  private connectControls(): void {
    const c = this.controls;
    if (!c || c.domElement) return;
    const el = this.renderer.domElement;
    if (!el.isConnected || !el.ownerDocument.documentElement) return;
    c.connect(el);
    c.handleResize();
  }

  /** Half-height of the view at the orbit target, in world units. */
  private viewHalfHeight(): number {
    const dist = this.camera.position.distanceTo(this.controls.target);
    if (this.camera instanceof THREE.OrthographicCamera) {
      return (this.camera.top - this.camera.bottom) / 2 / this.camera.zoom;
    }
    return dist * Math.tan(((this.camera.fov / 2) * Math.PI) / 180);
  }

  /** Size the orthographic frustum so it shows the same field as the perspective one. */
  private fitOrthoTo(distance: number): void {
    const cam = this.orthoCamera;
    if (!cam) return;
    const halfH = distance * Math.tan(((this.perspCamera.fov / 2) * Math.PI) / 180);
    const aspect = (this.host.clientWidth || 800) / (this.host.clientHeight || 600);
    cam.top = halfH;
    cam.bottom = -halfH;
    cam.left = -halfH * aspect;
    cam.right = halfH * aspect;
    cam.updateProjectionMatrix();
  }

  private resizeOrtho(w: number, h: number): void {
    const cam = this.orthoCamera;
    if (!cam) return;
    const halfH = (cam.top - cam.bottom) / 2;
    cam.left = -halfH * (w / h);
    cam.right = halfH * (w / h);
    cam.updateProjectionMatrix();
  }

  /**
   * Fog doubles as the depth cue. On the dark background it reads as haze; on a
   * light figure background the same density washes the far side out to paper
   * white, so figure mode uses a much gentler value.
   */
  private fogDensityFor(radius: number): number {
    return this.figure.on ? 1 / (radius * 60) : 1 / (radius * 16);
  }

  /** Apply a figure-mode configuration. Cheap to call repeatedly. */
  applyFigure(cfg: FigureConfig): void {
    const wasOn = this.figure.on;
    const bgChanged = cfg.background !== this.figure.background;
    this.figure = { ...cfg };

    if (cfg.on !== wasOn) {
      this.swapCamera(cfg.on);
      this.renderer.toneMapping = cfg.on ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    }
    if (cfg.on && (!this.figureComposer || cfg.on !== wasOn)) {
      this.buildFigureComposer();
    }
    if (!cfg.on) this.disposeFigureComposer();
    if (cfg.on !== wasOn || bgChanged) this.applyBackground();
    if (cfg.on !== wasOn) this.applyLights();

    this.host.classList.toggle('figure-mode', cfg.on);
    // The DOM overlays need to know whether they are sitting on light or dark
    // ground; a figure on black wants the original light-on-dark treatment.
    this.host.classList.toggle('figure-dark', cfg.on && isDarkColor(cfg.background));
  }

  /** Swap between the perspective and orthographic cameras, preserving the view. */
  private swapCamera(toOrtho: boolean): void {
    const target = this.controls.target.clone();
    const halfH = this.viewHalfHeight();

    let next: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    if (toOrtho) {
      if (!this.orthoCamera) {
        this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 4000);
      }
      next = this.orthoCamera;
      next.zoom = 1;
    } else {
      next = this.perspCamera;
    }

    next.position.copy(this.camera.position);
    next.up.copy(this.camera.up);
    next.near = this.camera.near;
    next.far = this.camera.far;

    if (next instanceof THREE.OrthographicCamera) {
      const aspect = (this.host.clientWidth || 800) / (this.host.clientHeight || 600);
      next.top = halfH;
      next.bottom = -halfH;
      next.left = -halfH * aspect;
      next.right = halfH * aspect;
    } else {
      // Back out the distance that reproduces the same half-height.
      const dist = halfH / Math.tan(((next.fov / 2) * Math.PI) / 180);
      next.position.copy(target).add(this.camera.position.clone().sub(target).normalize().multiplyScalar(dist));
    }
    next.updateProjectionMatrix();
    next.lookAt(target);

    this.controls.dispose();
    this.camera = next;
    this.controls = this.makeControls(next);
    this.controls.target.copy(target);
    this.controls.update();
  }

  /**
   * The figure render path: draw the scene, and optionally shade the creases.
   * Ambient occlusion darkens points that are surrounded by nearby geometry, so
   * grooves and pockets read as recessed rather than flattening out — which
   * matters far more on a light background than on the dark one, where the rim
   * light was doing that job.
   */
  private buildFigureComposer(): void {
    this.disposeFigureComposer();
    const composer = new EffectComposer(this.renderer);
    composer.addPass(new RenderPass(this.scene, this.camera));

    // Antialiasing is the one post-process a figure genuinely wants: it removes
    // the stair-stepping along every silhouette, which is the most obvious
    // giveaway that an image came off a screen rather than out of a renderer.
    //
    // There is deliberately no ambient-occlusion pass here. One was wired up
    // twice against `postprocessing`'s SSAOEffect and measured both times: with
    // the control flipped on and off, on a molecular surface with deep clefts,
    // the rendered image differed by at most 2/255 with zero pixels changing by
    // more than 2 — i.e. nothing anyone could see. Two traps are worth knowing
    // before trying again: `radius` is a fraction of the render resolution
    // (documented range [1e-6, 1]), not a world distance, and the occlusion
    // cutoffs are normalised depth between the camera's near and far planes,
    // which this viewer derives from the structure radius — so the defaults
    // work out to well under an angstrom. Fixing both still produced nothing.
    // The depth cue in figure mode comes from the sky/ground light rig instead
    // (see applyLights). Backlog3 3.15 stays open.
    composer.addPass(new EffectPass(this.camera, new SMAAEffect()));
    composer.setSize(this.host.clientWidth || 800, this.host.clientHeight || 600);
    this.figureComposer = composer;
  }

  private disposeFigureComposer(): void {
    // dispose() walks the passes, freeing their render targets.
    this.figureComposer?.dispose();
    this.figureComposer = undefined;
  }

  /**
   * Swap the lighting between the screen look and the figure look.
   *
   * The figure rig drops the warm rim entirely, softens the key, and adds a
   * sky/ground light so that surfaces facing up are lighter than surfaces
   * facing down. That vertical gradient is what makes a molecular surface read
   * as rounded on a flat white background, where the dark theme had been
   * relying on the rim light for the same job.
   */
  private applyLights(): void {
    const { ambient, key, fill, rim, sky } = this.lights;
    if (this.figure.on) {
      ambient.intensity = 0.32;
      key.intensity = 0.95;
      fill.intensity = 0.25;
      rim.intensity = 0;
      sky.intensity = 0.75;
    } else {
      ambient.intensity = 0.55;
      key.intensity = 1.1;
      fill.intensity = 0;
      rim.intensity = 0.45;
      sky.intensity = 0;
    }
  }

  /** Repaint the scene background and retune the fog to match it. */
  private applyBackground(): void {
    const hex = this.figure.on ? this.figure.background : this.bgColor();
    const col = new THREE.Color(hex);
    this.scene.background = col;
    if (this.scene.fog) {
      (this.scene.fog as THREE.FogExp2).color = col.clone();
      if (this.lastRadius > 0) {
        (this.scene.fog as THREE.FogExp2).density = this.fogDensityFor(this.lastRadius);
      }
    }
  }

  private bgColor(): string {
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue('--dc-bg').trim();
      if (v) return v;
    } catch {
      /* fall through */
    }
    return '#0f0b08';
  }

  private framed = false;

  private frameCamera(): void {
    if (!this.protein) return;
    // Bounds come from the atom coordinates, not the geometry tree:
    // Box3.setFromObject is not instance-aware for InstancedMesh, so the
    // spheres/ball-stick representations would collapse it to the unit sphere.
    const tmp = new THREE.Vector3();
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    const acc = (v: THREE.Vector3) => {
      min.min(v);
      max.max(v);
    };
    for (const res of this.residues) {
      this.residueCenter(res, tmp);
      acc(tmp);
    }
    for (const a of this.hetAtoms) {
      tmp.set(a.x, a.y, a.z);
      acc(tmp);
    }
    // When the simulation is running, frame the whole solvent box too.
    const simBounds = this.solvation?.bounds;
    if (simBounds) {
      for (const corner of [
        [simBounds.min[0], simBounds.min[1], simBounds.min[2]],
        [simBounds.max[0], simBounds.min[1], simBounds.min[2]],
        [simBounds.min[0], simBounds.max[1], simBounds.min[2]],
        [simBounds.min[0], simBounds.min[1], simBounds.max[2]],
        [simBounds.max[0], simBounds.max[1], simBounds.min[2]],
        [simBounds.max[0], simBounds.min[1], simBounds.max[2]],
        [simBounds.min[0], simBounds.max[1], simBounds.max[2]],
        [simBounds.max[0], simBounds.max[1], simBounds.max[2]],
      ]) {
        tmp.set(corner[0], corner[1], corner[2]);
        acc(tmp);
      }
    }
    if (!Number.isFinite(min.x)) return;
    const center = min.clone().add(max).multiplyScalar(0.5);
    const size = max.sub(min);
    const radius = Math.max(size.length() / 2, 1);

    const eye = new THREE.Vector3(1.0, 0.7, 1.3).normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(eye, radius * 2.4);
    this.camera.near = Math.max(radius * 0.02, 0.01);
    this.camera.far = radius * 30 + 100;
    if (this.camera instanceof THREE.OrthographicCamera) {
      // Match what the perspective camera would have shown from here, so
      // toggling figure mode never jumps the framing.
      this.fitOrthoTo(radius * 2.4);
    }
    this.camera.updateProjectionMatrix();

    this.lastRadius = radius;
    if (this.scene.fog) (this.scene.fog as THREE.FogExp2).density = this.fogDensityFor(radius);
    this.controls.update();
  }

  /* -------------------------------------------------- representation */

  private rebuild(): void {
    const p = this.protein;
    if (!p) return;
    if (this.group) {
      this.scene.remove(this.group);
      this.disposeGroup(this.group);
      this.group = null;
    }
    const group = new THREE.Group();
    const proteinChains = p.chains.filter((chain) => chain.kind !== 'nucleic');
    const nucleicChains = p.chains.filter((chain) => chain.kind === 'nucleic');
    const colorOf = (residue: Residue): THREE.Color => new THREE.Color(this.resColor(residue));
    const brightNucleicColorOf = (residue: Residue): THREE.Color => new THREE.Color(baseColor(residue.name));
    const residueIdOf = (residue: Residue): number => this.resIndex.get(residue) ?? -1;
    const sticksNucleicColorOf = this.nucleicStyle === 'sticks' ? brightNucleicColorOf : colorOf;

    if (this.representation === 'cartoon') {
      const meshes = [
        ...buildCartoon(proteinChains, { colorOf, residueIdOf }),
        ...buildNucleic(nucleicChains, {
          style: this.nucleicStyle,
          colorOf: sticksNucleicColorOf,
          residueIdOf,
          backboneRadius: 0.9,
          basePairs: this.showBasePairs ? this.basePairs() : undefined,
          showBasePairs: this.showBasePairs,
        }),
      ];
      for (const m of meshes) group.add(m);
    } else if (this.representation === 'backbone') {
      const meshes = [
        ...buildCartoon(proteinChains, {
          colorOf,
          helixRadius: 0.55,
          strandRadius: 0.55,
          coilRadius: 0.55,
          taperStrands: false,
          flattenStrands: false,
          helixCoil: false,
          residueIdOf,
        }),
        ...buildNucleic(nucleicChains, { style: 'backbone', colorOf, residueIdOf, backboneRadius: 0.55 }),
      ];
      for (const m of meshes) group.add(m);
    } else if (this.representation === 'tube') {
      // A smooth uniform tube (cartoon builder with coils/flattening off).
      const meshes = [
        ...buildCartoon(proteinChains, {
          colorOf,
          helixRadius: 1.1,
          strandRadius: 1.1,
          coilRadius: 1.1,
          taperStrands: false,
          flattenStrands: false,
          helixCoil: false,
          residueIdOf,
        }),
        ...buildNucleic(nucleicChains, { style: 'backbone', colorOf, residueIdOf, backboneRadius: 1.1 }),
      ];
      for (const m of meshes) group.add(m);
    } else if (this.representation === 'wireframe') {
      const meshes = [
        ...buildCartoon(proteinChains, { colorOf, residueIdOf }),
        ...buildNucleic(nucleicChains, {
          style: this.nucleicStyle,
          colorOf: brightNucleicColorOf,
          residueIdOf,
          backboneRadius: 0.9,
          basePairs: this.showBasePairs ? this.basePairs() : undefined,
          showBasePairs: this.showBasePairs,
        }),
      ];
      // Each builder shares one lit material across all of its output meshes.
      // Dispose each distinct source material exactly once before replacing it;
      // a mixed protein–nucleic structure has two such shared materials.
      const sourceMaterials = new Set<THREE.Material>();
      for (const mesh of meshes) {
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of materials) sourceMaterials.add(material);
      }
      for (const material of sourceMaterials) material.dispose();
      for (const m of meshes) {
        // Instanced nucleotide atoms carry their identity in `instanceColor`.
        // Use an unlit material so lighting cannot muddy the vivid base colors.
        m.material = m.name === 'nucleic-stick-atoms'
          ? new THREE.MeshBasicMaterial({ color: m.userData.nucleicAtomColor ?? 0xffffff, wireframe: true })
          : new THREE.MeshBasicMaterial({ vertexColors: true, wireframe: true });
        group.add(m);
      }
    } else if (this.representation === 'spheres') {
      group.add(this.buildAtomSpheres(1));
    } else if (this.representation === 'surface') {
      const surf = this.buildSurfaceMesh();
      if (surf) group.add(surf);
    } else {
      // Ball & stick: shrink the atom radii so the bonds between them show.
      // At full van der Waals radii the spheres swallow the cylinders and
      // the mode looks identical to Spheres.
      group.add(this.buildAtomSpheres(0.4));
      const bonds = this.buildAtomBonds();
      if (bonds) group.add(bonds);
    }

    if (this.hetAtoms.length) group.add(this.buildHetOverlay());

    this.scene.add(group);
    this.group = group;
    this.collectSurfaceTargets(
      group,
      this.representation === 'cartoon' ||
        this.representation === 'backbone' ||
        this.representation === 'wireframe' ||
        this.representation === 'tube' ||
        this.representation === 'surface',
    );
    // A pinned selection should keep its white surface across representation /
    // color-scheme switches.
    this.applySurfaceWhite();
    if (!this.framed) {
      this.frameCamera();
      this.framed = true;
    }
  }

  private resColor(res: Residue): string {
    const ctx: ColorCtx = {
      chainIndex: this.chainIndexOf.get(res.chain) ?? 0,
      chainCount: this.protein?.chains.length ?? 1,
      residueIndex: this.resIndex.get(res) ?? 0,
      residueCount: this.residues.length,
      bMin: this.bMin,
      bMax: this.bMax,
    };
    return residueColor(this.colorMode, res, ctx);
  }

  /** Heavy polymer atoms (waters are hetAtoms and already excluded). */
  private polymerAtoms(): Atom[] {
    const out: Atom[] = [];
    for (const res of this.residues) for (const a of res.atoms) if (a.element !== 'H') out.push(a);
    return out;
  }

  private buildAtomSpheres(radiusScale = 1): THREE.InstancedMesh {
    const atoms = this.polymerAtoms();
    const mesh = this.sphereInstances(
      atoms,
      (a) => (this.colorMode === 'element' ? elementColor(a.element) : this.resColor(this.atomToResidue.get(a)!)),
      radiusScale,
    );
    mesh.name = 'atoms';
    return mesh;
  }

  private buildAtomBonds(): THREE.InstancedMesh | null {
    // Bonds depend only on atom coordinates, so compute them once per loaded
    // structure and reuse across color-mode / representation rebuilds —
    // ball-and-stick is the expensive path for large proteins.
    if (!this.cachedBonds || this.cachedBonds.forProtein !== this.protein) {
      const atoms = this.polymerAtoms();
      this.cachedBonds = { forProtein: this.protein, atoms, pairs: computeBonds(atoms) };
    }
    const { atoms, pairs } = this.cachedBonds;
    if (!pairs.length) return null;
    const mesh = buildBondMesh(atoms, pairs, { radius: 0.15, color: 0x6d5d4a });
    mesh.name = 'bonds';
    return mesh;
  }

  /**
   * Molecular surface (backlog 3.4). The marched geometry is cached per
   * structure — only the per-vertex colours are recomputed when the colour
   * scheme changes. Vertices carry a `residueId` so the hover/selection white-
   * out works exactly as it does for the ribbon representations.
   */
  private buildSurfaceMesh(): THREE.Mesh | null {
    const atoms = [...this.polymerAtoms(), ...this.hetAtoms.filter((a) => a.element !== 'H')];
    if (!atoms.length) return null;

    if (!this.cachedSurface || this.cachedSurface.forProtein !== this.protein) {
      const t0 = performance.now();
      const mesh = buildSurface(
        atoms.map((a) => ({ x: a.x, y: a.y, z: a.z, radius: elementRadius(a.element) })),
        { probe: 0.5, sharpness: 1.5 },
      );
      if (!mesh) return null;
      const ms = Math.round(performance.now() - t0);
      this.cachedSurface = { forProtein: this.protein, atoms, mesh };
      // The status line is transient — it is gone by the time anyone wonders
      // how coarse this envelope is. The panel keeps it (backlog3 1.7).
      this.cb.onSurface?.({
        spacing: mesh.spacing,
        gridSide: mesh.gridSide,
        triangles: mesh.triangles,
        truncated: mesh.truncated,
        ms,
      });
      this.cb.onStatus?.(
        `Surface — ${mesh.triangles.toLocaleString()} triangles, ${mesh.spacing.toFixed(2)} Å grid, ${ms} ms${
          mesh.truncated ? ' (truncated)' : ''
        }`,
        mesh.truncated ? '#e0603c' : '#b6a692',
      );
    }

    const cache = this.cachedSurface;
    if (!cache) return null;
    const { mesh, atoms: srcAtoms } = cache;
    const n = mesh.atomIndex.length;
    const colors = new Float32Array(n * 3);
    const resIds = new Float32Array(n);

    // One colour lookup per atom rather than per vertex — there are typically
    // an order of magnitude more vertices than atoms.
    const atomRgb = new Float32Array(srcAtoms.length * 3);
    const atomRes = new Float32Array(srcAtoms.length);
    const c = new THREE.Color();
    for (let i = 0; i < srcAtoms.length; i++) {
      const a = srcAtoms[i];
      const res = this.atomToResidue.get(a);
      c.set(res ? this.resColor(res) : elementColor(a.element));
      atomRgb[i * 3] = c.r;
      atomRgb[i * 3 + 1] = c.g;
      atomRgb[i * 3 + 2] = c.b;
      atomRes[i] = res ? this.resIndex.get(res) ?? -1 : -1;
    }
    for (let v = 0; v < n; v++) {
      const a = mesh.atomIndex[v];
      if (a < 0) {
        // Should not happen — surface.ts widens its search first — but a black
        // speckle would be the most visible possible way to be wrong.
        colors[v * 3] = 0.6;
        colors[v * 3 + 1] = 0.55;
        colors[v * 3 + 2] = 0.48;
        resIds[v] = -1;
        continue;
      }
      colors[v * 3] = atomRgb[a * 3];
      colors[v * 3 + 1] = atomRgb[a * 3 + 1];
      colors[v * 3 + 2] = atomRgb[a * 3 + 2];
      resIds[v] = atomRes[a];
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('residueId', new THREE.BufferAttribute(resIds, 1));
    geo.computeBoundingSphere();

    const out = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.0 }),
    );
    out.name = 'surface';
    return out;
  }

  private buildHetOverlay(): THREE.Group {
    const g = new THREE.Group();
    const atoms = this.hetAtoms;
    g.add(this.sphereInstances(atoms, (a) => elementColor(a.element)));
    const pairs = computeBonds(atoms);
    if (pairs.length) {
      const bonds = buildBondMesh(atoms, pairs, { radius: 0.13, color: 0x6d5d4a });
      bonds.name = 'het-bonds';
      g.add(bonds);
    }
    g.name = 'het';
    return g;
  }

  private sphereInstances(atoms: Atom[], colorFor: (a: Atom) => string, radiusScale = 1): THREE.InstancedMesh {
    const geo = new THREE.SphereGeometry(1, 18, 14);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.0 });
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(atoms.length, 1));
    const color = new THREE.Color();
    for (let i = 0; i < atoms.length; i++) {
      const a = atoms[i];
      this.dummy.position.set(a.x, a.y, a.z);
      this.dummy.scale.setScalar(elementRadius(a.element) * radiusScale);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      color.set(colorFor(a));
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.count = atoms.length;
    return mesh;
  }

  /* ------------------------------------------------------------- picking */

  /**
   * Pick geometry: one bounding sphere per residue, kept as plain typed arrays.
   *
   * This used to be an `InstancedMesh` of low-poly spheres raycast by
   * THREE.Raycaster, which tests every instance's triangles on every pick —
   * about a million triangle intersections per pick on a ribosome, fifteen
   * times a second. Nothing ever drew it (`colorWrite` was off; the SVG export
   * had to hide it), so the mesh only ever existed to be intersected, and
   * intersecting spheres analytically is both cheaper and exact.
   */
  private buildPickSpheres(): void {
    const n = this.residues.length;
    this.pickCenter = new Float32Array(n * 3);
    this.pickRadius = new Float32Array(n);
    if (!n) return;

    const c = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const r = this.residues[i];
      this.residueCenter(r, c);
      this.pickCenter[i * 3] = c.x;
      this.pickCenter[i * 3 + 1] = c.y;
      this.pickCenter[i * 3 + 2] = c.z;
      // Size the pick sphere from the residue's actual atom extent (backlog
      // 2.5): a tryptophan should be as easy to hit as it is big. Centred on
      // the backbone anchor (where the hover label sits), radius = farthest
      // atom + pad.
      this.pickRadius[i] = this.residuePickRadius(r, c);
    }
  }

  private residueCenter(res: Residue, out: THREE.Vector3): THREE.Vector3 {
    if (res.anchor) {
      out.set(res.anchor.x, res.anchor.y, res.anchor.z);
      return out;
    }
    out.set(0, 0, 0);
    for (const a of res.atoms) out.add(new THREE.Vector3(a.x, a.y, a.z));
    const m = res.atoms.length || 1;
    out.multiplyScalar(1 / m);
    return out;
  }

  /**
   * Pick radius for a residue: distance from the given centre to its farthest
   * atom, plus a small pad, clamped so tiny residues stay hittable and huge
   * ones don't swallow their neighbours. Glycine's extent from its Cα anchor
   * is ~2.4 Å (the carboxyl O); tryptophan's is ~4.5–5 Å (the indole tip).
   */
  private residuePickRadius(res: Residue, center: THREE.Vector3): number {
    let extent = 0;
    for (const a of res.atoms) {
      const d = Math.hypot(a.x - center.x, a.y - center.y, a.z - center.z);
      if (d > extent) extent = d;
    }
    return Math.max(2.0, Math.min(5.0, extent + 0.5));
  }

  /**
   * Nearest residue under the pointer, or −1. A linear scan over the pick
   * spheres: at ~12k residues that is ~12k ray-sphere tests, which costs less
   * than the raycast of a single instanced sphere used to.
   */
  private pickAt(ndc: THREE.Vector2): number {
    const n = this.pickRadius.length;
    if (!n || !this.camera) return -1;
    this.raycaster.setFromCamera(ndc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    const ox = origin.x, oy = origin.y, oz = origin.z;
    const dx = direction.x, dy = direction.y, dz = direction.z;

    let best = -1;
    let bestT = Infinity;
    for (let i = 0; i < n; i++) {
      const radius = this.pickRadius[i];
      const lx = this.pickCenter[i * 3] - ox;
      const ly = this.pickCenter[i * 3 + 1] - oy;
      const lz = this.pickCenter[i * 3 + 2] - oz;
      // Projection of the centre onto the ray, then the perpendicular miss
      // distance. Both are compared squared; only a real hit takes a sqrt.
      const tca = lx * dx + ly * dy + lz * dz;
      const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
      const r2 = radius * radius;
      if (d2 > r2) continue;
      const thc = Math.sqrt(r2 - d2);
      // Front face, unless the camera is inside the sphere, where the far
      // intersection is the one in front of it.
      const t = tca - thc >= 0 ? tca - thc : tca + thc;
      if (t < 0 || t >= bestT) continue;
      bestT = t;
      best = i;
    }
    return best;
  }

  private onPointerMove = (e: PointerEvent): void => {
    const rect = this.host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointerNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.pointerActive = true;
  };

  private onPointerLeave = (): void => {
    this.pointerActive = false;
    this.setHover(null);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.dragging) return;
    const rect = this.host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const hit = this.pickAt(ndc);
    this.selRes = hit >= 0 ? this.residues[hit] : null;
    this.cb.onPick?.(this.selRes);
    this.applySurfaceWhite();
  };

  private setHover(res: Residue | null): void {
    if (res === this.hoverRes) return;
    this.hoverRes = res;
    this.cb.onHover?.(res);
    this.applySurfaceWhite();
  }

  /**
   * Snapshot the color buffers of the freshly-built representation so a hover
   * can white out one residue and restore it. Cartoon/backbone: per-vertex
   * `color` + `residueId` attributes on each ribbon mesh. Spheres/ball-stick:
   * the atom mesh's instanceColor + a per-instance residue index.
   */
  private collectSurfaceTargets(group: THREE.Group, isCartoon: boolean): void {
    this.colorAttrs = [];
    this.baseColors = [];
    this.resIdAttrs = [];
    this.atomColor = null;
    this.atomBaseColors = null;
    this.atomResIds = null;

    if (isCartoon) {
      group.traverse((o) => {
        const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (!g) return;
        const col = g.getAttribute('color') as THREE.BufferAttribute | undefined;
        const rid = g.getAttribute('residueId') as THREE.BufferAttribute | undefined;
        if (!col || !rid) return;
        this.colorAttrs.push(col);
        this.resIdAttrs.push(rid);
        this.baseColors.push(Float32Array.from(col.array as ArrayLike<number>));
      });
      return;
    }

    const atomMesh = group.getObjectByName('atoms') as THREE.InstancedMesh | undefined;
    if (!atomMesh || !atomMesh.instanceColor) return;
    this.atomColor = atomMesh.instanceColor;
    this.atomBaseColors = Float32Array.from(atomMesh.instanceColor.array as ArrayLike<number>);
    const atoms = this.polymerAtoms();
    this.atomResIds = new Int32Array(atoms.length);
    for (let i = 0; i < atoms.length; i++) {
      this.atomResIds[i] = this.resIndex.get(this.atomToResidue.get(atoms[i])!) ?? -1;
    }
  }

  /** White out the hovered (or pinned) residue's surface; restore it otherwise. */
  private applySurfaceWhite(): void {
    const target = this.hoverRes ?? this.selRes;
    const idx = target ? this.resIndex.get(target) ?? -1 : -1;
    const white = idx >= 0;

    if (this.colorAttrs.length) {
      for (let k = 0; k < this.colorAttrs.length; k++) {
        const colors = this.colorAttrs[k];
        const ids = this.resIdAttrs[k];
        const base = this.baseColors[k];
        const arr = colors.array as Float32Array;
        const n = colors.count;
        for (let i = 0; i < n; i++) {
          const on = white && (ids.getX(i) | 0) === idx;
          if (on) {
            arr[i * 3] = 1;
            arr[i * 3 + 1] = 1;
            arr[i * 3 + 2] = 1;
          } else {
            arr[i * 3] = base[i * 3];
            arr[i * 3 + 1] = base[i * 3 + 1];
            arr[i * 3 + 2] = base[i * 3 + 2];
          }
        }
        colors.needsUpdate = true;
      }
    }

    if (this.atomColor && this.atomBaseColors && this.atomResIds) {
      const arr = this.atomColor.array as Float32Array;
      const n = this.atomResIds.length;
      for (let i = 0; i < n; i++) {
        const on = white && this.atomResIds[i] === idx;
        if (on) {
          arr[i * 3] = 1;
          arr[i * 3 + 1] = 1;
          arr[i * 3 + 2] = 1;
        } else {
          arr[i * 3] = this.atomBaseColors[i * 3];
          arr[i * 3 + 1] = this.atomBaseColors[i * 3 + 1];
          arr[i * 3 + 2] = this.atomBaseColors[i * 3 + 2];
        }
      }
      this.atomColor.needsUpdate = true;
    }
  }

  private updateHoverLabel(): void {
    if (!this.labelEl || !this.pickRadius.length) return;
    const res = this.hoverRes;
    if (!res) {
      this.labelEl.style.opacity = '0';
      return;
    }
    const idx = this.resIndex.get(res) ?? -1;
    if (idx < 0) return;
    const v = new THREE.Vector3(this.pickCenter[idx * 3], this.pickCenter[idx * 3 + 1], this.pickCenter[idx * 3 + 2]).project(
      this.camera,
    );
    if (v.z > 1) {
      this.labelEl.style.opacity = '0';
      return;
    }
    const w = this.host.clientWidth || 800;
    const h = this.host.clientHeight || 600;
    this.labelEl.style.opacity = '1';
    this.labelEl.style.left = `${(v.x * 0.5 + 0.5) * w}px`;
    this.labelEl.style.top = `${(-v.y * 0.5 + 0.5) * h}px`;
    const ss = SS_NAME[res.ss] ?? '—';
    this.labelEl.textContent = `${res.name} ${res.num} · chain ${res.chain.trim() || '?'} · ${ss}`;
  }

  /**
   * Screen-space Ångström scale bar (backlog2 5.4). Measures the pixel-per-Å
   * at the orbit target each frame and picks a readable 1/2/5 × 10ⁿ interval
   * for a ~90 px bar, so it stays sane as you zoom.
   */
  private updateScaleBar(): void {
    const sb = this.scaleBar;
    if (!sb) return;
    if (!this.protein) {
      sb.style.opacity = '0';
      return;
    }
    const line = sb.firstElementChild as HTMLElement;
    const label = sb.lastElementChild as HTMLElement;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const t = this.controls.target;
    const p1 = t.clone().project(this.camera);
    const p2 = t.clone().addScaledVector(right, 1).project(this.camera);
    const pxPerAng = Math.abs(p2.x - p1.x) * (this.host.clientWidth / 2);
    if (!(pxPerAng > 1e-9)) return;

    const raw = 90 / pxPerAng; // Å for a ~90 px bar
    const exp = Math.floor(Math.log10(raw));
    const base = raw / 10 ** exp;
    const mult = base < 1.5 ? 1 : base < 3.5 ? 2 : base < 7.5 ? 5 : 10;
    const value = mult * 10 ** exp;

    sb.style.opacity = '1';
    line.style.width = `${(value * pxPerAng).toFixed(0)}px`;
    label.textContent = `${Number.isInteger(value) ? String(value) : value.toFixed(1)} Å`;
  }

  /**
   * Axis orientation gizmo (top-right corner): a 2D overlay that redraws the
   * world X/Y/Z axis directions from the camera rotation each frame, so you can
   * always see which way the model is oriented. Axes pointing away from the
   * viewer are faded. A separate DOM canvas, so the post-fx stack doesn't
   * affect it.
   */
  private drawAxesGizmo(): void {
    const canvas = this.axesCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.camera.updateMatrixWorld();

    const cssSize = 64;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== cssSize * dpr || canvas.height !== cssSize * dpr) {
      canvas.width = cssSize * dpr;
      canvas.height = cssSize * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const cx = cssSize / 2;
    const cy = cssSize / 2;
    const len = cssSize * 0.32;

    // World axes expressed in camera space: for a rigid camera transform, the
    // world axis d appears along row k of the rotation, i.e. elements[k],
    // elements[k+4], elements[k+8] (column-major). Screen x = camera x,
    // screen y is inverted (camera +Y is up).
    // On a light figure background the warm palette all but disappears, so the
    // gizmo gets a darker set of the same three hues.
    const light = this.figure.on;
    const e = this.camera.matrixWorld.elements;
    const axes: Array<[number, number, number, string, string]> = light
      ? [
          [e[0], e[4], e[8], 'X', '#b23c28'],
          [e[1], e[5], e[9], 'Y', '#3f7027'],
          [e[2], e[6], e[10], 'Z', '#1f5fbf'],
        ]
      : [
          [e[0], e[4], e[8], 'X', '#d9654f'],
          [e[1], e[5], e[9], 'Y', '#93b96a'],
          [e[2], e[6], e[10], 'Z', '#4a9bff'],
        ];

    // Origin dot.
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = light ? '#4a4a4a' : '#8b7a65';
    ctx.fill();

    for (const [ax, ay, az, label, color] of axes) {
      const mag = Math.hypot(ax, ay);
      if (mag < 1e-6) continue; // axis points straight at the viewer — a dot
      const ex = (ax / mag) * len;
      const ey = (-ay / mag) * len;
      const away = az < 0; // camera-space +Z is toward the viewer
      ctx.globalAlpha = away ? 0.4 : 1;

      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + ex, cy + ey);
      ctx.stroke();

      // Arrowhead.
      const angle = Math.atan2(ey, ex);
      ctx.beginPath();
      ctx.moveTo(cx + ex, cy + ey);
      ctx.lineTo(cx + ex - 5 * Math.cos(angle - 0.42), cy + ey - 5 * Math.sin(angle - 0.42));
      ctx.moveTo(cx + ex, cy + ey);
      ctx.lineTo(cx + ex - 5 * Math.cos(angle + 0.42), cy + ey - 5 * Math.sin(angle + 0.42));
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.font = light ? '10px Helvetica, Arial, sans-serif' : '10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx + ex * 1.32, cy + ey * 1.32);
      ctx.globalAlpha = 1;
    }
  }

  /* -------------------------------------------------------------- loop */

  private keyHandler = (e: KeyboardEvent): void => {
    // In figure mode the effects stack is not in the render path at all, so a
    // hotkey would silently change a state nobody can see. Ignore them.
    if (!this.fx || e.repeat || this.figure.on) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    const actions: Record<string, string> = {
      '4': 'cinematic',
      z: 'databend',
      x: 'xrayMode',
      c: 'chromaticAberration',
      v: 'hueCycle',
      b: 'pixelMosaic',
      n: 'thermalVision',
    };
    const action = actions[e.key.toLowerCase()];
    if (!action) return;
    e.preventDefault();
    this.cb.onStatus?.(this.fx.applyAction(action), '#b6a692');
    this.cb.onFx?.(this.getFxRows());
    this.cb.onHue?.(this.fx.getHueMode());
  };

  private loop = (): void => {
    if (!this.alive) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;

    this.connectControls();
    this.controls.update();

    // Advance the water simulation's rendering (instance matrices from the
    // latest worker snapshot).
    this.solvation?.frame();

    // Throttled hover raycast (~every 4th frame) so orbiting stays smooth.
    this.hoverFrame = (this.hoverFrame + 1) % 4;
    if (this.hoverFrame === 0 && this.pointerActive && !this.dragging) {
      const hit = this.pickAt(this.pointerNdc);
      this.setHover(hit >= 0 ? this.residues[hit] : null);
    }

    // Figure mode bypasses the effects stack entirely rather than switching
    // its passes off one by one — the guarantee people need from a figure is
    // that nothing was applied, not that it was applied at strength zero.
    if (this.figure.on) {
      if (this.figureComposer) this.figureComposer.render(dt);
      else this.renderer.render(this.scene, this.camera);
    } else if (this.fx) {
      this.fx.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.updateHoverLabel();
    this.updateScaleBar();
    this.drawAxesGizmo();
  };

  /* ------------------------------------------------------------ helpers */

  private disposeGroup(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      const m = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (m) (Array.isArray(m) ? m : [m]).forEach((material) => materials.add(material));
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }
}
