/**
 * 主题切换综合性能优化器
 *
 * 整合功能：
 * 1. 代码块过渡行为（hide-during-transition 类）
 * 2. 重型元素优化（临时禁用动画、隐藏屏幕外元素、GPU 加速）
 *
 * 核心优化策略：
 * - 主题切换期间临时禁用重型元素动画和过渡
 * - 强制 GPU 合成层，减少重绘重排
 * - 使用 content-visibility 隐藏屏幕外元素
 */

interface HiddenElementInfo {
	element: HTMLElement;
	originalVisibility: string;
}

interface CompositedElementInfo {
	element: HTMLElement;
	original: string;
}

class ThemeOptimizer {
	hideCodeBlocksDuringTransition: boolean;
	classObserver: MutationObserver | null;
	swupHooksRegistered: boolean;
	swupRetryInterval: ReturnType<typeof setInterval> | null;
	swupRetryTimeout: ReturnType<typeof setTimeout> | null;
	pendingTimers: Set<ReturnType<typeof setTimeout>>;

	// 性能优化相关
	isOptimizing: boolean;
	heavySelectors: string[];
	useViewTransition: boolean;

	// 临时状态
	tempStyleSheet: HTMLStyleElement | null;
	hiddenElements: HiddenElementInfo[] | null;
	compositedElements: CompositedElementInfo[] | null;

	constructor() {
		// 从配置中获取是否在主题切换时隐藏代码块的设置
		this.hideCodeBlocksDuringTransition = true; // 默认值为true
		this.classObserver = null;
		this.swupHooksRegistered = false;
		this.swupRetryInterval = null;
		this.swupRetryTimeout = null;
		this.pendingTimers = new Set();

		// 性能优化相关
		this.isOptimizing = false;
		this.heavySelectors = [
			".float-panel",
			"#navbar",
			".music-player",
			"#mobile-toc-panel",
			"#nav-menu-panel",
			"#search-panel",
			".dropdown-content",
			".widget",
			".post-card",
			".custom-md",
		];
		this.useViewTransition = false;

		// 临时状态
		this.tempStyleSheet = null;
		this.hiddenElements = null;
		this.compositedElements = null;

		this.init();
	}

	init(): void {
		// 从配置中初始化
		this.initFromConfig();

		// 初始化主题切换拦截
		this.interceptThemeSwitch();

		// 应用代码块过渡行为设置
		this.forceApplyThemeTransitionStyles();

		// 设置 Swup 钩子以确保在页面切换时重新初始化
		this.setupSwupHooks();

		// 通知其他组件主题优化器已准备就绪
		document.dispatchEvent(new CustomEvent("themeOptimizerReady"));
	}

	// ==================== Swup 钩子设置 ====================

	/**
	 * 调度一个可被 destroy() 统一清理的延迟回调
	 */
	scheduleTimer(fn: () => void, delay: number): void {
		const timer = setTimeout(() => {
			this.pendingTimers.delete(timer);
			fn();
		}, delay);
		this.pendingTimers.add(timer);
	}

	/**
	 * 清理所有待执行定时器
	 */
	clearPendingTimers(): void {
		this.pendingTimers.forEach((timer) => clearTimeout(timer));
		this.pendingTimers.clear();

		if (this.swupRetryInterval) {
			clearInterval(this.swupRetryInterval);
			this.swupRetryInterval = null;
		}
		if (this.swupRetryTimeout) {
			clearTimeout(this.swupRetryTimeout);
			this.swupRetryTimeout = null;
		}
	}

