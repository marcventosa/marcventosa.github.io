// Authentic Cargo.site Slitscan Implementation
// Based on comprehensive analysis of reference implementation from slitscan-root-info

import { isCompact } from './viewport.js';

class CargoSlitScan {
  constructor(options) {
    // Configuration with authentic Cargo.site defaults from reference implementation
    this.config = {
      container: options.container,
      imageUrl: options.imageUrl,
      width: options.width || window.innerWidth,
      height: options.height || window.innerHeight,
      scan_size: options.scan_size || 1,           // Much smaller for smooth, continuous strips
      scan_cycles: options.scan_cycles || 20,
      wiggle: options.wiggle || 47.5,
      target_speed: options.target_speed || -73,
      orientation: options.orientation || 'horizontal',
      mouse_interaction: options.mouse_interaction !== false,
      scroll_interaction: options.scroll_interaction !== false,
      mirror_horizontal: options.mirror_horizontal || false,
      mirror_vertical: options.mirror_vertical || false,
      wave_effect: options.wave_effect || true,
    };

    // Add a scale factor for the image (default 0.85 for 85% size)
    this.imageScaleFactor = (typeof options.imageScaleFactor === 'number') ? options.imageScaleFactor : 0.85;

    // Initialize state
    this.isVisible = true;
    this.isPaused = false;
    this.isMobile = isCompact();
    
    // Animation variables
    this.animationId = null;
    this.time = 0;
    this.mouseX = 0.5;
    this.mouseY = 0.5;
    this.lastMouseX = 0;
    this.lastMouseY = 0;
    this.mouseInfluence = 0;
    this.mouseLerp = 0.5; // For smooth lerped mouse offset (centered)
    this.scrollProgress = 1;
    // Touch/tap interaction (mobile): a tap fires a decaying wiggle pulse,
    // dragging the finger bends the field smoothly, and page scrolling adds a
    // smoothed impulse so both scroll directions feel responsive.
    this.tapPulse = 0;
    this.tapDirection = 1;
    this.pointerActive = false;
    this.lastPointerY = 0;
    this.dragTarget = 0;
    this.dragLerp = 0;
    this.scrollKick = 0;
    this.scrollLerp = 0;
    this.lastScrollTop = window.scrollY || 0;
    this.lastRenderTime = 0;
    
    // Performance optimizations: cap phones at 30fps (desktop keeps every frame)
    this.lastFrameTime = 0;
    this.frameRate = this.isMobile ? 1000 / 30 : 1000 / 300;
    this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotion = this.motionQuery.matches;
    this.motionQuery.addEventListener?.('change', (e) => {
      this.reducedMotion = e.matches;
      if (e.matches) {
        this.pause();
        this.render(performance.now());
      } else if (this.isVisible) {
        if (!this._animate) this.startAnimation();
        else this.resume();
      }
    });
    this._animate = null; 
    
    // Initialize canvas and context
    this.initCanvas();
    
    // Load image and start effect
    this.loadImage().then(() => {
      this.setupEventListeners();
      this.startAnimation();
    }).catch(error => {
      console.error('Failed to load image:', error);
    });
  }

  initCanvas() {
    // Create canvas element
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.config.width;
    this.canvas.height = this.config.height;
    
    // Apply authentic Cargo.site canvas styling
    this.canvas.style.cssText = `
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      z-index: 1;
      pointer-events: none;
    `;
    
    this.config.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    
    // Optimize canvas for performance and quality
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.webkitImageSmoothingEnabled = false;
    this.ctx.msImageSmoothingEnabled = false;


    // Optional: limit render resolution for performance
    this.maxRenderWidth = 1280; // Reduced resolution for performance
    this.maxRenderHeight = 720; // Reduced resolution for performance
  }

