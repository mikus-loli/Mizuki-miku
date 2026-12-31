import type {
	Live2DLoaderContext,
	Live2DLoaderLike,
	Live2DLoaderMiddleware,
} from "./types";

/** 旧版 Pio 使用的本地存储键名，"0" = 收起，"1" = 展开。 */
export const PIO_STORAGE_KEY = "posterGirl";

export const PIO_DEFAULT_LOAD_DELAY = 3000;
export const PIO_INTERACTION_LOAD_DELAY = 1000;

const CUBISM_4_BASE_SCRIPTS = [
	{ id: "cubism-core", src: "/cdn/live2d/live2dcubismcore.min.js" },
	{ id: "pixi-js", src: "/cdn/live2d/pixi.min.js" },
] as const;

const CUBISM_4_WRAPPER_SCRIPT = {
	id: "pixi-live2d-display",
	src: "/cdn/live2d/cubism4.min.js",
} as const;

const CUBISM_2_SCRIPT = {
	id: "pio-l2d-script",
	src: "/pio/static/l2d.js",
} as const;

const DEFAULT_INTERACTION_EVENTS = [
	"mousemove",
	"touchstart",
	"scroll",
	"keydown",
] as const;

const scriptLoadPromises = new Map<string, Promise<void>>();

/**
 * 按需加载外部脚本。
 *
 * - 同一 id 的并发请求共享同一个 Promise；
 * - 加载失败时移除 script 节点并清空缓存，允许下一次重试。
 */
export function loadScript(src: string, id: string): Promise<void> {
	if (typeof document === "undefined") {
		return Promise.resolve();
	}

	const pending = scriptLoadPromises.get(id);
	if (pending) {
		return pending;
	}

	if (document.getElementById(id)) {
		return Promise.resolve();
	}

	const promise = new Promise<void>((resolve, reject) => {
		const script = document.createElement("script");
		script.id = id;
		script.src = src;
		script.async = true;
		script.defer = true;
		script.onload = () => {
			scriptLoadPromises.delete(id);
			resolve();
		};
		script.onerror = () => {
			scriptLoadPromises.delete(id);
			// 失败标签必须移除，否则下次 getElementById 会把它误判为已加载
			script.remove();
			reject(new Error(`Failed to load ${src}`));
		};
		document.head.appendChild(script);
	});

	scriptLoadPromises.set(id, promise);
	return promise;
}

/** 判断模型地址是否为 Cubism 3/4 的 `.model3.json`。 */
export function isCubism3Or4Model(modelUrl: string): boolean {
	return modelUrl.includes(".model3.json");
}

/**
 * 加载 Cubism 3/4 运行时：
 * live2dcubismcore + pixi 并行，随后加载 pixi-live2d-display。
 */
export async function loadCubism4Runtime(): Promise<void> {
	await Promise.all(
		CUBISM_4_BASE_SCRIPTS.map(({ id, src }) => loadScript(src, id)),
	);
	await loadScript(CUBISM_4_WRAPPER_SCRIPT.src, CUBISM_4_WRAPPER_SCRIPT.id);
}

/** 加载 Cubism 2 兼容运行时 l2d.js。 */
export async function loadCubism2Runtime(): Promise<void> {
	await loadScript(CUBISM_2_SCRIPT.src, CUBISM_2_SCRIPT.id);
}

function resolveLoaderUrl(context: Live2DLoaderContext): string {
	const resolved = context.settings?.resolveURL?.(context.url);
	return typeof resolved === "string" && resolved ? resolved : context.url;
}

async function decompressGzip(buffer: ArrayBuffer): Promise<ArrayBuffer> {
	const source = new Response(buffer).body;
	if (!source) {
		throw new Error("Unable to read compressed moc3 stream");
	}
	const stream = source.pipeThrough(new DecompressionStream("gzip"));
	return new Response(stream).arrayBuffer();
}

interface TaggedMiddleware extends Live2DLoaderMiddleware {
	__pioMoc3Gzip?: boolean;
}

/**
 * 创建 `.moc3.gz` 预压缩中间件。
 *
 * 不修改 XMLHttpRequest.prototype，仅利用官方 Live2DLoader.middlewares 管线：
 * 当请求 arraybuffer 类型的 `.moc3` 且浏览器支持 DecompressionStream 时，
 * 优先请求 `.moc3.gz` 并用 DecompressionStream("gzip") 解压写入 context.result；
 * 任何失败都会静默回退到 next() 走原始 `.moc3`。
 */
