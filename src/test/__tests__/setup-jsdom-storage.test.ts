import { describe, expect, it } from "vitest";

import { bindJsdomStorage } from "../setup-jsdom-storage";

function createStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.has(key) ? (map.get(key) as string) : null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
	};
}

describe("bindJsdomStorage", () => {
	it("在 Node 26 原生 getter 存在时不触发旧 getter 并绑定可用的 Storage", () => {
		let getterCalls = 0;
		const target: Record<string, unknown> = {};
		Object.defineProperty(target, "localStorage", {
			configurable: true,
			enumerable: true,
			get() {
				getterCalls++;
				return undefined;
			},
		});
		Object.defineProperty(target, "sessionStorage", {
			configurable: true,
			enumerable: true,
			get() {
				getterCalls++;
				return undefined;
			},
		});

		const fakeLocal = createStorage();
		const fakeSession = createStorage();
		const result = bindJsdomStorage(target, {
			localStorage: fakeLocal,
			sessionStorage: fakeSession,
		});

		expect(result).toBe(true);
		expect(getterCalls).toBe(0);

		const local = target.localStorage as Storage;
		const session = target.sessionStorage as Storage;
		expect(local).toBe(fakeLocal);
		expect(session).toBe(fakeSession);

		local.setItem("k", "v");
		expect(local.getItem("k")).toBe("v");
		local.clear();
		expect(local.getItem("k")).toBeNull();
		session.setItem("s", "1");
		expect(session.getItem("s")).toBe("1");

		const localDescriptor = Object.getOwnPropertyDescriptor(
			target,
			"localStorage",
		);
		expect(localDescriptor?.configurable).toBe(true);
		expect(localDescriptor?.writable).toBe(true);
		const sessionDescriptor = Object.getOwnPropertyDescriptor(
			target,
			"sessionStorage",
		);
		expect(sessionDescriptor?.configurable).toBe(true);
		expect(sessionDescriptor?.writable).toBe(true);

		// 模拟测试中 Object.defineProperty(window, "localStorage", ...) 覆盖抛错场景
		expect(() => {
			Object.defineProperty(target, "localStorage", {
				configurable: true,
				get() {
					throw new Error("SecurityError");
				},
			});
		}).not.toThrow();
		expect(() => target.localStorage).toThrow("SecurityError");
	});

	it("jsdomWindow 为 undefined 时安全返回 false", () => {
		const target = {};
		expect(bindJsdomStorage(target, undefined)).toBe(false);
	});

	it("当前测试环境的 globalThis 与 window 均已绑定可用的 Storage", () => {
		expect(globalThis.localStorage).toBeInstanceOf(Storage);
		expect(window.localStorage).toBeInstanceOf(Storage);
		expect(globalThis.sessionStorage).toBeInstanceOf(Storage);
		expect(window.sessionStorage).toBeInstanceOf(Storage);

		globalThis.localStorage.setItem("setup-test", "1");
		expect(globalThis.localStorage.getItem("setup-test")).toBe("1");
		expect(window.localStorage.getItem("setup-test")).toBe("1");
		globalThis.localStorage.clear();
		expect(window.localStorage.getItem("setup-test")).toBeNull();
	});
});
