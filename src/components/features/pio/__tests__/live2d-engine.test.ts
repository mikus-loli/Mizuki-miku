import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { Live2DEngine } from "../live2d-engine";
import {
	loadCubism2Runtime,
	loadCubism4Runtime,
	registerMoc3GzipMiddleware,
} from "../live2d-loader";
import type {
	Live2DDestroyOptions,
	Live2DLoaderMiddleware,
	Live2DModelLike,
	Live2DRuntimeWindow,
} from "../types";

vi.mock("../live2d-loader", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../live2d-loader")>();
	return {
		...actual,
		loadCubism4Runtime: vi.fn(async () => {}),
		loadCubism2Runtime: vi.fn(async () => {}),
		registerMoc3GzipMiddleware: vi.fn(actual.registerMoc3GzipMiddleware),
	};
});

const DESTROY_OPTIONS = {
	children: true,
	texture: true,
	baseTexture: true,
};

interface MockModel {
	width: number;
	height: number;
	x: number;
	autoUpdate: boolean;
	scale: {
		x: number;
		y: number;
		set: Mock<(value: number, y?: number) => void>;
	};
	internalModel: {
		settings: { expressions: unknown[] };
		motionManager: { definitions: { expression: unknown[] } };
		focusController: {
			x: number;
			y: number;
			targetX: number;
			targetY: number;
			vx: number;
			vy: number;
		};
	};
	focus: Mock<(x: number, y: number, instant?: boolean) => void>;
	registerInteraction: Mock<(manager: unknown) => void>;
	unregisterInteraction: Mock<() => void>;
	on: Mock<
		(event: string, listener: (...args: unknown[]) => void) => unknown
	>;
	motion: Mock<
		(group: string, index?: number, priority?: number) => unknown
	>;
	expression: Mock<
		(name?: string) => Promise<boolean | void> | boolean | void
	>;
	destroy: Mock<(options?: Live2DDestroyOptions) => void>;
}

function createDeferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

interface MockApp {
	options: unknown;
	view: HTMLCanvasElement | undefined;
	renderer: {
		resize: ReturnType<typeof vi.fn>;
		plugins: {
			interaction: { id: string };
		};
	};
	stage: {
		addChild: ReturnType<typeof vi.fn>;
		removeChild: ReturnType<typeof vi.fn>;
	};
	stop: ReturnType<typeof vi.fn>;
	start: ReturnType<typeof vi.fn>;
	destroy: ReturnType<typeof vi.fn>;
}

function createModel(
	options: {
		width?: number;
		height?: number;
		expressions?: unknown[];
		motionExpressions?: unknown[];
		expressionResult?: boolean;
	} = {},
): MockModel {
	const baseWidth = options.width ?? 400;
	const baseHeight = options.height ?? 800;
	const scale = {
		x: 1,
		y: 1,
		set: vi.fn((value: number) => {
			scale.x = value;
			scale.y = value;
		}),
	};
	const model = {
		// 模拟真实 PIXI.Container 的动态 getter：width/height 随 scale 变化
		get width() {
			return scale.x * baseWidth;
		},
		get height() {
			return scale.y * baseHeight;
		},
		x: 0,
		autoUpdate: true,
		scale,
		internalModel: {
			settings: {
				expressions: options.expressions ?? [],
			},
			motionManager: {
				definitions: {
					expression: options.motionExpressions ?? [],
				},
			},
			focusController: {
				x: 0,
				y: 0,
				targetX: 0,
				targetY: 0,
				vx: 0,
				vy: 0,
			},
		},
		focus: vi.fn(),
		registerInteraction: vi.fn(),
		unregisterInteraction: vi.fn(),
		on: vi.fn(),
		motion: vi.fn(),
		expression: vi.fn(async () => options.expressionResult ?? true),
		destroy: vi.fn(),
	};
	return model as unknown as MockModel;
}

function createCanvas(): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.id = "pio";
	return canvas;
}

