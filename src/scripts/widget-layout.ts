/**
 * 侧边栏折叠卡片自定义元素 `<widget-layout>`。
 *
 * 注意：`.collapse-wrapper` 不再设置 `id={id}`（移动端与桌面端侧边栏会渲染多份，
 * 避免重复 HTML id），因此必须通过元素内部的 `.collapse-wrapper` 类名查找折叠容器。
 */

const TAG_NAME = "widget-layout";

export class WidgetLayoutElement extends HTMLElement {
	private initialized = false;

	connectedCallback(): void {
		if (this.initialized) {
			return;
		}
		if (this.dataset.isCollapsed !== "true") {
			return;
		}

		const btn = this.querySelector<HTMLElement>(".expand-btn");
		const wrapper = this.querySelector<HTMLElement>(".collapse-wrapper");
		if (!btn || !wrapper) {
			return;
		}

		this.initialized = true;
		btn.addEventListener("click", () => {
			wrapper.classList.remove("collapsed");
			btn.classList.add("hidden");
		});
	}
}

/**
 * 幂等注册 `<widget-layout>` 自定义元素（依赖浏览器全局 customElements 表，
 * 天然兼容生产构建中 SwupScriptsPlugin 重复执行内联模块）。
 */
export function defineWidgetLayout(): void {
	if (typeof customElements === "undefined") {
		return;
	}
	if (!customElements.get(TAG_NAME)) {
		customElements.define(TAG_NAME, WidgetLayoutElement);
	}
}
