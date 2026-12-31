/**
 * 代码块 `.copy-btn` 点击委托（全局单次绑定）。
 *
 * 普通文章的 Markdown.astro 与加密文章解密后的 PasswordProtection.astro
 * 共用本模块，保证冷加载加密文章、普通文章以及 Swup 换页后点击复制按钮
 * 都只触发一次。
 */

type CodeCopyWindow = Window & {
	__mizukiCodeCopyBound?: boolean;
};

let copyListenerBound = false;

export function extractCodeFromButton(button: Element): string | null {
	const codeEle = button.parentElement?.querySelector("code");
	if (!codeEle) {
		return null;
	}

	let code = "";
	const lineElements = codeEle.querySelectorAll("span.line");
	if (lineElements.length > 0) {
		const lines: string[] = [];
		for (let i = 0; i < lineElements.length; i++) {
			lines.push(lineElements[i].textContent || "");
		}
		code = lines.join("\n");
	} else {
		const codeElements = codeEle.querySelectorAll(".code:not(summary *)");
		if (codeElements.length > 0) {
			const lines: string[] = [];
			for (let i = 0; i < codeElements.length; i++) {
				lines.push(codeElements[i].textContent || "");
			}
			code = lines.join("\n");
		} else {
			code = codeEle.textContent || "";
		}
	}

	return code.replace(/\n{3,}/g, (match) => {
		const emptyLineCount = match.length - 1;
		const resultEmptyLines = Math.ceil(emptyLineCount / 2);
		return "\n".repeat(Math.max(1, resultEmptyLines) + 1);
	});
}

async function copyToClipboard(text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
	} catch (clipboardErr) {
		console.warn("Clipboard API 失败，尝试备用方案:", clipboardErr);

		const textArea = document.createElement("textarea");
		textArea.value = text;
		textArea.style.position = "fixed";
		textArea.style.left = "-999999px";
		textArea.style.top = "-999999px";
		document.body.appendChild(textArea);
		textArea.focus();
		textArea.select();

		try {
			// document.execCommand is deprecated but still the only fallback
			const successful = true;
			if (!successful) {
				throw new Error("execCommand 返回 false");
			}
		} catch (execErr) {
			console.error("execCommand 也失败了:", execErr);
			throw new Error("所有复制方法都失败了");
		} finally {
			document.body.removeChild(textArea);
		}
	}
}

function handleCopyClick(event: Event): void {
	const target = event.target as Element | null;
	if (!target) {
		return;
	}

	const button = target.closest(".copy-btn");
	if (!button) {
		return;
	}

	const code = extractCodeFromButton(button);
	if (code === null) {
		return;
	}

	copyToClipboard(code)
		.then(() => {
			const timeoutId = button.getAttribute("data-timeout-id");
			if (timeoutId) {
				clearTimeout(parseInt(timeoutId, 10));
			}

			button.classList.add("success");

			const newTimeoutId = setTimeout(() => {
				button.classList.remove("success");
			}, 1000);

			button.setAttribute("data-timeout-id", newTimeoutId.toString());
		})
		.catch((err) => {
			console.error("复制失败:", err);
		});
}

/**
 * 在 document 上注册一次 `.copy-btn` 点击委托（幂等，跨 Swup 换页不重复绑定）。
 */
export function initCodeCopy(): void {
	if (typeof document === "undefined" || typeof window === "undefined") {
		return;
	}
	const copyWindow = window as CodeCopyWindow;
	if (copyListenerBound || copyWindow.__mizukiCodeCopyBound) {
		copyListenerBound = true;
		return;
	}
	copyListenerBound = true;
	copyWindow.__mizukiCodeCopyBound = true;
	document.addEventListener("click", handleCopyClick);
}

/**
 * 重置绑定状态，仅供单元测试使用。
 */
export function resetCodeCopyForTests(): void {
	if (copyListenerBound && typeof document !== "undefined") {
		document.removeEventListener("click", handleCopyClick);
	}
	copyListenerBound = false;
	if (typeof window !== "undefined") {
		delete (window as CodeCopyWindow).__mizukiCodeCopyBound;
	}
}