function setupPixi(options: {
	from?: (url: string) => Promise<Live2DModelLike>;
	middlewares?: Live2DLoaderMiddleware[];
} = {}) {
	const appInstances: MockApp[] = [];
	class MockApplication {
		stage = {
			addChild: vi.fn(),
			removeChild: vi.fn(),
		};
		view: HTMLCanvasElement | undefined;
		renderer = {
			resize: vi.fn((width: number, height: number) => {
				if (this.view) {
					this.view.width = width;
					this.view.height = height;
				}
			}),
			plugins: {
				interaction: { id: "mock-interaction-manager" },
			},
		};
		stop = vi.fn();
		start = vi.fn();
		destroy = vi.fn();
		options: unknown;

		constructor(appOptions: unknown) {
			this.options = appOptions;
			const opts = appOptions as {
				view?: HTMLCanvasElement;
				width?: number;
				height?: number;
			};
			this.view = opts.view;
			// 模拟 PixiJS v5.3.6 RENDER_OPTIONS 默认 width:800,height:600 并覆盖 canvas 尺寸
			const width = opts.width ?? 800;
			const height = opts.height ?? 600;
			if (this.view) {
				this.view.width = width;
				this.view.height = height;
			}
			appInstances.push(this as unknown as MockApp);
		}
	}
	const middlewares: Live2DLoaderMiddleware[] = options.middlewares ?? [
		vi.fn(async () => {}),
	];
	const fromImpl: (url: string) => Promise<Live2DModelLike> =
		options.from ??
		(async () => {
			return createModel();
		});
	const from = vi.fn(fromImpl);
	const runtimeWindow = window as unknown as Live2DRuntimeWindow;
	runtimeWindow.PIXI = {
		Application: MockApplication,
		live2d: {
			Live2DModel: { from },
			Live2DLoader: { middlewares },
		},
	};
	return { from, middlewares, appInstances };
}

function defaultOptions(
	overrides: Partial<Parameters<Live2DEngine["loadModel"]>[1]> = {},
) {
	return {
		position: "left" as const,
		width: 280,
		height: 420,
		...overrides,
	};
}

afterEach(() => {
	const runtimeWindow = window as unknown as Live2DRuntimeWindow;
	delete runtimeWindow.PIXI;
	delete runtimeWindow.loadlive2d;
	vi.clearAllMocks();
});