	setupSwupHooks(): void {
		if (
			this.swupHooksRegistered ||
			this.swupRetryInterval ||
			this.swupRetryTimeout
		) {
			return;
		}

		// 设置 Swup 钩子的函数
		const setupHooks = (): boolean => {
			if (window.swup) {
				// 监听 page:view 事件
				window.swup.hooks.on("page:view", () => {
					// 确保主题切换样式正确应用
					this.scheduleTimer(() => {
						this.forceApplyThemeTransitionStyles();
					}, 100);
				});

				// 监听 content:replace 事件（更早触发）
				window.swup.hooks.on("content:replace", () => {
					// 内容替换时也重新应用代码块过渡行为
					this.scheduleTimer(() => {
						this.forceApplyThemeTransitionStyles();
					}, 50);
				});

				this.swupHooksRegistered = true;
				return true;
			}
			return false;
		};

		// 尝试立即设置 Swup 钩子
		if (!setupHooks()) {
			// Swup 尚未初始化时用短轮询等待（@swup/astro 不派发 swup:enable）
			this.swupRetryInterval = setInterval(() => {
				if (setupHooks()) {
					if (this.swupRetryInterval) {
						clearInterval(this.swupRetryInterval);
						this.swupRetryInterval = null;
					}
				}
			}, 100);

			// 最多重试 20 次（2 秒）
			this.swupRetryTimeout = setTimeout(() => {
				if (this.swupRetryInterval) {
					clearInterval(this.swupRetryInterval);
					this.swupRetryInterval = null;
				}
				this.swupRetryTimeout = null;
			}, 2000);
		}
	}

	forceApplyThemeTransitionStyles(): void {
		// 只维护 hide-during-transition 类。隐藏/恢复由 main.css 中的
		// .is-theme-transitioning .expressive-code 规则统一负责，
		// 不再写内联 !important，避免换页后样式残留导致代码块不可见。
		const codeBlocks = document.querySelectorAll(".expressive-code");

		codeBlocks.forEach((block: Element) => {
			const htmlBlock = block as HTMLElement;
			if (this.hideCodeBlocksDuringTransition) {
				htmlBlock.classList.add("hide-during-transition");
			} else {
				htmlBlock.classList.remove("hide-during-transition");
			}
		});
	}

	// ==================== 配置初始化 ====================

	initFromConfig(): void {
		try {
			// 尝试从配置中获取设置
			// 检查是否已经有从配置中传递的设置
			const configCarrier = document.getElementById("config-carrier");
			if (
				configCarrier &&
				configCarrier.dataset.hideCodeBlocksDuringTransition !==
					undefined
			) {
				this.hideCodeBlocksDuringTransition =
					configCarrier.dataset.hideCodeBlocksDuringTransition ===
					"true";
			}
		} catch (error) {
			this.hideCodeBlocksDuringTransition = true; // 默认启用隐藏
		}
	}

	// ==================== 重型元素优化 ====================

