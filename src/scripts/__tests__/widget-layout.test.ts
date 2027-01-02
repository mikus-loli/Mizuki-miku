/**
 * `<widget-layout>` 折叠展开行为回归测试：
 * 1) `.collapse-wrapper` 无 id 属性（a11y 去重后）时，点击「更多」正常展开且不抛 TypeError
 * 2) 页面同时存在多个同 data-id 实例（桌面端 + 移动端侧边栏）时各自独立展开
 * 3) 非折叠态或缺失节点时不抛错
 * 4) 重复调用 defineWidgetLayout() 与重复挂载幂等
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineWidgetLayout } from "../widget-layout";

function mountWidget(options: {
	id: string;
	collapsed: boolean;
	withButton?: boolean;
}): HTMLElement {
	const withButton = options.withButton ?? options.collapsed;
	const el = document.createElement("widget-layout");
	el.dataset.id = options.id;
	el.dataset.isCollapsed = String(options.collapsed);
	el.innerHTML = `
		<div class="collapse-wrapper px-4 overflow-hidden ${options.collapsed ? "collapsed" : ""}">
			<a href="/archive/?category=tech">Tech</a>
		</div>
		${
			withButton
				? `<div class="expand-btn px-4 -mb-2"><button type="button">更多</button></div>`
				: ""
		}
	`;
	document.body.appendChild(el);
	return el;
}

beforeEach(() => {
	document.body.innerHTML = "";
	defineWidgetLayout();
});

afterEach(() => {
	document.body.innerHTML = "";
});

describe("WidgetLayout (<widget-layout>)", () => {
	it("分类与标签卡片在 .collapse-wrapper 无 id 时点击「更多」正常展开不报错", () => {
		const categories = mountWidget({ id: "categories", collapsed: true });
		const tags = mountWidget({ id: "tags", collapsed: true });

		for (const widget of [categories, tags]) {
			const wrapper = widget.querySelector(".collapse-wrapper")!;
			const btn = widget.querySelector<HTMLElement>(".expand-btn")!;
			expect(wrapper.getAttribute("id")).toBeNull();
			expect(wrapper.classList.contains("collapsed")).toBe(true);
			expect(btn.classList.contains("hidden")).toBe(false);

			btn.click();

			expect(wrapper.classList.contains("collapsed")).toBe(false);
			expect(btn.classList.contains("hidden")).toBe(true);
		}
	});

	it("同页多个相同 data-id 实例（桌面端 + 移动端）互不干扰", () => {
		const desktop = mountWidget({ id: "categories", collapsed: true });
		const mobile = mountWidget({ id: "categories", collapsed: true });

		desktop.querySelector<HTMLElement>(".expand-btn")!.click();

		expect(
			desktop
				.querySelector(".collapse-wrapper")!
				.classList.contains("collapsed"),
		).toBe(false);
		expect(
			mobile
				.querySelector(".collapse-wrapper")!
				.classList.contains("collapsed"),
		).toBe(true);
	});

	it("非折叠态、缺失按钮或重复挂载/重复注册均安全幂等", () => {
		expect(() => defineWidgetLayout()).not.toThrow();

		const expanded = mountWidget({ id: "tags", collapsed: false });
		expect(
			expanded
				.querySelector(".collapse-wrapper")!
				.classList.contains("collapsed"),
		).toBe(false);

		const broken = mountWidget({
			id: "tags",
			collapsed: true,
			withButton: false,
		});
		expect(broken.querySelector(".expand-btn")).toBeNull();

		// 重新挂载 DOM 不应重复绑定或抛错
		const categories = mountWidget({ id: "categories", collapsed: true });
		document.body.removeChild(categories);
		document.body.appendChild(categories);
		categories.querySelector<HTMLElement>(".expand-btn")!.click();
		expect(
			categories
				.querySelector(".collapse-wrapper")!
				.classList.contains("collapsed"),
		).toBe(false);
	});
});