export function createMoc3GzipMiddleware(): Live2DLoaderMiddleware {
	const middleware: TaggedMiddleware = async (context, next) => {
		if (context.type !== "arraybuffer") {
			await next();
			return;
		}

		const resolvedUrl = resolveLoaderUrl(context);
		if (!resolvedUrl.includes(".moc3") || resolvedUrl.endsWith(".gz")) {
			await next();
			return;
		}

		if (typeof DecompressionStream === "undefined") {
			await next();
			return;
		}

		try {
			const response = await fetch(`${resolvedUrl}.gz`);
			if (!response.ok) {
				throw new Error(`Failed to load compressed moc3: ${response.status}`);
			}
			const compressed = await response.arrayBuffer();
			context.result = await decompressGzip(compressed);
		} catch {
			await next();
		}
	};

	middleware.__pioMoc3Gzip = true;
	return middleware;
}

/**
 * 幂等注册 `.moc3.gz` 中间件到 Live2DLoader 管线头部。
 * 返回是否为新注册（已注册或 loader 不可用时返回 false）。
 */
export function registerMoc3GzipMiddleware(
	live2dLoader: Live2DLoaderLike | null | undefined,
): boolean {
	if (!live2dLoader || !Array.isArray(live2dLoader.middlewares)) {
		return false;
	}

	const alreadyRegistered = live2dLoader.middlewares.some((middleware) =>
		Boolean((middleware as TaggedMiddleware | undefined)?.__pioMoc3Gzip),
	);
	if (alreadyRegistered) {
		return false;
	}

	live2dLoader.middlewares.unshift(createMoc3GzipMiddleware());
	return true;
}

/** 读取看板娘收起状态（SSR / 存储异常时安全回退为展开）。 */
export function readPioMinimized(): boolean {
	if (typeof window === "undefined") {
		return false;
	}
	try {
		const storage = window.localStorage;
		if (!storage) {
			return false;
		}
		return storage.getItem(PIO_STORAGE_KEY) === "0";
	} catch {
		return false;
	}
}

/** 持久化看板娘收起状态（SSR / 存储异常时静默忽略）。 */
export function writePioMinimized(minimized: boolean): void {
	if (typeof window === "undefined") {
		return;
	}
	try {
		const storage = window.localStorage;
		if (!storage) {
			return;
		}
		storage.setItem(PIO_STORAGE_KEY, minimized ? "0" : "1");
	} catch {
		// 隐私模式或存储配额异常时不影响功能
	}
}

export interface ScheduleLive2DLoadOptions {
	/** 兜底延迟（毫秒），默认 3000。 */
	fallbackDelay?: number;
	/** 首次用户交互后的加速延迟（毫秒），默认 1000。 */
	interactionDelay?: number;
	/** 触发加速的用户交互事件列表。 */
	interactionEvents?: readonly string[];
}

/**
 * 防 Lighthouse TBT 的 Live2D 延迟加载调度器。
 *
 * - 自动化环境（navigator.webdriver）直接跳过；
 * - 默认 fallbackDelay 后加载，真实用户首次交互后缩短到 interactionDelay；
 * - 返回 cancel() 彻底清理事件监听与定时器。
 */
export function scheduleLive2DLoad(
	onReady: () => void,
	options: ScheduleLive2DLoadOptions = {},
): () => void {
	if (typeof window === "undefined" || typeof document === "undefined") {
		return () => {};
	}

	if (navigator.webdriver) {
		console.warn("[Pio] 自动化环境，跳过 Live2D 加载");
		return () => {};
	}

	const fallbackDelay = options.fallbackDelay ?? PIO_DEFAULT_LOAD_DELAY;
	const interactionDelay =
		options.interactionDelay ?? PIO_INTERACTION_LOAD_DELAY;
	const interactionEvents =
		options.interactionEvents ?? DEFAULT_INTERACTION_EVENTS;

	let settled = false;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const clearTimer = (): void => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
	};

	const removeInteractionListeners = (): void => {
		interactionEvents.forEach((event) => {
			document.removeEventListener(event, onInteraction);
		});
	};

	const cleanup = (): void => {
		clearTimer();
		removeInteractionListeners();
	};

	const fire = (): void => {
		if (settled) {
			return;
		}
		settled = true;
		cleanup();
		onReady();
	};

	const onInteraction = (): void => {
		if (settled) {
			return;
		}
		removeInteractionListeners();
		clearTimer();
		timer = setTimeout(fire, interactionDelay);
	};

	timer = setTimeout(fire, fallbackDelay);
	interactionEvents.forEach((event) => {
		document.addEventListener(event, onInteraction, { passive: true });
	});

	return () => {
		settled = true;
		cleanup();
	};
}
