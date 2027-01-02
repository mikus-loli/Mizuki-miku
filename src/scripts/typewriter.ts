/**
 * 打字机文本动画模块
 *
 * 将实例 WeakMap 与换页监听守卫挂在 `window.__mizukiTypewriterState`：
 * - 生产构建中 Astro 会将较小的组件 `<script>` 内联成无 `src` 的 `<script type="module">`，
 *   `@swup/astro` 的 `SwupScriptsPlugin` 每次换页都会重新克隆执行内联模块，产生全新模块作用域；
 * - 若注册表仅存在模块局部变量中，每次换页都会新建空 WeakMap 并重复创建定时器；
 * - 通过 `window` 级单例状态，即使脚本被重复执行或多次触发 `astro:after-swap`，
 *   `<main>` 外的持久节点仍复用唯一存活实例，而移出 DOM 的节点（`!element.isConnected`）
 *   会在下次定时回调时自动销毁。
 */

const TYPEWRITER_SELECTOR = ".typewriter";

interface TypewriterInstanceHandle {
	isDestroyed: () => boolean;
	destroy: () => void;
}

interface GlobalTypewriterState {
	instances: WeakMap<HTMLElement, TypewriterInstanceHandle>;
	afterSwapHandler?: EventListener;
}

const fallbackState: GlobalTypewriterState = {
	instances: new WeakMap(),
};

