const te="/cdn/mermaid/mermaid.min.js";const A=new WeakMap,$=new Set;let b=null,j=null,E=null,S=null,W=!1,z=null,N=!1,V=!1,x=0,k=null,L=null,M=null,v=null;function P(){return window.mermaid}function re(){if(document.getElementById("mermaid-fullscreen-style"))return;const e=document.createElement("style");e.id="mermaid-fullscreen-style",e.textContent=`
		:where(.mermaid[data-mermaid-code]) { position: relative; }
		.mermaid-fullscreen-btn {
			position: absolute;
			top: 10px;
			right: 10px;
			height: 36px;
			width: 36px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			opacity: 0;
			transition: opacity 0.2s ease;
			z-index: 3;
		}
		.mermaid:hover .mermaid-fullscreen-btn,
		.mermaid:focus-within .mermaid-fullscreen-btn {
			opacity: 1;
		}
		.mermaid-fullscreen-overlay {
			position: fixed;
			inset: 0;
			display: flex;
			align-items: center;
			justify-content: center;
			padding: clamp(12px, 3vw, 28px);
			backdrop-filter: blur(6px);
			z-index: 9999;
			background: var(--mermaid-fs-backdrop, rgba(15, 23, 42, 0.9));
		}
		.mermaid-fullscreen-stage {
			position: relative;
			width: min(1200px, 96vw);
			max-height: 90vh;
			padding: clamp(12px, 2vw, 18px);
			background: var(--mermaid-fs-surface, #0f172a);
			border: 1px solid var(--mermaid-fs-border, rgba(255,255,255,0.08));
			border-radius: 16px;
			box-shadow: 0 20px 80px rgba(0, 0, 0, 0.35);
			overflow: hidden;
		}
		.mermaid-fullscreen-stage svg {
			width: 100%;
			height: auto;
			min-height: 320px;
		}
		.mermaid-fullscreen-close {
			position: absolute;
			top: 10px;
			right: 10px;
			z-index: 4;
		}
		.mermaid-fullscreen-overlay .mermaid-zoom-controls {
			position: absolute;
			left: 12px;
			bottom: 12px;
			display: flex;
			gap: 8px;
		}
		body.mermaid-fullscreen-open { overflow: hidden; }
		`,document.head.appendChild(e)}function ne(){const e=document.documentElement,t=e.classList.contains("dark"),a=getComputedStyle(e),r=a.getPropertyValue("--primary")?.trim()||(t?"#7dd3fc":"#2563eb"),o=a.getPropertyValue("--card-bg")?.trim()||a.getPropertyValue("--surface")?.trim()||(t?"#0b1220":"#ffffff"),n=a.getPropertyValue("--text-color")?.trim()||a.getPropertyValue("--foreground")?.trim()||(t?"#e5e7eb":"#0f172a"),i=a.getPropertyValue("--muted")?.trim()||a.getPropertyValue("--muted-foreground")?.trim()||(t?"#1f2937":"#e5e7eb");return{isDark:t,primary:r,surface:o,text:n,muted:i,backdrop:t?"rgba(8, 15, 30, 0.9)":"rgba(255, 255, 255, 0.94)"}}function C(){if(S&&(S.abort(),S=null),E){const e=E.querySelector(".mermaid-fullscreen-stage");e&&R(e),E.remove(),E=null}document.body?.classList.remove("mermaid-fullscreen-open")}function ae(e){const t=ne();re(),C();const a=new AbortController,{signal:r}=a,o=document.createElement("div");o.className="mermaid-fullscreen-overlay",o.style.setProperty("--mermaid-fs-backdrop",t.backdrop),o.style.setProperty("--mermaid-fs-surface",t.surface),o.style.setProperty("--mermaid-fs-border",t.isDark?"rgba(255,255,255,0.08)":"rgba(15,23,42,0.08)");const n=document.createElement("button");n.className="mermaid-fullscreen-close btn-regular rounded-lg h-10 w-10",n.title="关闭全屏",n.textContent="✕",n.addEventListener("click",C,{signal:r});const i=document.createElement("div");i.className="mermaid-fullscreen-stage";const l=e.cloneNode(!0);i.appendChild(l),o.appendChild(i),o.appendChild(n),o.addEventListener("click",s=>{s.target===o&&C()},{signal:r});const m=s=>{s.key==="Escape"&&C()};window.addEventListener("keydown",m,{signal:r}),document.body.appendChild(o),document.body.classList.add("mermaid-fullscreen-open"),E=o,S=a,J(i,l)}function oe(e){if(e.querySelector(".mermaid-fullscreen-btn"))return;const t=A.get(e),a=t?{signal:t.controller.signal}:void 0,r=document.createElement("button");r.type="button",r.className="mermaid-fullscreen-btn btn-regular rounded-lg h-9 w-9",r.title="全屏查看",r.setAttribute("aria-label","全屏查看 Mermaid 图表"),r.innerHTML="⛶",r.addEventListener("click",o=>{o.stopPropagation();const n=e.querySelector("svg");n&&ae(n)},a),e.appendChild(r)}function ie(){const t=document.documentElement.classList.contains("dark")?"dark":"default";return z!==t?(z=t,!0):!1}function le(e=1e4){return new Promise((t,a)=>{const r=Date.now();function o(){const n=P();n&&typeof n.initialize=="function"?t(n):Date.now()-r>e?a(new Error("Mermaid library failed to load within timeout")):setTimeout(o,100)}o()})}function G(){b&&(b.disconnect(),b=null)}function q(){G(),b=new MutationObserver(e=>{for(const t of e)if(t.type==="attributes"&&t.attributeName==="class"){const a=t.target,r=t.oldValue?t.oldValue.includes("dark"):!1,o=a.classList.contains("dark");r!==o&&ie()&&T(150)}}),b.observe(document.documentElement,{attributes:!0,attributeFilter:["class"],attributeOldValue:!0})}function R(e){const t=A.get(e);if(t){if(A.delete(e),$.delete(t),t.controller.abort(),t.controls.remove(),t.svg.parentNode===t.wrapper){const a=t.wrapper.parentNode;a&&a.insertBefore(t.svg,t.wrapper)}t.wrapper.remove()}}function se(){for(const e of Array.from($))R(e.element)}function J(e,t){R(e);const a=new AbortController,{signal:r}=a;let o=null;const n=document.createElement("div");n.className="mermaid-zoom-wrapper";const i=t.parentNode;n.appendChild(t),i?i.appendChild(n):e.appendChild(n);let l=1,m=0,s=0;const p=.2,f=6;function c(){n.style.transform=`translate(${m}px, ${s}px) scale(${l})`}const g=document.createElement("div");g.className="mermaid-zoom-controls",g.innerHTML=`
		<button class="btn-regular rounded-lg h-10 w-10 active:scale-90" data-action="zoom-in" title="Zoom in">+</button>
		<button class="btn-regular rounded-lg h-10 w-10 active:scale-90" data-action="zoom-out" title="Zoom out">−</button>
		<button class="btn-regular rounded-lg h-10 w-10 active:scale-90" data-action="reset" title="Reset">⤾</button>
	`,e.appendChild(g),g.addEventListener("click",d=>{const y=d.target?.getAttribute?.("data-action");if(y)switch(y){case"zoom-in":l=Math.min(f,+(l*1.2).toFixed(3)),c();break;case"zoom-out":l=Math.max(p,+(l/1.2).toFixed(3)),c();break;case"reset":l=1,m=0,s=0,c();break}},{signal:r});let h=!1,D=0,w=0,u=0,H=0;n.style.touchAction="none",n.addEventListener("pointerdown",d=>{if(d.button===0){h=!0;try{n.setPointerCapture(d.pointerId)}catch{}D=d.clientX,w=d.clientY,u=m,H=s}},{signal:r}),n.addEventListener("pointermove",d=>{if(!h)return;const F=d.clientX-D,y=d.clientY-w;m=u+F/l,s=H+y/l,c()},{signal:r}),n.addEventListener("pointerup",d=>{h=!1;try{n.releasePointerCapture(d.pointerId)}catch{}},{signal:r}),n.addEventListener("pointercancel",()=>{h=!1},{signal:r}),e.addEventListener("wheel",d=>{d.preventDefault();const y=-d.deltaY>0?1.12:1/1.12,B=l;l=Math.min(f,Math.max(p,+(l*y).toFixed(3)));const X=n.getBoundingClientRect(),_=d.clientX-X.left,Z=d.clientY-X.top,U=_/B-m,ee=Z/B-s;m=_/l-U,s=Z/l-ee,c()},{passive:!1,signal:r}),n.addEventListener("dblclick",()=>{l=1,m=0,s=0,c()},{signal:r}),c(),window.addEventListener("resize",()=>{o!==null&&clearTimeout(o),o=setTimeout(()=>{o=null,c()},200)},{signal:r}),r.addEventListener("abort",()=>{o!==null&&(clearTimeout(o),o=null)});const O={element:e,svg:t,wrapper:n,controls:g,controller:a};return A.set(e,O),$.add(O),a}function K(){L!==null&&(clearTimeout(L),L=null),M!==null&&("cancelIdleCallback"in window&&window.cancelIdleCallback(M),M=null)}function Q(){k!==null&&(clearTimeout(k),k=null)}function T(e=100){K(),Q(),k=setTimeout(()=>{k=null,I()},e)}function de(){if(j)return;const e=new AbortController;j=e;const{signal:t}=e;document.addEventListener("astro:page-load",()=>{z=null,x=0,b===null&&q(),Y()&&T(100)},{signal:t}),document.addEventListener("astro:before-swap",()=>{Q(),K(),C(),se(),G()},{signal:t}),document.addEventListener("password:decrypted",()=>{Y()&&T(50)},{signal:t}),document.addEventListener("astro:after-swap",()=>{b===null&&q()},{signal:t})}function ce(e){const t=P();if(!t)return;const a=e?"dark":"default";t.initialize({startOnLoad:!1,theme:a,themeVariables:{fontFamily:"inherit",fontSize:"16px",primaryColor:e?"#ffffff":"#000000",primaryTextColor:e?"#ffffff":"#000000",primaryBorderColor:e?"#ffffff":"#000000",lineColor:e?"#ffffff":"#000000",secondaryColor:e?"#333333":"#f0f0f0",tertiaryColor:e?"#555555":"#e0e0e0"},securityLevel:"strict",errorLevel:"warn",logLevel:"error"})}async function me(){return P()||await fe(),le()}async function I(){if(N){V=!0;return}const e=Array.from(document.querySelectorAll(".mermaid[data-mermaid-code]"));if(e.length===0){window.dispatchEvent(new CustomEvent("mermaid:render:done",{detail:{count:0}}));return}N=!0,window.dispatchEvent(new CustomEvent("mermaid:render:start"));try{await me(),await new Promise(n=>setTimeout(n,100));const t=document.documentElement.classList.contains("dark");ce(t);const a=3;let r=0;const o=async()=>{const n=e.slice(r,r+a);n.length!==0&&(await Promise.all(n.map(async(i,l)=>{const m=r+l;let s=0;const p=3;for(;s<p;)try{const f=i.getAttribute("data-mermaid-code");if(!f||!i.isConnected)break;R(i),i.innerHTML='<div class="mermaid-loading">Rendering diagram...</div>';const c=P();if(!c)throw new Error("Mermaid not available");const{svg:g}=await c.render(`mermaid-${Date.now()}-${m}-${s}`,f);if(!i.isConnected)break;const w=new DOMParser().parseFromString(g,"image/svg+xml").documentElement;i.innerHTML="",i.appendChild(w);const u=i.querySelector("svg");u&&(u.setAttribute("width","100%"),u.removeAttribute("height"),u.style.maxWidth="100%",u.style.height="auto",u.style.minHeight="300px",t?w.style.filter="brightness(0.9) contrast(1.1)":w.style.filter="none",J(i,u),oe(i));break}catch(f){s++,console.warn(`Mermaid rendering attempt ${s} failed for element ${m}:`,f),s>=p?(console.error(`Failed to render Mermaid diagram after ${p} attempts:`,f),i.innerHTML=`
									<div class="mermaid-error">
										<p>Failed to render diagram after ${p} attempts.</p>
										<button onclick="location.reload()" style="margin-top: 8px; padding: 4px 8px; background: var(--primary); color: white; border: none; border-radius: 4px; cursor: pointer;">
											Retry Page
										</button>
									</div>
								`):await new Promise(c=>setTimeout(c,500*s))}})),r+=a,r<e.length&&(await new Promise(i=>{"requestIdleCallback"in window?window.requestIdleCallback(()=>i()):setTimeout(i,50)}),await o()))};await o(),x=0,window.dispatchEvent(new CustomEvent("mermaid:render:done",{detail:{count:e.length}}))}catch(t){console.error("Error in renderMermaidDiagrams:",t),window.dispatchEvent(new CustomEvent("mermaid:render:done")),x<3&&(x++,T(1e3*x))}finally{N=!1,V&&(V=!1,T(0))}}function ue(){z=document.documentElement.classList.contains("dark")?"dark":"default"}function fe(){if(P()!==void 0)return Promise.resolve();if(v)return v;const e=new Promise((t,a)=>{const r=document.createElement("script");r.src=te,r.async=!0,r.onload=()=>{v=null,t()},r.onerror=()=>{v=null,r.remove(),a(new Error("Failed to load Mermaid library"))},document.head.appendChild(r)});return v=e,e}function Y(){return document.querySelectorAll(".mermaid, pre code.language-mermaid").length>0}function pe(){"requestIdleCallback"in window?M=window.requestIdleCallback(()=>{M=null,I()},{timeout:3e3}):L=setTimeout(()=>{L=null,I()},200)}function ge(){window.renderMermaidDiagrams=()=>{I()},!W&&(W=!0,q(),de(),ue(),Y()&&pe())}ge();
