class CodeBlockCollapser {
	processedBlocks: WeakSet<Element>;
	observer: MutationObserver | null;
	themeObserver: MutationObserver | null;
	isThemeChanging: boolean;
	isDestroyed: boolean;
	debug: boolean;

	// 定时器 / 动画帧引用，destroy() 时统一清理
	debounceTimer: ReturnType<typeof setTimeout> | null;
	restoreTimer: ReturnType<typeof setTimeout> | null;
	restoreRafId: number | null;
	swupTimers: Set<ReturnType<typeof setTimeout>>;
	swupRetryInterval: ReturnType<typeof setInterval> | null;
	swupRetryTimeout: ReturnType<typeof setTimeout> | null;

	constructor() {
		this.processedBlocks = new WeakSet();
		this.observer = null;
		this.themeObserver = null;
		this.isThemeChanging = false;
		this.isDestroyed = false;
		this.debug = false; // 设置为 true 启用调试日志
		this.debounceTimer = null;
		this.restoreTimer = null;
		this.restoreRafId = null;
		this.swupTimers = new Set();
		this.swupRetryInterval = null;
		this.swupRetryTimeout = null;
		this.init();
	}

	log(...args: unknown[]): void {
		if (this.debug) {
			// eslint-disable-next-line no-console
			console.log("[CodeBlockCollapser]", ...args);
		}
	}

	init(): void {
		this.log("Initializing...");
		if (document.readyState === "loading") {
			document.addEventListener("DOMContentLoaded", () => {
				this.log("DOMContentLoaded - setting up code blocks");
				this.setupCodeBlocks();
			});
		} else {
			this.log("Document already loaded - setting up code blocks");
			this.setupCodeBlocks();
		}
		this.observePageChanges();
		this.setupThemeChangeListener();
	}

	/**
	 * 调度一个可被 destroy() 统一清理的定时器
	 */
	scheduleSwupTimer(fn: () => void, delay: number): void {
		const timer = setTimeout(() => {
			this.swupTimers.delete(timer);
			fn();
		}, delay);
		this.swupTimers.add(timer);
	}

	cancelRestoreRaf(): void {
		if (this.restoreRafId !== null) {
			cancelAnimationFrame(this.restoreRafId);
			this.restoreRafId = null;
		}
	}

	clearSwupTimers(): void {
		this.swupTimers.forEach((timer) => clearTimeout(timer));
		this.swupTimers.clear();

		if (this.swupRetryInterval) {
			clearInterval(this.swupRetryInterval);
			this.swupRetryInterval = null;
		}
		if (this.swupRetryTimeout) {
			clearTimeout(this.swupRetryTimeout);
			this.swupRetryTimeout = null;
		}
	}

