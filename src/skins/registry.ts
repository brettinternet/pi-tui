import type { Key } from "tui";
import type { AppState, Skin, SkinActions, SkinId, SkinRenderContext } from "../state/types.ts";
import { createModernSkin } from "./modern/index.ts";
import { SkinTransitionController } from "./transitions.ts";
import { createWin95Skin } from "./win95/index.ts";

/** Pluggable skin resolver mapping `SkinId` to fresh `Skin` instances. */
export interface SkinRegistry {
  resolve(id: SkinId): Skin;
  list(): readonly SkinId[];
  has(id: string): id is SkinId;
}

const BUILTIN_SKIN_IDS: readonly SkinId[] = ["modern", "win95"];

/** Create the default skin registry resolving `"modern"` and `"win95"`. */
export function createSkinRegistry(factories?: Partial<Record<SkinId, () => Skin>>): SkinRegistry {
  const modernFactory = factories?.modern ?? createModernSkin;
  const win95Factory = factories?.win95 ?? createWin95Skin;

  return {
    resolve(id: SkinId): Skin {
      if (id === "win95") {
        return win95Factory();
      }
      return modernFactory();
    },
    list(): readonly SkinId[] {
      return BUILTIN_SKIN_IDS;
    },
    has(id: string): id is SkinId {
      return id === "modern" || id === "win95";
    },
  };
}

/** Options for creating a `SkinManager`. */
export interface SkinManagerOptions {
  initialSkin?: SkinId;
  registry?: SkinRegistry;
  resolveSkin?: (id: SkinId) => Skin;
  transitions?: SkinTransitionController;
  initialState?: Readonly<AppState>;
}

/**
 * Coordinates the active `Skin`, its lifecycle hooks (`onActivate`, `onDeactivate`, `dispose`),
 * and animated live hot-swap transitions via `SkinTransitionController`.
 */
export class SkinManager {
  private readonly registry: SkinRegistry;
  private readonly customResolver?: (id: SkinId) => Skin;
  readonly transitions: SkinTransitionController;
  private activeSkin: Skin;
  private disposed = false;

  constructor(options: SkinManagerOptions = {}) {
    this.registry = options.registry ?? createSkinRegistry();
    this.customResolver = options.resolveSkin;
    this.transitions = options.transitions ?? new SkinTransitionController();
    const initialId: SkinId = options.initialSkin ?? "modern";
    this.activeSkin = this.createSkin(initialId);
    if (options.initialState) {
      this.activeSkin.onActivate?.(options.initialState);
    }
  }

  private createSkin(id: SkinId): Skin {
    if (this.customResolver) {
      return this.customResolver(id);
    }
    return this.registry.resolve(id);
  }

  getActiveSkin(): Skin {
    return this.activeSkin;
  }

  getActiveSkinId(): SkinId {
    return this.activeSkin.id;
  }

  isTransitioning(): boolean {
    return this.transitions.isTransitioning();
  }

  /**
   * Hot-swap to `targetId` with a live animated transition (CRT collapse into `win95`,
   * Bayer liquid dissolve into `modern`). Safely disposes the outgoing skin once the
   * transition settles or is interrupted.
   */
  switchTo(
    targetId: SkinId,
    state: Readonly<AppState>,
    options: { animate?: boolean; durationMs?: number } = {},
  ): Skin {
    if (this.disposed || this.activeSkin.id === targetId) {
      return this.activeSkin;
    }

    const prevSkin = this.activeSkin;
    prevSkin.onDeactivate?.();

    const nextSkin = this.createSkin(targetId);
    this.activeSkin = nextSkin;
    nextSkin.onActivate?.(state);

    if (options.animate === false) {
      this.transitions.cancel();
      prevSkin.dispose?.();
    } else {
      this.transitions.start(prevSkin, nextSkin, {
        durationMs: options.durationMs,
        onComplete: (retired) => {
          retired.dispose?.();
        },
      });
    }

    return nextSkin;
  }

  render(ctx: SkinRenderContext): void {
    if (this.disposed) {
      return;
    }
    this.transitions.render(ctx, this.activeSkin);
  }

  handleKey(key: Key, state: Readonly<AppState>, actions: SkinActions): boolean {
    if (this.disposed) {
      return false;
    }
    return this.activeSkin.handleKey(key, state, actions);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.transitions.cancel();
    this.activeSkin.onDeactivate?.();
    this.activeSkin.dispose?.();
  }
}
