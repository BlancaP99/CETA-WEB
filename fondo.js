/* Fondo animado de fotos de drones (el mismo que en la portada).
   Se añade solo: basta con <script src="fondo.js" defer></script> en la página.
   Mantiene la posición del pase de fotos al cambiar de página (sessionStorage). */
(() => {
  const css = `    .background {
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      height: 100dvh;
      z-index: 0;
      overflow: hidden;
      background: var(--brand);
      pointer-events: none;
      isolation: isolate;
    }

    .background__slide {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;

      background-position: center center;
      background-repeat: no-repeat;
      background-size: cover;

      opacity: 0;
      z-index: 1;

      transform: scale(1.04);
      transition:
        opacity 2s ease-in-out,
        transform 9s linear;

      will-change: opacity, transform;
    }

    .background__slide.is-active {
      opacity: 1;
      transform: scale(1);
    }

    /*
      BLUE OVERLAY

      Photographs remain subtly visible.
      Dark blue maintains readability.
    */

    .background__wash {
      position: absolute;
      inset: 0;
      z-index: 5;

      background:
        linear-gradient(
          90deg,
          rgba(0,20,45,.60) 0%,
          rgba(0,30,65,.60) 50%,
          rgba(0,20,45,.60) 100%
        ),
        linear-gradient(
          0deg,
          rgba(0,17,41,.45),
          transparent 35%,
          rgba(0,15,40,.15)
        );
    }
    @media (prefers-reduced-motion:reduce) { .background__slide { transition: none; transform: none; } }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const bg = document.createElement('div');
  bg.className = 'background'; bg.setAttribute('aria-hidden', 'true');
  bg.innerHTML = '<div class="background__slide" id="bgSlideA"></div><div class="background__slide" id="bgSlideB"></div><div class="background__wash"></div>';
  document.body.prepend(bg);
    const backgroundImages = [
      'IMAGENES/dronfondo-1.png',
      'IMAGENES/dronfondo-2.png',
      'IMAGENES/dronfondo-3.png',
      'IMAGENES/dronfondo-4.png',
      'IMAGENES/dronfondo-5.png',
      'IMAGENES/dronfondo-6.png',
      'IMAGENES/dronfondo-7.png',
      'IMAGENES/dronfondo-8.png',
      'IMAGENES/dronfondo-9.jpg',
      'IMAGENES/dronfondo-10.jpg',
      'IMAGENES/dronfondo-11.jpg'
    ];

    const slideDuration = 5500;
    const fadeDuration = 1500;

    const slideElements = [

      document.getElementById('bgSlideA'),
      document.getElementById('bgSlideB')

    ];

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    function loadImage(src) {

      return new Promise(resolve => {

        const img = new Image();

        img.onload = () => resolve(src);

        img.onerror = () => resolve(null);

        img.src = src;

      });

    }

    /*
      Store the beginning of the sequence for the current browser tab.
      Every HTML page must use this same code, image list and duration.
      This preserves the slideshow position across page navigations.
    */
    const slideshowStorageKey = 'ceta-background-start-v1';

    function getSlideshowStart() {
      let start = null;
      try {
        start = Number(sessionStorage.getItem(slideshowStorageKey));
      } catch (_) {
        // The slideshow will still run if browser storage is unavailable.
      }
      if (!Number.isFinite(start) || start <= 0 || start > Date.now()) {
        start = Date.now();
        try {
          sessionStorage.setItem(slideshowStorageKey, String(start));
        } catch (_) {}
      }
      return start;
    }

    async function startBackgroundSlideshow() {
      const validImages = (
        await Promise.all(backgroundImages.map(loadImage))
      ).filter(Boolean);

      if (!validImages.length) return;

      const startTime = getSlideshowStart();
      let lastPair = '';

      // We calculate each frame from the original start time, rather
      // than restarting a timer whenever a new HTML page is loaded.
      function renderBackground() {
        const elapsed = Math.max(0, Date.now() - startTime);
        const index = reducedMotion || validImages.length === 1
          ? 0
          : Math.floor(elapsed / slideDuration) % validImages.length;
        const phase = elapsed % slideDuration;
        const isFading = !reducedMotion && elapsed >= slideDuration && phase < fadeDuration;
        const prevIndex = (index - 1 + validImages.length) % validImages.length;
        const pairKey = `${index}:${isFading ? prevIndex : 'static'}`;

        if (pairKey !== lastPair) {
          slideElements.forEach(el => {
            el.style.transition = 'none';
            el.style.transform = 'scale(1)';
            el.style.opacity = '0';
            el.classList.remove('is-active');
          });
          if (isFading) {
            slideElements[0].style.backgroundImage = `url("${validImages[prevIndex]}")`;
            slideElements[1].style.backgroundImage = `url("${validImages[index]}")`;
          } else {
            slideElements[1].style.backgroundImage = `url("${validImages[index]}")`;
          }
          slideElements[0].style.zIndex = '1';
          slideElements[1].style.zIndex = '2';
          lastPair = pairKey;
        }

        if (isFading) {
          slideElements[0].style.opacity = '1';
          slideElements[1].style.opacity = String(Math.min(1, phase / fadeDuration));
        } else {
          slideElements[0].style.opacity = '0';
          slideElements[1].style.opacity = '1';
        }

        if (!reducedMotion && validImages.length > 1) {
          // Preserve the original subtle slow zoom on each photograph.
          const progress = phase / slideDuration;
          slideElements[1].style.transform = `scale(${(1.04 - 0.04 * progress).toFixed(5)})`;
        }

        if (!reducedMotion && validImages.length > 1) {
          window.requestAnimationFrame(renderBackground);
        }
      }

      renderBackground();
    }

    startBackgroundSlideshow();
})();
