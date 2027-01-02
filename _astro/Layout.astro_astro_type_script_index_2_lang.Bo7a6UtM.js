import{o as h}from"./swup-ready.Bz1nqH-T.js";class c{hideCodeBlocksDuringTransition;classObserver;swupHooksRegistered;swupReadyCancel;swupHooksCleanup;pendingTimers;isOptimizing;heavySelectors;useViewTransition;tempStyleSheet;hiddenElements;compositedElements;constructor(){this.hideCodeBlocksDuringTransition=!0,this.classObserver=null,this.swupHooksRegistered=!1,this.swupReadyCancel=null,this.swupHooksCleanup=null,this.pendingTimers=new Set,this.isOptimizing=!1,this.heavySelectors=[".float-panel","#navbar",".music-player","#mobile-toc-panel","#nav-menu-panel","#search-panel",".dropdown-content",".widget",".post-card",".custom-md"],this.useViewTransition=!1,this.tempStyleSheet=null,this.hiddenElements=null,this.compositedElements=null,this.init()}init(){this.initFromConfig(),this.interceptThemeSwitch(),this.forceApplyThemeTransitionStyles(),this.setupSwupHooks(),document.dispatchEvent(new CustomEvent("themeOptimizerReady"))}scheduleTimer(e,t){const i=setTimeout(()=>{this.pendingTimers.delete(i),e()},t);this.pendingTimers.add(i)}clearPendingTimers(){this.pendingTimers.forEach(e=>clearTimeout(e)),this.pendingTimers.clear(),this.swupReadyCancel&&(this.swupReadyCancel(),this.swupReadyCancel=null)}setupSwupHooks(){this.swupHooksRegistered||this.swupReadyCancel||(this.swupReadyCancel=h(e=>{const t=()=>{this.scheduleTimer(()=>{this.forceApplyThemeTransitionStyles()},100)},i=()=>{this.scheduleTimer(()=>{this.forceApplyThemeTransitionStyles()},50)};e.hooks.on("page:view",t),e.hooks.on("content:replace",i),this.swupHooksRegistered=!0,this.swupHooksCleanup=()=>{e.hooks.off("page:view",t),e.hooks.off("content:replace",i),this.swupHooksRegistered=!1,this.swupHooksCleanup=null}},{intervalMs:100,timeoutMs:2e3}))}forceApplyThemeTransitionStyles(){document.querySelectorAll(".expressive-code").forEach(t=>{const i=t;this.hideCodeBlocksDuringTransition?i.classList.add("hide-during-transition"):i.classList.remove("hide-during-transition")})}initFromConfig(){try{const e=document.getElementById("config-carrier");e&&e.dataset.hideCodeBlocksDuringTransition!==void 0&&(this.hideCodeBlocksDuringTransition=e.dataset.hideCodeBlocksDuringTransition==="true")}catch{this.hideCodeBlocksDuringTransition=!0}}interceptThemeSwitch(){this.classObserver&&(this.classObserver.disconnect(),this.classObserver=null),this.classObserver=new MutationObserver(e=>{for(const t of e)if(t.type==="attributes"&&t.attributeName==="class"&&t.target===document.documentElement){const i=document.documentElement.classList,s=i.contains("is-theme-transitioning"),n=i.contains("use-view-transition");s&&!this.isOptimizing?this.optimizeThemeSwitch(n):!s&&this.isOptimizing&&this.restoreAfterThemeSwitch(n)}}),this.classObserver.observe(document.documentElement,{attributes:!0,attributeFilter:["class"]})}optimizeThemeSwitch(e=!1){this.isOptimizing=!0,this.useViewTransition=e,!e&&(this.disableHeavyAnimations(),this.hideOffscreenHeavyElements(),this.forceCompositing())}disableHeavyAnimations(){this.tempStyleSheet||(this.tempStyleSheet=document.createElement("style"),this.tempStyleSheet.id="theme-optimizer-temp",document.head.appendChild(this.tempStyleSheet)),this.tempStyleSheet.textContent=`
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
    `}hideOffscreenHeavyElements(){const e=window.innerHeight,t=window.scrollY;this.hiddenElements=[],this.heavySelectors.forEach(i=>{document.querySelectorAll(i).forEach(n=>{const o=n,r=o.getBoundingClientRect(),l=r.top+t;if(l+r.height<t-200||l>t+e+200){const a=o.style.contentVisibility;o.style.contentVisibility="hidden",this.hiddenElements.push({element:o,originalVisibility:a})}})})}forceCompositing(){const e=document.querySelectorAll(`
      .expressive-code,
      .post-card,
      .widget,
      #navbar
    `);this.compositedElements=[],e.forEach(t=>{const i=t,s=i.style.contain;i.style.contain="layout style",this.compositedElements.push({element:i,original:s})})}restoreAfterThemeSwitch(e=!1){if(this.isOptimizing=!1,e){this.useViewTransition=!1;return}requestAnimationFrame(()=>{requestAnimationFrame(()=>{this.restoreTemporaryState()})})}restoreTemporaryState(){this.tempStyleSheet&&this.tempStyleSheet.parentNode&&this.tempStyleSheet.remove(),this.tempStyleSheet=null,this.hiddenElements&&(this.hiddenElements.forEach(({element:e,originalVisibility:t})=>{e.style.contentVisibility=t||""}),this.hiddenElements=null),this.compositedElements&&(this.compositedElements.forEach(({element:e,original:t})=>{e.style.contain=t||""}),this.compositedElements=null)}destroy(){this.classObserver&&(this.classObserver.disconnect(),this.classObserver=null),this.clearPendingTimers(),this.swupHooksCleanup?.(),this.isOptimizing=!1,this.useViewTransition=!1,this.restoreTemporaryState()}}const m=new c;window.themeOptimizer=m;
