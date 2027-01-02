import {
	isCubism3Or4Model,
	loadCubism2Runtime,
	loadCubism4Runtime,
	registerMoc3GzipMiddleware,
} from "./live2d-loader";
import type {
	Live2DHitArea,
	Live2DLoadModelOptions,
	Live2DModelLike,
	Live2DRuntimeWindow,
	PixiApplicationLike,
	PixiRuntimeLike,
} from "./types";

const DESTROY_OPTIONS = {
	children: true,
	texture: true,
	baseTexture: true,
} as const;

function detectExpressions(model: Live2DModelLike): boolean {
	const settingsExpressions = model.internalModel?.settings?.expressions;
	if (Array.isArray(settingsExpressions) && settingsExpressions.length > 0) {
		return true;
	}
	const motionExpressions =
		model.internalModel?.motionManager?.definitions?.expression;
	return Array.isArray(motionExpressions) && motionExpressions.length > 0;
}

/**
 * Pio Live2D 引擎：统一封装 Cubism 3/4（PixiJS）与 Cubism 2（l2d.js）运行时。
 */
export class Live2DEngine {
	private readonly canvas: HTMLCanvasElement;
	private app: PixiApplicationLike | null = null;
	private currentModel: Live2DModelLike | null = null;
	private loadGeneration = 0;
	private isPaused = false;
	private position: "left" | "right" = "left";
	private width = 0;
	private height = 0;
	private baseModelWidth = 0;
	private baseModelHeight = 0;

	constructor(canvas: HTMLCanvasElement) {
		this.canvas = canvas;
	}

	get isPausedState(): boolean {
		return this.isPaused;
	}

	get current(): Live2DModelLike | null {
		return this.currentModel;
	}

	async loadModel(
		modelUrl: string,
		options: Live2DLoadModelOptions,
	): Promise<void> {
		const generation = ++this.loadGeneration;
		this.position = options.position;
		this.width = options.width;
		this.height = options.height;

		if (!isCubism3Or4Model(modelUrl)) {
			await this.loadCubism2Model(modelUrl, options, generation);
			return;
		}

		await loadCubism4Runtime();
		if (generation !== this.loadGeneration) {
			return;
		}

		const pixi = this.getPixiRuntime();
		if (pixi?.live2d?.Live2DLoader) {
			registerMoc3GzipMiddleware(pixi.live2d.Live2DLoader);
		}
		if (generation !== this.loadGeneration) {
			return;
		}

		const app = this.ensureApplication(pixi);
		const modelLoader = pixi?.live2d?.Live2DModel;
		if (!modelLoader || typeof modelLoader.from !== "function") {
			throw new Error("[Pio] PIXI.live2d.Live2DModel runtime is not available");
		}

		const model = await modelLoader.from(modelUrl);
		if (generation !== this.loadGeneration) {
			// 并发快速切模型：丢弃过期加载结果，避免旧模型覆盖新模型
			this.disposeModel(model);
			return;
		}

		// 新模型加载成功后再彻底销毁旧模型，防止失败时丢失当前模型
		this.destroyCurrentModel();
		app.stage.addChild(model);
		this.currentModel = model;
		// 记录未缩放原始尺寸，后续 setPosition() 重排时不受动态 width/height getter 影响
		this.baseModelWidth = model.width;
		this.baseModelHeight = model.height;
		this.applyLayout(model);
		this.guardModelFocus(model);
		model.autoUpdate = !this.isPaused;
		if (this.isPaused) {
			model.unregisterInteraction?.();
		}
		this.bindModelEvents(model, options);
		options.onExpressionsChange?.(detectExpressions(model));
	}

	private async loadCubism2Model(
		modelUrl: string,
		options: Live2DLoadModelOptions,
		generation: number,
	): Promise<void> {
		await loadCubism2Runtime();
		if (generation !== this.loadGeneration) {
			return;
		}

		// 切到 Cubism 2 前销毁可能残留的 Pixi 实例与模型
		this.destroyCurrentModel();
		this.destroyApplication();

		const runtimeWindow = this.getRuntimeWindow();
		if (typeof runtimeWindow.loadlive2d !== "function") {
			throw new Error("[Pio] l2d.js runtime is not available");
		}

		runtimeWindow.loadlive2d(this.canvas.id, modelUrl);
		options.onExpressionsChange?.(false);
	}

	async nextExpression(): Promise<boolean> {
		const model = this.currentModel;
		if (!model || typeof model.expression !== "function") {
			return false;
		}
		try {
			const result = await model.expression();
			return result !== false;
		} catch (error) {
			console.error("[Pio] Failed to change expression:", error);
			return false;
		}
	}

	pause(): void {
		if (this.isPaused) {
			return;
		}
		this.isPaused = true;
		if (this.currentModel) {
			this.currentModel.autoUpdate = false;
			this.currentModel.unregisterInteraction?.();
		}
		this.app?.stop?.();
	}

	resume(): void {
		if (!this.isPaused) {
			return;
		}
		this.isPaused = false;
		if (this.currentModel) {
			this.sanitizeFocusController(this.currentModel);
			this.currentModel.autoUpdate = true;
			const interactionManager = this.app?.renderer?.plugins?.interaction;
			if (interactionManager) {
				this.currentModel.registerInteraction?.(interactionManager);
			}
		}
		this.app?.start?.();
	}