	setupThemeChangeListener(): void {
		// 避免重复注册 observer
		if (this.themeObserver) {
			this.themeObserver.disconnect();
			this.themeObserver = null;
		}

		// 监听主题切换，在切换期间暂停 observer 和优化性能
		this.themeObserver = new MutationObserver(
			(mutations: MutationRecord[]) => {
				for (const mutation of mutations) {
					if (
						mutation.type === "attributes" &&
						(mutation.attributeName === "class" ||
							mutation.attributeName === "data-theme")
					) {
						const isTransitioning: boolean =
							document.documentElement.classList.contains(
								"is-theme-transitioning",
							);

						if (isTransitioning && !this.isThemeChanging) {
							this.isThemeChanging = true;

							// 取消尚未执行的恢复动画帧与定时器
							this.cancelRestoreRaf();
							if (this.restoreTimer) {
								clearTimeout(this.restoreTimer);
								this.restoreTimer = null;
							}

							// 断开 observer 以避免在主题切换时进行不必要的检查
							this.disconnectObserver();
							this.clearDebounceTimer();

							// 性能优化：临时禁用代码块的动画和过渡
							document
								.querySelectorAll(".expressive-code")
								.forEach((block: Element) => {
									(block as HTMLElement).style.transition =
										"none";
								});
						} else if (
							!isTransitioning &&
							this.isThemeChanging
						) {
							this.isThemeChanging = false;

							// 清理旧的恢复动画帧与定时器，避免叠加或泄漏
							this.cancelRestoreRaf();
							if (this.restoreTimer) {
								clearTimeout(this.restoreTimer);
								this.restoreTimer = null;
							}

							// 等待主题切换完全结束后再恢复
							this.restoreRafId = requestAnimationFrame(() => {
								this.restoreRafId = null;
								if (this.isDestroyed || this.isThemeChanging) {
									return;
								}

								// 恢复代码块的过渡效果
								document
									.querySelectorAll(".expressive-code")
									.forEach((block: Element) => {
										(block as HTMLElement).style.transition =
											"";
									});

								// 重新连接 observer
								if (this.restoreTimer) {
									clearTimeout(this.restoreTimer);
									this.restoreTimer = null;
								}
								this.restoreTimer = setTimeout(() => {
									this.restoreTimer = null;
									if (
										this.isDestroyed ||
										this.isThemeChanging
									) {
										return;
									}
									this.observePageChanges();
								}, 50);
							});
						}
						break;
					}
				}
			},
		);

		this.themeObserver.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["class", "data-theme"],
		});
	}

	setupCodeBlocks(): void {
		requestAnimationFrame(() => {
			const codeBlocks = document.querySelectorAll(".expressive-code");
			this.log(`Found ${codeBlocks.length} code blocks to process`);

			codeBlocks.forEach((codeBlock: Element, index: number) => {
				if (!this.processedBlocks.has(codeBlock)) {
					this.log(`Enhancing code block ${index + 1}`);
					this.enhanceCodeBlock(codeBlock as HTMLElement);
					this.processedBlocks.add(codeBlock);
				} else {
					this.log(`Code block ${index + 1} already processed`);
				}
			});
		});
	}

	enhanceCodeBlock(codeBlock: HTMLElement): void {
		const frame = codeBlock.querySelector(".frame");
		if (!frame) {
			this.log("No frame found in code block, skipping");
			return;
		}

		if (frame.classList.contains("has-title")) {
			this.log("Code block has title, skipping collapse feature");
			return;
		}

		if (frame.querySelector(":scope > .collapse-toggle-btn")) {
			this.log("Collapse button already exists, skipping");
			return;
		}

		this.log("Adding collapse feature to code block");
		codeBlock.classList.add("collapsible", "expanded");

		const toggleBtn = this.createToggleButton();
		frame.appendChild(toggleBtn);

		this.bindToggleEvents(codeBlock, toggleBtn);
	}

	createToggleButton(): HTMLButtonElement {
		const button = document.createElement("button");
		button.className = "collapse-toggle-btn";
		button.type = "button";
		button.setAttribute("aria-label", "折叠/展开代码块");

		button.innerHTML = `
      <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <g fill="none">
          <path d="M24 0v24H0V0zM12.593 23.258l-.011.002l-.071.035l-.02.004l-.014-.004l-.071-.035q-.016-.005-.024.005l-.004.01l-.017.428l.005.02l.01.013l.104.074l.015.004l.012-.004l.104-.074l.012-.016l.004-.017l-.017-.427q-.004-.016-.017-.018m.265-.113l-.013.002l-.185.093l-.01.01l-.003.011l.018.43l.005.012l.008.007l.201.093q.019.005.029-.008l.004-.014l-.034-.614q-.005-.019-.02-.022m-.715.002a.02.02 0 0 0-.027.006l-.006.014l-.034.614q.001.018.017.024l.015-.002l.201-.093l.01-.008l.004-.011l.017-.43l-.003-.012l-.01-.01z"></path>
          <path fill="currentColor" d="m12 16.172l-4.95-4.95a1 1 0 1 0-1.414 1.414l5.657 5.657a1 1 0 0 0 1.414 0l5.657-5.657a1 1 0 0 0-1.414-1.414z"></path>
        </g>
      </svg>
    `;

		return button;
	}

	bindToggleEvents(codeBlock: HTMLElement, button: HTMLButtonElement): void {
		button.addEventListener("click", (e: MouseEvent) => {
			e.preventDefault();
			e.stopPropagation();
			this.toggleCollapse(codeBlock);
		});

		button.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				this.toggleCollapse(codeBlock);
			}
		});
	}

	toggleCollapse(codeBlock: HTMLElement): void {
		const isCollapsed: boolean = codeBlock.classList.contains("collapsed");

		requestAnimationFrame(() => {
			if (isCollapsed) {
				codeBlock.classList.remove("collapsed");
				codeBlock.classList.add("expanded");
			} else {
				codeBlock.classList.remove("expanded");
				codeBlock.classList.add("collapsed");
			}
		});

		const event = new CustomEvent("codeBlockToggle", {
			detail: { collapsed: !isCollapsed, element: codeBlock },
		});
		document.dispatchEvent(event);
	}

	disconnectObserver(): void {
		if (this.observer) {
			this.observer.disconnect();
			this.observer = null;
		}
	}

	clearDebounceTimer(): void {
		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}
	}

	observePageChanges(): void {
		// 如果正在主题切换，不要重新连接
		if (this.isThemeChanging) {
			return;
		}

		// 断开现有的 observer 与待执行防抖
		this.disconnectObserver();
		this.clearDebounceTimer();

		this.observer = new MutationObserver((mutations: MutationRecord[]) => {
			// 如果正在主题切换，忽略所有变化
			if (this.isThemeChanging) {
				return;
			}

			let shouldReinit: boolean = false;

			// 外层循环：遍历所有变动
			for (const mutation of mutations) {
				if (
					mutation.type === "childList" &&
					mutation.addedNodes.length > 0
				) {
					// 内层循环：遍历新增节点
					for (const node of mutation.addedNodes) {
						// 只检查元素节点 (nodeType 1)
						if (node.nodeType === Node.ELEMENT_NODE) {
							const element = node as Element;
							if (
								element.classList.contains(
									"expressive-code",
								) ||
								(element.getElementsByClassName &&
									element.getElementsByClassName(
										"expressive-code",
									).length > 0)
							) {
								shouldReinit = true;
								break;
							}
						}
					}
				}
				if (shouldReinit) {
					break;
				}
			}

			if (shouldReinit) {
				this.clearDebounceTimer();
				this.debounceTimer = setTimeout(() => {
					this.debounceTimer = null;
					this.setupCodeBlocks();
				}, 30);
			}
		});

		// 尽量缩小观察目标：优先主内容容器，找不到再回退 body
		const target: Element =
			document.querySelector("main") ??
			document.querySelector("#swup-container") ??
			document.body;

		this.observer.observe(target, {
			childList: true,
			subtree: true,
		});
	}

	destroy(): void {
		this.isDestroyed = true;
		this.disconnectObserver();
		if (this.themeObserver) {
			this.themeObserver.disconnect();
			this.themeObserver = null;
		}
		this.clearDebounceTimer();
		this.cancelRestoreRaf();
		if (this.restoreTimer) {
			clearTimeout(this.restoreTimer);
			this.restoreTimer = null;
		}
		this.clearSwupTimers();
		this.processedBlocks = new WeakSet();
	}

	// 公共API方法
	collapseAll(): void {
		const allBlocks = document.querySelectorAll(
			".expressive-code.expanded",
		);
		allBlocks.forEach((block: Element) => {
			this.toggleCollapse(block as HTMLElement);
		});
	}

	expandAll(): void {
		const allBlocks = document.querySelectorAll(
			".expressive-code.collapsed",
		);
		allBlocks.forEach((block: Element) => {
			this.toggleCollapse(block as HTMLElement);
		});
	}
}