  async loadImage() {
    return new Promise((resolve, reject) => {
      this.image = new Image();
      this.image.crossOrigin = 'anonymous';
      this.image.onload = () => {
        // Calculate scaling to cover the entire canvas, but apply scale factor
        const imageAspect = this.image.width / this.image.height;
        const canvasAspect = this.config.width / this.config.height;
        if (this.config.orientation === 'horizontal') {
          // Always fill full width, scale height only
          this.imageScale = (this.config.width / this.image.width);
          this.scaledWidth = this.config.width;
          this.scaledHeight = this.image.height * this.imageScale * this.imageScaleFactor;
          this.imageOffsetX = 0;
          this.imageOffsetY = (this.config.height - this.scaledHeight) / 2;
        } else if (imageAspect > canvasAspect) {
          this.imageScale = (this.config.height / this.image.height) * this.imageScaleFactor;
          this.scaledWidth = this.image.width * this.imageScale;
          this.scaledHeight = this.config.height * this.imageScaleFactor;
          this.imageOffsetX = (this.config.width - this.scaledWidth) / 2;
          this.imageOffsetY = (this.config.height - this.scaledHeight) / 2;
        } else {
          this.imageScale = (this.config.width / this.image.width) * this.imageScaleFactor;
          this.scaledWidth = this.config.width * this.imageScaleFactor;
          this.scaledHeight = this.image.height * this.imageScale;
          this.imageOffsetX = (this.config.width - this.scaledWidth) / 2;
          this.imageOffsetY = (this.config.height - this.scaledHeight) / 2;
        }
        
        resolve();
      };
      
      this.image.onerror = () => {
        reject(new Error(`Failed to load image: ${this.config.imageUrl}`));
      };
      
      this.image.src = this.config.imageUrl;
    });
  }

  setupEventListeners() {
    // Mouse interaction following Cargo.site patterns
    if (this.config.mouse_interaction) {
      const handleMouseMove = (e) => {
        if (this.mouseThrottleTimeout) return; // Throttle mouse events
        this.mouseThrottleTimeout = setTimeout(() => {
          const rect = this.canvas.getBoundingClientRect();
          this.mouseX = (e.clientX - rect.left) / rect.width;
          this.mouseY = (e.clientY - rect.top) / rect.height;
          this.mouseThrottleTimeout = null;
        }, 50); // 50ms throttle
      };
      document.addEventListener('mousemove', handleMouseMove);
      this.removeMouseListener = () => document.removeEventListener('mousemove', handleMouseMove);
    }
    
    // Mobile tap interaction: taps on the landing (not on nav links/buttons)
    // send a directional ripple through the slitscan. Ignore if the landing is
    // scrolled out of view so project taps don't affect the hidden canvas.
    const isInteractiveTarget = (target) =>
      target && typeof target.closest === 'function' && target.closest('a, button');

    const handlePointerDown = (e) => {
      if (!this.isMobile || !this.isVisible) return;
      if (isInteractiveTarget(e.target)) return;
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      if (e.clientY < rect.top || e.clientY > rect.bottom) return;
      const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      this.mouseX = x;
      this.tapDirection = x < 0.5 ? -1 : 1;
      this.tapPulse = 1;
      this.pointerActive = true;
      this.lastPointerY = e.clientY;
    };
    const handlePointerMove = (e) => {
      if (!this.isMobile || !this.pointerActive || !this.isVisible) return;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerY = e.clientY;
      if (Math.abs(dy) < 0.5) return;
      const h = this.canvas.getBoundingClientRect().height || window.innerHeight || 1;
      this.dragTarget = Math.max(-1, Math.min(1, this.dragTarget + (dy / h) * 2.4));
    };
    const handlePointerEnd = () => {
      this.pointerActive = false;
    };
    this.config.container.addEventListener('pointerdown', handlePointerDown, {
      passive: true
    });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerEnd, { passive: true });
    window.addEventListener('pointercancel', handlePointerEnd, { passive: true });
    this.removeTouchListener = () => {
      this.config.container.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };

    // Scroll interaction: smooth the scroll progress and add a decaying
    // directional impulse while the canvas is visible (scroll down/up).
    if (this.config.scroll_interaction) {
      const handleScroll = () => {
        const scrollTop = window.pageYOffset || document.documentElement.scrollTop || 0;
        const scrollHeight = document.documentElement.scrollHeight - window.innerHeight;
        const dy = scrollTop - this.lastScrollTop;
        this.lastScrollTop = scrollTop;
        this.scrollTarget = scrollHeight > 0 ? scrollTop / scrollHeight : 0;
        if (this.isMobile && this.isVisible && Math.abs(dy) < window.innerHeight * 2) {
          const kick = (dy / Math.max(1, window.innerHeight)) * 2.4;
          this.scrollKick = Math.max(-1.2, Math.min(1.2, this.scrollKick + kick));
        }
      };
      
      document.addEventListener('scroll', handleScroll, { passive: true });
      this.removeScrollListener = () => document.removeEventListener('scroll', handleScroll);
    }
    this.scrollTarget = this.scrollProgress;
    