	interceptThemeSwitch(): void {
		// 避免重复注册 observer（init 可被外部重复调用）
		if (this.classObserver) {
			this.classObserver.disconnect();
			this.classObserver = null;
		}

		// 监听 class 变化来拦截主题切换
		this.classObserver = new MutationObserver(
			(mutations: MutationRecord[]) => {
				for (const mutation of mutations) {
					if (
						mutation.type === "attributes" &&
						mutation.attributeName === "class" &&
						mutation.target === document.documentElement
					) {
						const classList = document.documentElement.classList;
						const isTransitioning: boolean =
							classList.contains("is-theme-transitioning");
						const useViewTransition: boolean =
							classList.contains("use-view-transition");

						if (isTransitioning && !this.isOptimizing) {
							this.optimizeThemeSwitch(useViewTransition);
						} else if (
							!isTransitioning &&
							this.isOptimizing
						) {
							this.restoreAfterThemeSwitch(useViewTransition);
						}
					}
				}
			},
		);

		this.classObserver.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["class"],
		});
	}

	optimizeThemeSwitch(useViewTransition: boolean = false): void {
		this.isOptimizing = true;
		this.useViewTransition = useViewTransition;

		// 如果使用 View Transitions，不需要额外的优化，让浏览器处理
		if (useViewTransition) {
			return;
		}

		// 1. 临时禁用重型元素动画
		this.disableHeavyAnimations();

		// 2. 隐藏视口外的重型元素
		this.hideOffscreenHeavyElements();

		// 3. 强制 GPU 合成层
		this.forceCompositing();
	}

	disableHeavyAnimations(): void {
		if (!this.tempStyleSheet) {
			this.tempStyleSheet = document.createElement("style");
			this.tempStyleSheet.id = "theme-optimizer-temp";
			document.head.appendChild(this.tempStyleSheet);
		}

		this.tempStyleSheet.textContent = `
      /* 临时禁用重型元素的过渡和动画 */
      .is-theme-transitioning .float-panel:not(.float-panel-closed),
      .is-theme-transitioning .music-player,
      .is-theme-transitioning .widget,
      .is-theme-transitioning .post-card,
      .is-theme-transitioning #navbar *,
      .is-theme-transitioning .dropdown-content,
      .is-theme-transitioning .custom-md * {
        transition: none !important;
        animation: none !important;
      }

      /* 强制隔离渲染上下文 */
      .is-theme-transitioning .float-panel,
      .is-theme-transitioning .post-card,
      .is-theme-transitioning .widget {
        contain: layout style paint !important;
      }

      /* 隐藏装饰性元素 */
      .is-theme-transitioning .gradient-overlay,
      .is-theme-transitioning .decoration,
      .is-theme-transitioning .animation-element {
        visibility: hidden !important;
      }

      /* 确保打开的TOC面板在主题切换期间保持可点击 */
      .is-theme-transitioning .float-panel:not(.float-panel-closed) {
        pointer-events: auto !important;
      }
    `;
	}

	hideOffscreenHeavyElements(): void {
		const viewportHeight: number = window.innerHeight;
		const scrollTop: number = window.scrollY;

		this.hiddenElements = [];

		this.heavySelectors.forEach((selector: string) => {
			const elements = document.querySelectorAll(selector);
			elements.forEach((element: Element) => {
				const htmlElement = element as HTMLElement;
				const rect = htmlElement.getBoundingClientRect();
				const elementTop: number = rect.top + scrollTop;
				const elementBottom: number = elementTop + rect.height;

				// 完全在视口外（增加200px边距）
				if (
					elementBottom < scrollTop - 200 ||
					elementTop > scrollTop + viewportHeight + 200
				) {
					const originalVisibility: string =
						htmlElement.style.contentVisibility;
					htmlElement.style.contentVisibility = "hidden";
					this.hiddenElements!.push({
						element: htmlElement,
						originalVisibility,
					});
				}
			});
		});
	}

	forceCompositing(): void {
		const criticalElements = document.querySelectorAll(`
      .expressive-code,
      .post-card,
      .widget,
      #navbar
    `);

		this.compositedElements = [];

		criticalElements.forEach((element: Element) => {
			const htmlElement = element as HTMLElement;
			const original: string = htmlElement.style.contain;
			htmlElement.style.contain = "layout style";

			this.compositedElements!.push({ element: htmlElement, original });
		});
	}

	restoreAfterThemeSwitch(useViewTransition: boolean = false): void {
		this.isOptimizing = false;

		// 如果使用 View Transitions，直接清理即可
		if (useViewTransition) {
			this.useViewTransition = false;
			return;
		}

		// 延迟恢复，确保主题切换完全完成
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				this.restoreTemporaryState();
			});
		});
	}

	/**
	 * 恢复主题切换期间的临时样式与内联样式
	 */
	restoreTemporaryState(): void {
		// 移除临时样式表
		if (this.tempStyleSheet && this.tempStyleSheet.parentNode) {
			this.tempStyleSheet.remove();
		}
		this.tempStyleSheet = null;

		// 恢复隐藏的元素
		if (this.hiddenElements) {
			this.hiddenElements.forEach(
				({ element, originalVisibility }: HiddenElementInfo) => {
					element.style.contentVisibility =
						originalVisibility || "";
				},
			);
			this.hiddenElements = null;
		}

		// 恢复合成层设置
		if (this.compositedElements) {
			this.compositedElements.forEach(
				({ element, original }: CompositedElementInfo) => {
					element.style.contain = original || "";
				},
			);
			this.compositedElements = null;
		}
	}

	// 清理资源
	destroy(): void {
		if (this.classObserver) {
			this.classObserver.disconnect();
			this.classObserver = null;
		}
		this.clearPendingTimers();
		this.isOptimizing = false;
		this.useViewTransition = false;
		this.restoreTemporaryState();
	}
}

// 初始化优化器
const themeOptimizer = new ThemeOptimizer();

// 导出到全局（统一API）
window.themeOptimizer = themeOptimizer;

export { ThemeOptimizer };
