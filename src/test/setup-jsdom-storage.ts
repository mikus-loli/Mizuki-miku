/**
 * Vitest jsdom 环境下 localStorage / sessionStorage 绑定修复。
 *
 * 背景：Node 26 默认在 globalThis 上定义了原生 localStorage / sessionStorage
 * getter（未传 --localstorage-file 时返回 undefined 并输出 ExperimentalWarning）。
 * Vitest 4 的 jsdom 环境在填充 global 时对已存在的 key 只覆盖 KEYS 白名单，
 * 而白名单缺少 "localStorage" / "sessionStorage"，导致 jsdom 的 Storage 实现被跳过，
 * globalThis.localStorage 与 window.localStorage 均为 undefined。
 *
 * 解决：在 setup 阶段用 Object.defineProperty 直接写入 jsdom window 的 Storage 实例。
 * 不读取 target 上原有属性，避免触发 Node 26 原生 getter 与告警；
 * 描述符保持 writable/configurable，以兼容 vi.spyOn / Object.defineProperty 覆盖与 Vitest teardown。
 */

interface JsdomStorageWindow {
	localStorage?: Storage;
	sessionStorage?: Storage;
}

interface JsdomGlobalLike {
	jsdom?: {
		window?: JsdomStorageWindow;
	};
}

function defineStorage(
	target: object,
	key: "localStorage" | "sessionStorage",
	value: Storage | undefined,
): boolean {
	if (!value) {
		return false;
	}
	Object.defineProperty(target, key, {
		value,
		writable: true,
		configurable: true,
		enumerable: true,
	});
	return true;
}

/**
 * 将 jsdom window 的 localStorage / sessionStorage 绑定到 target 上。
 * @returns 是否成功绑定了 localStorage（jsdomWindow 缺失或没有 localStorage 时返回 false）
 */
export function bindJsdomStorage(
	target: object,
	jsdomWindow: JsdomStorageWindow | undefined,
): boolean {
	if (!jsdomWindow?.localStorage) {
		return false;
	}
	defineStorage(target, "sessionStorage", jsdomWindow.sessionStorage);
	return defineStorage(target, "localStorage", jsdomWindow.localStorage);
}

const jsdomGlobal = globalThis as typeof globalThis & JsdomGlobalLike;
bindJsdomStorage(globalThis, jsdomGlobal.jsdom?.window);