describe("Live2DEngine Cubism 3/4", () => {
	it("加载模型、创建 Pixi Application 并按目标尺寸等比缩放对齐", async () => {
		const canvas = createCanvas();
		const model = createModel({ width: 400, height: 800 });
		const { from, appInstances, middlewares } = setupPixi({
			from: async () => model,
		});
		const onExpressionsChange = vi.fn();
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions({ onExpressionsChange }),
		);

		expect(loadCubism4Runtime).toHaveBeenCalledTimes(1);
		expect(loadCubism2Runtime).not.toHaveBeenCalled();
		expect(from).toHaveBeenCalledWith(
			"/pio/models/miku/miku.model3.json",
		);
		expect(middlewares).toHaveLength(2);
		expect(registerMoc3GzipMiddleware).toHaveBeenCalled();
		expect(appInstances).toHaveLength(1);
		const app = appInstances[0];
		expect(app.options).toEqual({
			view: canvas,
			width: 280,
			height: 420,
			transparent: true,
			autoStart: true,
		});
		// PixiJS 默认 800x600 不得覆盖目标画布尺寸
		expect(canvas.width).toBe(280);
		expect(canvas.height).toBe(420);
		expect(canvas.width).toBe(280);
		expect(canvas.height).toBe(420);
		expect(app.stage.addChild).toHaveBeenCalledWith(model);
		expect(model.scale.set).toHaveBeenCalledWith(
			Math.min(280 / 400, 420 / 800),
		);
		expect(model.x).toBe(0);
		expect(engine.current).toBe(model);
		expect(onExpressionsChange).toHaveBeenCalledWith(false);

		engine.setPosition("right");
		expect(model.x).toBe(280 - 400 * (420 / 800));
		engine.setPosition("left");
		expect(model.x).toBe(0);
	});

	it("复用已有 Application 且尺寸变化时调用 renderer.resize", async () => {
		const canvas = createCanvas();
		const { appInstances } = setupPixi({
			from: async () => createModel(),
		});
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/a/a.model3.json",
			defaultOptions(),
		);
		const app = appInstances[0];
		expect(app.renderer.resize).not.toHaveBeenCalled();
		expect(canvas.width).toBe(280);
		expect(canvas.height).toBe(420);

		await engine.loadModel(
			"/pio/models/b/b.model3.json",
			defaultOptions({ width: 300, height: 400 }),
		);

		expect(appInstances).toHaveLength(1);
		expect(app.renderer.resize).toHaveBeenCalledWith(300, 400);
		expect(canvas.width).toBe(300);
		expect(canvas.height).toBe(400);
	});

	it("setPosition 二次重排保持缩放不漂移（真实动态 width/height getter）", async () => {
		const canvas = createCanvas();
		const model = createModel({ width: 400, height: 800 });
		setupPixi({ from: async () => model });
		const engine = new Live2DEngine(canvas);
		const expectedScale = Math.min(280 / 400, 420 / 800);

		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions(),
		);
		expect(model.scale.x).toBe(expectedScale);
		expect(model.width).toBeCloseTo(400 * expectedScale);
		expect(model.scale.set).toHaveBeenCalledTimes(1);

		engine.setPosition("right");
		expect(model.scale.x).toBe(expectedScale);
		expect(model.width).toBeCloseTo(400 * expectedScale);
		expect(model.x).toBeCloseTo(280 - 400 * expectedScale);
		expect(model.scale.set).toHaveBeenCalledTimes(2);

		engine.setPosition("left");
		expect(model.scale.x).toBe(expectedScale);
		expect(model.x).toBe(0);
		expect(model.scale.set).toHaveBeenCalledTimes(3);
	});

	it("模型宽或高为 0 时安全回退，不产生 NaN/Infinity", async () => {
		const canvas = createCanvas();
		const zeroWidthModel = createModel({ width: 0, height: 800 });
		setupPixi({ from: async () => zeroWidthModel });
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/a/a.model3.json",
			defaultOptions({ position: "right" }),
		);
		expect(zeroWidthModel.scale.x).toBe(1);
		expect(Number.isFinite(zeroWidthModel.x)).toBe(true);
		expect(zeroWidthModel.x).toBe(280);

		const zeroHeightModel = createModel({ width: 400, height: 0 });
		const runtimeWindow = window as unknown as Live2DRuntimeWindow;
		runtimeWindow.PIXI = {
			...(runtimeWindow.PIXI as NonNullable<
				Live2DRuntimeWindow["PIXI"]
			>),
			live2d: {
				...(runtimeWindow.PIXI as NonNullable<
					Live2DRuntimeWindow["PIXI"]
				>).live2d,
				Live2DModel: {
					from: vi.fn(async () => zeroHeightModel),
				},
			},
		};
		await engine.loadModel(
			"/pio/models/b/b.model3.json",
			defaultOptions({ position: "right" }),
		);
		expect(zeroHeightModel.scale.x).toBe(1);
		expect(Number.isFinite(zeroHeightModel.x)).toBe(true);
	});

	it("切换模型时移除并销毁旧模型，防止显存泄漏", async () => {
		const canvas = createCanvas();
		const firstModel = createModel();
		const secondModel = createModel();
		const { from, appInstances } = setupPixi({
			from: vi
				.fn()
				.mockResolvedValueOnce(firstModel)
				.mockResolvedValueOnce(secondModel),
		});
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/a/a.model3.json",
			defaultOptions(),
		);
		await engine.loadModel(
			"/pio/models/b/b.model3.json",
			defaultOptions(),
		);

		expect(from).toHaveBeenCalledTimes(2);
		const app = appInstances[0];
		expect(app.stage.removeChild).toHaveBeenCalledWith(firstModel);
		expect(firstModel.destroy).toHaveBeenCalledWith(DESTROY_OPTIONS);
		expect(secondModel.destroy).not.toHaveBeenCalled();
		expect(app.stage.addChild).toHaveBeenCalledWith(secondModel);
		expect(engine.current).toBe(secondModel);
	});

	it("并发 loadModel 竞态时丢弃过期结果，不被旧加载覆盖", async () => {
		const canvas = createCanvas();
		const modelA = createModel();
		const modelB = createModel();
		const deferredA = createDeferred<Live2DModelLike>();
		const from = vi.fn((url: string) => {
			if (url.includes("a.model3.json")) {
				return deferredA.promise;
			}
			return Promise.resolve(modelB);
		});
		const { appInstances } = setupPixi({ from });
		const engine = new Live2DEngine(canvas);

		const loadA = engine.loadModel(
			"/pio/models/a/a.model3.json",
			defaultOptions(),
		);
		await vi.waitFor(() => {
			expect(from).toHaveBeenCalledWith(
				"/pio/models/a/a.model3.json",
			);
		});
		const loadB = engine.loadModel(
			"/pio/models/b/b.model3.json",
			defaultOptions(),
		);
		await loadB;
		deferredA.resolve(modelA);
		await loadA;

		const app = appInstances[0];
		expect(engine.current).toBe(modelB);
		expect(app.stage.addChild).toHaveBeenCalledTimes(1);
		expect(app.stage.addChild).toHaveBeenCalledWith(modelB);
		expect(modelA.destroy).toHaveBeenCalledWith(DESTROY_OPTIONS);
		expect(modelB.destroy).not.toHaveBeenCalled();
	});

	it("检测表情定义（settings.expressions 或 motionManager.definitions.expression）", async () => {
		const canvas = createCanvas();
		const from = vi
			.fn()
			.mockResolvedValueOnce(createModel({ expressions: [{ Name: "a" }] }))
			.mockResolvedValueOnce(
				createModel({ motionExpressions: [{ Name: "b" }] }),
			);
		setupPixi({ from });
		const engine = new Live2DEngine(canvas);

		const firstCallback = vi.fn();
		await engine.loadModel(
			"/pio/models/a/a.model3.json",
			defaultOptions({ onExpressionsChange: firstCallback }),
		);
		expect(firstCallback).toHaveBeenCalledWith(true);

		const secondCallback = vi.fn();
		await engine.loadModel(
			"/pio/models/b/b.model3.json",
			defaultOptions({ onExpressionsChange: secondCallback }),
		);
		expect(secondCallback).toHaveBeenCalledWith(true);
	});

	it("nextExpression 调用当前模型 expression() 并返回是否成功", async () => {
		const canvas = createCanvas();
		const model = createModel();
		setupPixi({ from: async () => model });
		const engine = new Live2DEngine(canvas);

		expect(await engine.nextExpression()).toBe(false);

		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions(),
		);
		await expect(engine.nextExpression()).resolves.toBe(true);
		expect(model.expression).toHaveBeenCalledTimes(1);

		model.expression.mockResolvedValueOnce(false);
		await expect(engine.nextExpression()).resolves.toBe(false);
	});

	it("pause()/resume() 幂等调用 app.stop()/app.start() 并同步 model.autoUpdate", async () => {
		const canvas = createCanvas();
		const model = createModel();
		const { appInstances } = setupPixi({
			from: async () => model,
		});
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions(),
		);
		const app = appInstances[0];
		expect(model.autoUpdate).toBe(true);

		engine.pause();
		expect(app.stop).toHaveBeenCalledTimes(1);
		expect(model.autoUpdate).toBe(false);
		expect(engine.isPausedState).toBe(true);
		engine.pause();
		expect(app.stop).toHaveBeenCalledTimes(1);
		expect(model.autoUpdate).toBe(false);

		engine.resume();
		expect(app.start).toHaveBeenCalledTimes(1);
		expect(model.autoUpdate).toBe(true);
		expect(engine.isPausedState).toBe(false);
		engine.resume();
		expect(app.start).toHaveBeenCalledTimes(1);
		expect(model.autoUpdate).toBe(true);
	});

	it("在加载前暂停时，新建 Application 后立即停止渲染并关闭 model.autoUpdate", async () => {
		const canvas = createCanvas();
		const model = createModel();
		const { appInstances } = setupPixi({
			from: async () => model,
		});
		const engine = new Live2DEngine(canvas);

		engine.pause();
		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions(),
		);

		expect(appInstances[0].stop).toHaveBeenCalledTimes(1);
		expect(appInstances[0].start).not.toHaveBeenCalled();
		expect(model.autoUpdate).toBe(false);
		expect(model.unregisterInteraction).toHaveBeenCalledTimes(1);

		engine.resume();
		expect(model.autoUpdate).toBe(true);
		expect(model.registerInteraction).toHaveBeenCalledWith(
			appInstances[0].renderer.plugins.interaction,
		);
		expect(appInstances[0].start).toHaveBeenCalledTimes(1);
	});

	it("pause() 解绑交互监听且拦截非有限坐标与 0x0 隐藏画布，resume() 自动修复 NaN focusController", async () => {
		const canvas = createCanvas();
		let rect = { width: 280, height: 420 };
		vi.spyOn(canvas, "getBoundingClientRect").mockImplementation(
			() =>
				({
					x: 0,
					y: 0,
					top: 0,
					left: 0,
					bottom: rect.height,
					right: rect.width,
					width: rect.width,
					height: rect.height,
					toJSON: () => ({}),
				}) as DOMRect,
		);
		const model = createModel();
		const originalFocus = model.focus;
		const { appInstances } = setupPixi({ from: async () => model });
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions(),
		);

		// 正常可见状态下，有限坐标透传给原 focus
		model.focus(120, 200, false);
		expect(originalFocus).toHaveBeenCalledTimes(1);
		expect(originalFocus).toHaveBeenLastCalledWith(120, 200, false);

		// 画布 display:none（0x0）或 PIXI 除零传入 Infinity/NaN 时直接拦截
		rect = { width: 0, height: 0 };
		model.focus(120, 200);
		rect = { width: 280, height: 420 };
		model.focus(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
		model.focus(Number.NaN, 100);
		expect(originalFocus).toHaveBeenCalledTimes(1);

		// pause() 卸载 InteractionManager 监听，且暂停期间拦截 focus
		engine.pause();
		expect(model.unregisterInteraction).toHaveBeenCalledTimes(1);
		model.focus(100, 100);
		expect(originalFocus).toHaveBeenCalledTimes(1);

		// 模拟外部已将 focusController 污染为 NaN，resume() 必须兜底清零并恢复交互监听
		model.internalModel.focusController = {
			x: Number.NaN,
			y: Number.NaN,
			targetX: Number.NaN,
			targetY: 0.2,
			vx: Number.NaN,
			vy: Number.NaN,
		};
		engine.resume();
		expect(model.internalModel.focusController).toEqual({
			x: 0,
			y: 0,
			targetX: 0,
			targetY: 0,
			vx: 0,
			vy: 0,
		});
		expect(model.registerInteraction).toHaveBeenCalledWith(
			appInstances[0].renderer.plugins.interaction,
		);

		// 恢复后正常坐标恢复透传
		model.focus(150, 250);
		expect(originalFocus).toHaveBeenCalledTimes(2);
		expect(originalFocus).toHaveBeenLastCalledWith(150, 250, undefined);
	});

	it("destroy() 停止、销毁模型与 Pixi Application 并清空引用", async () => {
		const canvas = createCanvas();
		const model = createModel();
		const { appInstances } = setupPixi({ from: async () => model });
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions(),
		);
		const app = appInstances[0];

		engine.destroy();

		expect(app.stage.removeChild).toHaveBeenCalledWith(model);
		expect(model.destroy).toHaveBeenCalledWith(DESTROY_OPTIONS);
		expect(app.stop).toHaveBeenCalled();
		expect(app.destroy).toHaveBeenCalledWith(false, DESTROY_OPTIONS);
		expect(engine.current).toBeNull();
	});

	it("destroy() 取消在途加载，过期模型被销毁且不加入舞台", async () => {
		const canvas = createCanvas();
		const model = createModel();
		const deferredModel = createDeferred<Live2DModelLike>();
		const from = vi.fn((_url: string) => deferredModel.promise);
		const { appInstances } = setupPixi({ from });
		const engine = new Live2DEngine(canvas);

		const loading = engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions(),
		);
		await vi.waitFor(() => {
			expect(from).toHaveBeenCalledTimes(1);
		});
		engine.destroy();
		deferredModel.resolve(model);
		await loading;

		const app = appInstances[0];
		expect(app.stage.addChild).not.toHaveBeenCalled();
		expect(model.destroy).toHaveBeenCalledWith(DESTROY_OPTIONS);
		expect(engine.current).toBeNull();
	});

	it("绑定 hit 事件：body/Body 触发动作，head/Head 触发表情并回调 onHit", async () => {
		const canvas = createCanvas();
		const model = createModel();
		const onHit = vi.fn();
		setupPixi({ from: async () => model });
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions({ onHit }),
		);

		const hitCall = model.on.mock.calls.find(
			([event]: unknown[]) => event === "hit",
		);
		expect(hitCall).toBeDefined();
		const listener = hitCall?.[1] as (...args: unknown[]) => void;

		listener(["body"]);
		expect(model.motion).toHaveBeenCalledWith("tap_body");
		listener(["Body"]);
		expect(model.motion).toHaveBeenCalledWith("Tap");
		listener(["Head"]);
		expect(model.expression).toHaveBeenCalledTimes(1);
		expect(onHit).toHaveBeenLastCalledWith(["Head"]);
	});
});