	setPosition(position: "left" | "right"): void {
		this.position = position;
		if (this.currentModel) {
			this.applyLayout(this.currentModel);
		}
	}

	destroy(): void {
		this.loadGeneration++;
		this.destroyCurrentModel();
		this.destroyApplication();
		this.isPaused = true;
	}

	private getRuntimeWindow(): Live2DRuntimeWindow {
		return window as unknown as Live2DRuntimeWindow;
	}

	private getPixiRuntime(): PixiRuntimeLike | undefined {
		return this.getRuntimeWindow().PIXI;
	}

	private ensureApplication(pixi: PixiRuntimeLike | undefined): PixiApplicationLike {
		if (this.app) {
			if (
				this.canvas.width !== this.width ||
				this.canvas.height !== this.height
			) {
				this.app.renderer?.resize?.(this.width, this.height);
			}
			return this.app;
		}
		const ApplicationCtor = pixi?.Application;
		if (!ApplicationCtor) {
			throw new Error("[Pio] PixiJS runtime is not available");
		}
		const app = new ApplicationCtor({
			view: this.canvas,
			width: this.width,
			height: this.height,
			transparent: true,
			autoStart: true,
		});
		this.app = app;
		if (this.isPaused) {
			app.stop?.();
		}
		return app;
	}

	private applyLayout(model: Live2DModelLike): void {
		if (!this.width || !this.height) {
			return;
		}
		const modelWidth = this.baseModelWidth;
		const modelHeight = this.baseModelHeight;
		const scale =
			modelWidth > 0 && modelHeight > 0
				? Math.min(this.width / modelWidth, this.height / modelHeight)
				: 1;
		if (typeof model.scale?.set === "function") {
			model.scale.set(scale);
		} else if (model.scale) {
			model.scale.x = scale;
			model.scale.y = scale;
		}
		model.x = this.position === "left" ? 0 : this.width - modelWidth * scale;
	}

	/**
	 * 包装 model.focus：当引擎暂停、canvas 处于 display:none（宽高为 0）或
	 * PIXI InteractionManager 除零传入 Infinity/NaN 时直接忽略，
	 * 防止 focusController 被永久 NaN 毒化导致头部/双马尾消失。
	 */
	private guardModelFocus(model: Live2DModelLike): void {
		const originalFocus = model.focus;
		if (typeof originalFocus !== "function") {
			return;
		}
		const guardedFocus = (
			x: number,
			y: number,
			instant?: boolean,
		): void => {
			if (
				this.isPaused ||
				!Number.isFinite(x) ||
				!Number.isFinite(y)
			) {
				return;
			}
			const rect = this.canvas.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) {
				return;
			}
			originalFocus.call(model, x, y, instant);
		};
		model.focus = guardedFocus;
	}

	/**
	 * 恢复渲染前兜底校验 focusController，若任一状态非有限数则重置为 0。
	 */
	private sanitizeFocusController(model: Live2DModelLike): void {
		const fc = model.internalModel?.focusController;
		if (!fc) {
			return;
		}
		if (
			!Number.isFinite(fc.x) ||
			!Number.isFinite(fc.y) ||
			!Number.isFinite(fc.targetX) ||
			!Number.isFinite(fc.targetY) ||
			!Number.isFinite(fc.vx) ||
			!Number.isFinite(fc.vy)
		) {
			fc.x = 0;
			fc.y = 0;
			fc.targetX = 0;
			fc.targetY = 0;
			fc.vx = 0;
			fc.vy = 0;
		}
	}

	private bindModelEvents(
		model: Live2DModelLike,
		options: Live2DLoadModelOptions,
	): void {
		if (typeof model.on !== "function") {
			return;
		}
		model.on("hit", (...args: unknown[]) => {
			const hitAreas = args[0];
			if (!Array.isArray(hitAreas)) {
				return;
			}
			const areas = hitAreas as Live2DHitArea[];
			if (areas.includes("body")) {
				model.motion?.("tap_body");
			} else if (areas.includes("Body")) {
				model.motion?.("Tap");
			}
			if (areas.includes("head") || areas.includes("Head")) {
				void model.expression?.();
			}
			options.onHit?.(areas);
		});
	}

	private disposeModel(model: Live2DModelLike): void {
		try {
			model.destroy?.(DESTROY_OPTIONS);
		} catch (error) {
			console.error("[Pio] Failed to dispose stale model:", error);
		}
	}

	private destroyCurrentModel(): void {
		const model = this.currentModel;
		this.currentModel = null;
		this.baseModelWidth = 0;
		this.baseModelHeight = 0;
		if (!model) {
			return;
		}
		try {
			this.app?.stage?.removeChild(model);
		} catch {
			// 模型可能尚未加入舞台，忽略移除异常
		}
		try {
			model.destroy?.(DESTROY_OPTIONS);
		} catch (error) {
			console.error("[Pio] Failed to destroy model:", error);
		}
	}

	private destroyApplication(): void {
		const app = this.app;
		this.app = null;
		if (!app) {
			return;
		}
		try {
			app.stop?.();
		} catch (error) {
			console.error("[Pio] Failed to stop Pixi application:", error);
		}
		try {
			app.destroy?.(false, {
				children: true,
				texture: true,
				baseTexture: true,
			});
		} catch (error) {
			console.error("[Pio] Failed to destroy Pixi application:", error);
		}
	}
}