    // Window resize handler
    const handleResize = () => {
      this.isMobile = isCompact();
      this.frameRate = this.isMobile ? 1000 / 30 : 1000 / 300;
      // Calculate new width/height, but clamp to maxRenderWidth/Height
      let width = window.innerWidth;
      let height = window.innerHeight;
      if (width > this.maxRenderWidth) {
        height = Math.round(height * (this.maxRenderWidth / width));
        width = this.maxRenderWidth;
      }
      if (height > this.maxRenderHeight) {
        width = Math.round(width * (this.maxRenderHeight / height));
        height = this.maxRenderHeight;
      }
      if (width === this.config.width && height === this.config.height) return;
      this.config.width = width;
      this.config.height = height;
      this.canvas.width = width;
      this.canvas.height = height;
      // Recalculate image scaling
      if (this.image && this.image.complete) {
        const imageAspect = this.image.width / this.image.height;
        const canvasAspect = this.config.width / this.config.height;
        if (this.config.orientation === 'horizontal') {
          // Always fill full width, scale height only
          this.imageScale = (this.config.width / this.image.width);
          this.scaledWidth = this.config.width;
          this.scaledHeight = this.image.height * this.imageScale * this.imageScaleFactor;
          this.imageOffsetX = 0;
          this.imageOffsetY = (this.config.height - this.scaledHeight) / 2;
        } else if (imageAspect > canvasAspect) {
          this.imageScale = (this.config.height / this.image.height) * this.imageScaleFactor;
          this.scaledWidth = this.image.width * this.imageScale;
          this.scaledHeight = this.config.height * this.imageScaleFactor;
          this.imageOffsetX = (this.config.width - this.scaledWidth) / 2;
          this.imageOffsetY = (this.config.height - this.scaledHeight) / 2;
        } else {
          this.imageScale = (this.config.width / this.image.width) * this.imageScaleFactor;
          this.scaledWidth = this.config.width * this.imageScaleFactor;
          this.scaledHeight = this.image.height * this.imageScale;
          this.imageOffsetX = (this.config.width - this.scaledWidth) / 2;
          this.imageOffsetY = (this.config.height - this.scaledHeight) / 2;
        }
        // Only trigger a single render, do not restart animation loop
        this.render(performance.now());
      }
    };
    let resizeTimer = null;
    const debouncedResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(handleResize, 140);
    };
    window.addEventListener('resize', debouncedResize, { passive: true });
    this.removeResizeListener = () => {
      clearTimeout(resizeTimer);
      window.removeEventListener('resize', debouncedResize);
    };
  }

  startAnimation() {
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    // Reduced motion: draw one static frame and never start the loop.
    if (this.reducedMotion) {
      requestAnimationFrame((t) => this.render(t));
      return;
    }

    // Pause the loop when the tab is hidden or the canvas is out of view.
    const onVisibilityChange = () => {
      if (document.hidden) this.pause();
      else if (this.isVisible) this.resume();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    this.removeVisibilityListener = () => document.removeEventListener('visibilitychange', onVisibilityChange);

    this._animate = (currentTime) => {
      this.animationId = null;
      if (!this.isVisible || this.isPaused) return;
      if (currentTime - this.lastFrameTime >= this.frameRate) {
        this.render(currentTime);
        this.lastFrameTime = currentTime;
      }
      this.animationId = requestAnimationFrame(this._animate);
    };
    this.resumeAnimation();
  }

  resumeAnimation() {
    if (this.reducedMotion) return;
    if (!this.isVisible || this.isPaused || this.animationId || !this._animate) return;
    this.lastFrameTime = 0;
    this.animationId = requestAnimationFrame(this._animate);
  }

  render(currentTime) {
    if (!this.image || !this.image.complete) return;
    const renderWidth = this.canvas.width;
    const renderHeight = this.canvas.height;
    this.ctx.clearRect(0, 0, renderWidth, renderHeight);
    
    // Update time for animations
    this.time = currentTime * 0.001; // Convert to seconds
    const dt = this.lastRenderTime
      ? Math.min(0.1, Math.max(0, this.time - this.lastRenderTime))
      : 0;
    this.lastRenderTime = this.time;
    if (this.tapPulse > 0) {
      this.tapPulse = Math.max(0, this.tapPulse - dt * 1.7);
    }
    const ease = (rate) => 1 - Math.exp(-Math.max(0, dt) * rate);
    // Drag (finger down/up on the landing): follow the finger, ease back on release.
    this.dragLerp += (this.dragTarget - this.dragLerp) * ease(14);
    if (!this.pointerActive) {
      this.dragTarget += (0 - this.dragTarget) * ease(3.2);
    }
    // Scroll impulse: smooth follow + relaxation after scrolling stops.
    this.scrollLerp += ((this.scrollKick || 0) - this.scrollLerp) * ease(12);
    this.scrollKick = (this.scrollKick || 0) * Math.exp(-Math.max(0, dt) * 2.6);
    if (typeof this.scrollTarget === 'number') {
      this.scrollProgress += (this.scrollTarget - this.scrollProgress) * ease(6);
    }
    
    // Calculate scan parameters with authentic Cargo.site formulas.
    // Mobile scroll makes the scan travel left/right (advancing the wave phase
    // + a small horizontal translation) while only lightly deforming it.
    const scrollTravel = this.scrollLerp * 2.4;
    const scanSpeed = this.config.target_speed * 0.01;
    const scanOffset = this.time * scanSpeed + scrollTravel;
    const scrollPanX = this.scrollLerp * this.config.width * 0.065;
    
    // Mouse and scroll influences (improved for more violent and smooth effect)
    // Lerp mouseX for smoothness
    this.mouseLerp += (this.mouseX - this.mouseLerp) * 0.08; // Lower = smoother
    // MouseWiggle is now much more pronounced
    const mouseWiggle = this.config.mouse_interaction ? (this.mouseLerp - 0.5) * this.config.width * 0.45 : 0; // 0.45 = violence factor
    // Touch/tap pulse: directional wiggle that eases back to the base state.
    const tapWiggle = this.tapPulse > 0
      ? this.tapPulse * this.tapPulse * this.tapDirection * this.config.width * 0.11
      : 0;
    const dragWiggle = this.dragLerp * this.config.width * 0.18;
    // Scroll: mostly travel (above), only a slight deformation ripple.
    const scrollReactWiggle = this.scrollLerp * this.config.width * 0.035;
    const scrollWiggle = this.config.scroll_interaction ? this.scrollProgress * this.config.wiggle * 0.5 : 0;
    // Enhanced wave effect calculation
    const totalWiggle =
      this.config.wiggle + mouseWiggle + tapWiggle + dragWiggle + scrollReactWiggle + scrollWiggle;
    // Render slitscan effect with authentic Cargo.site algorithm
    if (this.config.orientation === 'horizontal') {
      this.renderHorizontalSlitscan(scanOffset, totalWiggle);
    } else {
      this.renderVerticalSlitscan(scanOffset, totalWiggle, scrollPanX);
    }
    // Apply mirroring effects if enabled
    if (this.config.mirror_horizontal || this.config.mirror_vertical) {
      this.applyMirroringEffects();
    }
  }

  renderHorizontalSlitscan(scanOffset, wiggle) {
    const cycleLength = this.config.height / this.config.scan_cycles;
    const half = Math.floor(this.config.height / 2);
    for (let y = 0; y < this.config.height; y++) {
      const cyclePosition = (y % cycleLength) / cycleLength;
      const wave = Math.sin(cyclePosition * Math.PI * 2 + scanOffset) * wiggle;
      let waveY = y + wave;
      let mirror = false;
      if (y >= half) {
        waveY = this.config.height - y + wave;
        mirror = true;
      }
      const sourceY = Math.max(0, Math.min(this.scaledHeight - 1, waveY - this.imageOffsetY));
      if (mirror) {
        this.ctx.save();
        this.ctx.translate(0, y + 1);
        this.ctx.scale(1, -1);
        this.ctx.drawImage(
          this.image,
          0, sourceY / this.imageScale,
          this.image.width, 1 / this.imageScale,
          this.imageOffsetX, 0,
          this.scaledWidth, 1
        );
        this.ctx.restore();
      } else {
        this.ctx.drawImage(
          this.image,
          0, sourceY / this.imageScale,
          this.image.width, 1 / this.imageScale,
          this.imageOffsetX, y,
          this.scaledWidth, 1
        );
      }
    }
  }

  renderVerticalSlitscan(scanOffset, wiggle, panX = 0) {
    // Draw columns as slices. Phones use 1px strips (half the draw calls) and
    // we avoid per-strip save/restore for a big win on mobile GPUs.
    const cycleLength = this.config.width / this.config.scan_cycles;
    const stripWidth = this.isMobile ? 1 : 0.5;
    const ctx = this.ctx;
    ctx.save();
    for (let x = 0; x < this.config.width; x += stripWidth) {
      const cyclePosition = (x % cycleLength) / cycleLength;
      const wave = Math.sin(cyclePosition * Math.PI * 2 + scanOffset) * wiggle;
      const waveX = x + wave + panX;
      const sourceX = Math.max(0, Math.min(this.scaledWidth - stripWidth, waveX - this.imageOffsetX));
      ctx.setTransform(stripWidth, 0, 0, 1, x, this.imageOffsetY);
      ctx.drawImage(
        this.image,
        sourceX / this.imageScale, 0,
        stripWidth / this.imageScale, this.image.height,
        0, 0,
        1, this.scaledHeight
      );
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.restore();
  }

  applyMirroringEffects() {
    if (!this.config.mirror_horizontal && !this.config.mirror_vertical) return;

    // Reuse a single offscreen canvas instead of allocating one per frame.
    if (!this._mirrorCanvas) {
      this._mirrorCanvas = document.createElement('canvas');
    }
    const tempCanvas = this._mirrorCanvas;
    if (tempCanvas.width !== this.config.width) tempCanvas.width = this.config.width;
    if (tempCanvas.height !== this.config.height) tempCanvas.height = this.config.height;
    const tempCtx = tempCanvas.getContext('2d');
    tempCtx.setTransform(1, 0, 0, 1, 0, 0);
    tempCtx.clearRect(0, 0, tempCanvas.width, tempCanvas.height);
    tempCtx.drawImage(this.canvas, 0, 0);

    this.ctx.save();

    // Set up mirroring transforms
    let scaleX = this.config.mirror_horizontal ? -1 : 1;
    let scaleY = this.config.mirror_vertical ? -1 : 1;
    let translateX = this.config.mirror_horizontal ? -this.config.width : 0;
    let translateY = this.config.mirror_vertical ? -this.config.height : 0;

    this.ctx.setTransform(scaleX, 0, 0, scaleY, translateX, translateY);

    // Draw the temp canvas back with mirroring
    this.ctx.drawImage(tempCanvas, 0, 0);

    // Restore transform
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.restore();
  }

  // Backdrop integration methods (authentic Cargo.site patterns)
  setVisibility(visible) {
    this.isVisible = visible;
    if (this.canvas) {
      this.canvas.style.opacity = visible ? '1' : '0';
    }
    if (visible) {
      this.resumeAnimation();
    } else if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  pause() {
    this.isPaused = true;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  resume() {
    this.isPaused = false;
    this.resumeAnimation();
  }

  isPausedState() {
    return this.isPaused;
  }

  // Cleanup method
  destroy() {
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    
    // Remove event listeners
    if (this.removeMouseListener) this.removeMouseListener();
    if (this.removeTouchListener) this.removeTouchListener();
    if (this.removeScrollListener) this.removeScrollListener();
    if (this.removeResizeListener) this.removeResizeListener();
    if (this.removeVisibilityListener) this.removeVisibilityListener();
    
    // Remove canvas
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    
    // Clear references
    this.canvas = null;
    this.ctx = null;
    this.image = null;
  }
}

export default CargoSlitScan;