describe("Live2DEngine Cubism 2 兼容分支", () => {
	it("非 model3.json 加载 l2d.js 并调用 loadlive2d，同时销毁残留 Pixi 实例", async () => {
		const canvas = createCanvas();
		const oldModel = createModel();
		const { appInstances } = setupPixi({
			from: async () => oldModel,
		});
		const runtimeWindow = window as unknown as Live2DRuntimeWindow;
		const loadlive2d = vi.fn();
		runtimeWindow.loadlive2d = loadlive2d;
		const engine = new Live2DEngine(canvas);

		await engine.loadModel(
			"/pio/models/miku/miku.model3.json",
			defaultOptions(),
		);
		const app = appInstances[0];

		const onExpressionsChange = vi.fn();
		await engine.loadModel(
			"/pio/models/legacy/miku.model.json",
			defaultOptions({ onExpressionsChange }),
		);

		expect(loadCubism2Runtime).toHaveBeenCalledTimes(1);
		expect(app.stage.removeChild).toHaveBeenCalledWith(oldModel);
		expect(oldModel.destroy).toHaveBeenCalledWith(DESTROY_OPTIONS);
		expect(app.destroy).toHaveBeenCalledWith(false, DESTROY_OPTIONS);
		expect(loadlive2d).toHaveBeenCalledWith(
			"pio",
			"/pio/models/legacy/miku.model.json",
		);
		expect(engine.current).toBeNull();
		expect(onExpressionsChange).toHaveBeenCalledWith(false);
	});

	it("loadlive2d 不可用时抛出明确错误", async () => {
		const canvas = createCanvas();
		const engine = new Live2DEngine(canvas);

		await expect(
			engine.loadModel(
				"/pio/models/legacy/miku.model.json",
				defaultOptions(),
			),
		).rejects.toThrow("l2d.js runtime is not available");
	});
});