const codeBlockCollapser = new CodeBlockCollapser();

window.CodeBlockCollapser = CodeBlockCollapser;
window.codeBlockCollapser = codeBlockCollapser;

// 设置 Swup 钩子的函数
function setupSwupHooks(): boolean {
	if (window.swup) {
		codeBlockCollapser.log("Setting up Swup hooks");

		// 监听 page:view 事件
		window.swup.hooks.on("page:view", () => {
			codeBlockCollapser.log(
				"Swup page:view event - reinitializing code blocks",
			);
			// 页面切换后重置 processedBlocks，确保新页面的代码块被处理
			codeBlockCollapser.processedBlocks = new WeakSet();
			codeBlockCollapser.scheduleSwupTimer(() => {
				codeBlockCollapser.setupCodeBlocks();
			}, 100);
		});

		// 监听 content:replace 事件（更早触发）
		window.swup.hooks.on("content:replace", () => {
			codeBlockCollapser.log(
				"Swup content:replace event - preparing for reinitialization",
			);
			// Swup 会 replaceWith 替换 <main>，立即把 observer 迁移到新容器
			codeBlockCollapser.observePageChanges();
			// 内容替换时也重置，确保不会因为缓存而跳过处理
			codeBlockCollapser.processedBlocks = new WeakSet();
			codeBlockCollapser.scheduleSwupTimer(() => {
				codeBlockCollapser.setupCodeBlocks();
			}, 50);
		});

		return true;
	}
	return false;
}

// 尝试立即设置 Swup 钩子
if (!setupSwupHooks()) {
	// Swup 尚未初始化时用短轮询等待（@swup/astro 不派发 swup:enable）
	codeBlockCollapser.log("Swup not ready, waiting for initialization");

	codeBlockCollapser.swupRetryInterval = setInterval(() => {
		if (setupSwupHooks()) {
			codeBlockCollapser.log("Swup hooks set up successfully via retry");
			if (codeBlockCollapser.swupRetryInterval) {
				clearInterval(codeBlockCollapser.swupRetryInterval);
				codeBlockCollapser.swupRetryInterval = null;
			}
		}
	}, 100);

	// 最多重试 20 次（2 秒）
	codeBlockCollapser.swupRetryTimeout = setTimeout(() => {
		if (codeBlockCollapser.swupRetryInterval) {
			clearInterval(codeBlockCollapser.swupRetryInterval);
			codeBlockCollapser.swupRetryInterval = null;
		}
		codeBlockCollapser.swupRetryTimeout = null;
	}, 2000);
}

export { CodeBlockCollapser };
