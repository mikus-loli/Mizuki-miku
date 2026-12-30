/**
 * 统一的 Swup 就绪等待助手。
 *
 * @swup/astro 不会派发 swup:enable 事件，各脚本只能轮询等待 window.swup。
 * 该模块集中封装轮询、超时与取消逻辑，避免各处重复手写 setInterval 样板，
 * 并确保组件销毁时可以彻底清理定时器。
 */

export type SwupInstance = NonNullable<Window["swup"]>;

export interface OnSwupReadyOptions {
	/** 轮询间隔（毫秒），默认 50。 */
	intervalMs?: number;
	/** 最长等待时间（毫秒），默认 2000。 */
	timeoutMs?: number;
}

/**
 * 等待 Swup 就绪后执行回调。
 *
 * - 若 window.swup.hooks 已就绪，同步执行回调并返回空操作清理函数；
 * - 否则按 intervalMs 轮询，命中后立即清理 interval/timeout 并执行回调；
 * - 超过 timeoutMs 自动放弃并停止轮询；
 * - 调用返回的 cancel() 会立即清理定时器，回调不会再触发。
 */
export function onSwupReady(
	callback: (swup: SwupInstance) => void,
	options: OnSwupReadyOptions = {},
): () => void {
	if (typeof window === "undefined") {
		return () => {};
	}

	const { intervalMs = 50, timeoutMs = 2000 } = options;
	const readySwup = window.swup;
	if (readySwup?.hooks) {
		callback(readySwup);
		return () => {};
	}

	let settled = false;
	let intervalId: ReturnType<typeof setInterval> | null = null;
	let timeoutId: ReturnType<typeof setTimeout> | null = null;

	const stop = (): void => {
		if (intervalId !== null) {
			clearInterval(intervalId);
			intervalId = null;
		}
		if (timeoutId !== null) {
			clearTimeout(timeoutId);
			timeoutId = null;
		}
	};

	const checkReady = (): void => {
		if (settled) {
			return;
		}
		const swup = window.swup;
		if (!swup?.hooks) {
			return;
		}
		settled = true;
		stop();
		callback(swup);
	};

	intervalId = setInterval(checkReady, intervalMs);
	timeoutId = setTimeout(() => {
		settled = true;
		stop();
	}, timeoutMs);

	return () => {
		settled = true;
		stop();
	};
}