function getGlobalState(): GlobalTypewriterState {
	if (typeof window === "undefined") {
		return fallbackState;
	}
	if (!window.__mizukiTypewriterState) {
		window.__mizukiTypewriterState = {
			instances: new WeakMap(),
		};
	}
	return window.__mizukiTypewriterState;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
	if (raw === undefined) {
		return fallback;
	}
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export class TypewriterEffect implements TypewriterInstanceHandle {
	private element: HTMLElement;
	private texts: string[];
	private currentTextIndex = 0;
	private speed: number;
	private deleteSpeed: number;
	private pauseTime: number;
	private currentIndex = 0;
	private isDeleting = false;
	private timeoutId: number | null = null;
	private destroyed = false;

	constructor(element: HTMLElement) {
		this.element = element;
		const textData = element.dataset.text || "";

		// 尝试解析为 JSON 数组，如果失败则作为单个字符串处理
		try {
			const parsed: unknown = JSON.parse(textData);
			this.texts = Array.isArray(parsed)
				? parsed.map((item) => String(item))
				: [textData];
		} catch {
			this.texts = [textData];
		}

		this.speed = parsePositiveInt(element.dataset.speed, 100);
		this.deleteSpeed = parsePositiveInt(element.dataset.deleteSpeed, 50);
		this.pauseTime = parsePositiveInt(element.dataset.pauseTime, 2000);

		// 如果有多条文本且未启用打字机效果，随机显示一条
		if (this.texts.length > 1 && !this.isTypewriterEnabled()) {
			this.showRandomText();
		} else {
			this.start();
		}
	}

	private isTypewriterEnabled(): boolean {
		// 检查是否有打字机相关的数据属性
		return (
			this.element.dataset.speed !== undefined ||
			this.element.dataset.deleteSpeed !== undefined ||
			this.element.dataset.pauseTime !== undefined
		);
	}

	private showRandomText(): void {
		const randomIndex = Math.floor(Math.random() * this.texts.length);
		this.element.textContent = this.texts[randomIndex];
	}

	private start(): void {
		if (this.texts.length === 0) {
			return;
		}
		this.type();
	}

	private getCurrentText(): string {
		return this.texts[this.currentTextIndex] || "";
	}

	private scheduleNext(delay: number): void {
		if (this.destroyed) {
			return;
		}
		this.timeoutId = window.setTimeout(() => {
			this.timeoutId = null;
			this.type();
		}, delay);
	}

	private type(): void {
		// 已销毁或节点已被换页移出文档时，立即终止定时器链
		if (this.destroyed || !this.element.isConnected) {
			this.destroy();
			return;
		}

		const currentText = this.getCurrentText();

		if (this.isDeleting) {
			// 删除字符
			if (this.currentIndex > 0) {
				this.currentIndex--;
				this.element.textContent = currentText.substring(
					0,
					this.currentIndex,
				);
				this.scheduleNext(this.deleteSpeed);
			} else {
				// 删除完成，切换到下一条文本
				this.isDeleting = false;
				this.currentTextIndex =
					(this.currentTextIndex + 1) % this.texts.length;
				this.scheduleNext(this.speed);
			}
		} else {
			// 添加字符
			if (this.currentIndex < currentText.length) {
				this.currentIndex++;
				this.element.textContent = currentText.substring(
					0,
					this.currentIndex,
				);
				this.scheduleNext(this.speed);
			} else {
				// 打字完成，暂停后开始删除（如果有多条文本）
				if (this.texts.length > 1) {
					this.isDeleting = true;
					this.scheduleNext(this.pauseTime);
				} else {
					// 如果只有一条空文本，使用不间断空格保持布局高度
					if (this.texts.length === 1 && this.texts[0] === "") {
						this.element.textContent = "\u00A0";
					}
				}
			}
		}
	}

	public isDestroyed(): boolean {
		return this.destroyed;
	}

	public destroy(): void {
		this.destroyed = true;
		if (this.timeoutId !== null) {
			clearTimeout(this.timeoutId);
			this.timeoutId = null;
		}
		const { instances } = getGlobalState();
		if (instances.get(this.element) === this) {
			instances.delete(this.element);
		}
	}
}

/**
 * 获取指定元素当前绑定的存活打字机实例（供外部或测试查询）。
 */
export function getTypewriterInstance(
	element: HTMLElement,
): TypewriterInstanceHandle | undefined {
	const existing = getGlobalState().instances.get(element);
	if (!existing || existing.isDestroyed()) {
		return undefined;
	}
	return existing;
}

/**
 * 销毁指定元素上的打字机实例。
 */
export function destroyTypewriter(element: HTMLElement): void {
	const existing = getGlobalState().instances.get(element);
	if (existing) {
		existing.destroy();
	}
}

/**
 * 初始化容器内所有尚未绑定存活实例的 `.typewriter` 元素（幂等防重入）。
 */
export function initTypewriters(root: ParentNode = document): void {
	const { instances } = getGlobalState();
	const typewriterElements =
		root.querySelectorAll<HTMLElement>(TYPEWRITER_SELECTOR);
	typewriterElements.forEach((element) => {
		const existing = instances.get(element);
		if (existing && !existing.isDestroyed()) {
			return;
		}
		const instance = new TypewriterEffect(element);
		if (!instance.isDestroyed()) {
			instances.set(element, instance);
		}
	});
}

/**
 * 销毁容器内所有打字机实例。
 */
export function destroyAllTypewriters(root: ParentNode = document): void {
	const typewriterElements =
		root.querySelectorAll<HTMLElement>(TYPEWRITER_SELECTOR);
	typewriterElements.forEach((element) => {
		destroyTypewriter(element);
	});
}

/**
 * 注册首屏与 Swup 换页（`astro:after-swap`）初始化钩子（跨内联模块重载幂等）。
 */
export function setupTypewriter(): void {
	if (typeof document === "undefined") {
		return;
	}

	if (document.readyState === "loading") {
		document.addEventListener(
			"DOMContentLoaded",
			() => {
				initTypewriters();
			},
			{ once: true },
		);
	} else {
		initTypewriters();
	}

	const state = getGlobalState();
	if (!state.afterSwapHandler) {
		const handler: EventListener = () => {
			initTypewriters();
		};
		state.afterSwapHandler = handler;
		document.addEventListener("astro:after-swap", handler);
	}
}

/**
 * 解绑全局换页监听并销毁所有实例（供测试清理使用）。
 */
export function resetTypewriterForTests(): void {
	if (typeof document === "undefined") {
		return;
	}
	destroyAllTypewriters(document);
	const state = getGlobalState();
	if (state.afterSwapHandler) {
		document.removeEventListener("astro:after-swap", state.afterSwapHandler);
		delete state.afterSwapHandler;
	}
	if (typeof window !== "undefined") {
		delete window.__mizukiTypewriterState;
	}
}
