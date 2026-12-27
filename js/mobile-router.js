// Mobile shell: landing nav + project/misc/profile routing.
// Visibility is gated by CSS (css/mobile.css, <=768px).
// The landing stays at the top of the page; projects/misc are revealed below
// it and scrolling back up to the landing returns to the menu (no index bar).

import {
  loadProject,
  prefetchMobileProjectData,
  ensureProjectNav,
  reloadAllProjects,
  syncMobileNegativeSurface
} from './project-loader.js';
import { loadMiscImages, reloadMiscImages } from './misc-loader.js';
import { isCompact } from './viewport.js';

const isMobile = () => isCompact();

// On mobile the browser must not restore the previous scroll offset (e.g.
// reload while a project was open): the shell starts again at the landing.
if (typeof history !== 'undefined' && 'scrollRestoration' in history) {
  try {
    history.scrollRestoration = 'manual';
  } catch {
    // ignore
  }
}

const resetPageScroll = () => {
  try {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, 0);
    root.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
    root.style.scrollBehavior = previous;
  } catch {
    // ignore
  }
};

if (isCompact()) resetPageScroll();

async function buildLandingNav() {
  const overlay = document.getElementById('slitscan-overlay');
  if (!overlay || document.getElementById('landing-nav')) return;

  await ensureProjectNav();

  const nav = document.createElement('nav');
  nav.id = 'landing-nav';

  const nameLink = document.createElement('a');
  nameLink.className = 'nav-link landing-nav-link landing-name-link';
  nameLink.dataset.section = 'profile';
  nameLink.href = '#';
  nameLink.innerHTML = 'MARC<br>VENTOSA<br>SAN MARTINO';
  nav.appendChild(nameLink);

  const headerLinks = Array.from(document.querySelectorAll('.main-nav .nav-link')).filter(
    (link) => link.dataset.section && link.dataset.section !== 'home' && link.dataset.section !== 'profile'
  );

  const linksWrap = document.createElement('div');
  linksWrap.className = 'landing-nav-links';

  headerLinks.forEach((link) => {
    const item = document.createElement('a');
    item.className = 'nav-link landing-nav-link';
    item.dataset.section = link.dataset.section;
    item.href = '#';
    item.textContent = link.textContent.trim();
    linksWrap.appendChild(item);
  });

  nav.appendChild(linksWrap);

  overlay.appendChild(nav);
}

function initMobileProjectRouter() {
  const landingNav = document.getElementById('landing-nav');
  const landingSection = document.getElementById('home');
  if (!landingNav || !landingSection) return;

  let busy = false;
  let activeSectionId = null;
  let landingMode = true;

  const allHideable = () =>
    document.querySelectorAll('.project-section, #misc-section, #profile');

  const profilePanel = document.getElementById('profile');
  if (profilePanel) {
    profilePanel.addEventListener(
      'scroll',
      () => {
        if (!document.body.classList.contains('mobile-profile-open')) return;
        document.body.classList.toggle('mobile-profile-scrolled', profilePanel.scrollTop > 8);
      },
      { passive: true }
    );
  }

  const projectLinks = () =>
    landingNav.querySelectorAll('.landing-nav-links .landing-nav-link');

  const setActiveLink = (targetId) => {
    projectLinks().forEach((link) => {
      link.classList.toggle('active', link.dataset.section === targetId);
    });
  };

  const isProfileOpen = () => document.body.classList.contains('mobile-profile-open');

  // Lock landing scroll when no project is open (no tiny extra scroll, language
  // toggle glued to the year). While a section is open the landing uses lvh as
  // stable flow height so Safari's toolbar changes don't move the project top.
  const setLandingLock = (locked) => {
    const on = Boolean(locked) && isMobile();
    document.documentElement.classList.toggle('mobile-landing-lock', on);
    document.body.classList.toggle('mobile-landing-lock', on);
  };

  const setHasSection = (has) => {
    document.body.classList.toggle('has-mobile-section', Boolean(has) && isMobile());
  };

  const scrollImmediate = (y) => {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, y);
    root.style.scrollBehavior = previous;
  };

  // The slitscan canvas stays visible; it is only paused while the landing is
  // offscreen. Always call resume() too (setVisibility alone may leave it paused).
  const showSlitscan = () => {
    const s = window.slitScan;
    if (!s) return;
    if (typeof s.setVisibility === 'function') s.setVisibility(true);
    if (typeof s.resume === 'function') s.resume();
    if (typeof s.resumeAnimation === 'function') s.resumeAnimation();
    if (typeof s.render === 'function' && s.image && s.image.complete) {
      s.render(performance.now());
    }
  };

  // Keep the mobile full-screen height variable in sync with Safari's dynamic
  // viewport (toolbar/URL bar overlays), without ever shrinking below lvh.
  const isIOSDevice =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let stableMobileHeight = 0;
  let stableOrientation = null;
  const isPortrait = () => window.matchMedia('(orientation: portrait)').matches;
  const syncMobileViewportHeight = () => {
    if (!isMobile()) {
      document.documentElement.style.removeProperty('--mobile-vh');
      landingSection.style.removeProperty('min-height');
      stableMobileHeight = 0;
      stableOrientation = null;
      return;
    }
    const portrait = isPortrait();
    // iOS: compute once per orientation and reuse it. Recomputing on every
    // visualViewport/toolbar animation changed the menu height by a few px and
    // made the nav titles and language label drift while scrolling.
    if (isIOSDevice && stableMobileHeight && portrait === stableOrientation) {
      const px = `${stableMobileHeight}px`;
      document.documentElement.style.setProperty('--mobile-vh', px);
      landingSection.style.minHeight = px;
      return;
    }
    const vv = window.visualViewport;
    let height = Math.max(window.innerHeight || 0, vv ? vv.height || 0 : 0);
    if (isIOSDevice && window.screen) {
      // iOS Safari (full-screen) paints content behind the bottom URL bar but
      // viewport units can report a shorter height. Use the physical screen
      // height in the current orientation so the white landing covers it all.
      const screenSW = window.screen.width || 0;
      const screenSH = window.screen.height || 0;
      const screenFull = portrait
        ? Math.max(screenSW, screenSH)
        : Math.min(screenSW, screenSH);
      if (screenFull > 0) height = Math.max(height, screenFull);
    }
    if (height > 0) {
      stableMobileHeight = Math.round(height);
      stableOrientation = portrait;
      const px = `${stableMobileHeight}px`;
      document.documentElement.style.setProperty('--mobile-vh', px);
      // Inline guard: even if Safari reports a shorter viewport than what it
      // paints behind the bottom bar, the landing section covers the screen.
      landingSection.style.minHeight = px;
    }
  };
  syncMobileViewportHeight();

  const hideSlitscan = () => {
    const s = window.slitScan;
    if (s && typeof s.setVisibility === 'function') s.setVisibility(false);
  };

  const pauseSlitscan = () => {
    const s = window.slitScan;
    if (!s) return;
    // setVisibility(false) also clears isVisible, so the slitscan's
    // visibilitychange handler won't accidentally resume it while a project
    // is open and the user switches tabs.
    if (typeof s.setVisibility === 'function') s.setVisibility(false);
    else if (typeof s.pause === 'function') s.pause();
  };

  // Keep the root surface + iOS edge strips in sync with the active slide and
  // scroll position (see syncMobileNegativeSurface in project-loader.js).
  const setNegativeSurface = () => syncMobileNegativeSurface();

  let surfaceFrame = 0;
  const scheduleSurfaceSync = () => {
    if (surfaceFrame) return;
    surfaceFrame = requestAnimationFrame(() => {
      surfaceFrame = 0;
      setNegativeSurface();
    });
  };

  const hideSections = () => {
    allHideable().forEach((s) => {
      s.classList.add('mobile-hidden-project');
      s.classList.remove('mobile-active-project');
    });
  };

  const setHistory = (section) => {
    try {
      history.replaceState({ ...(history.state || {}), mobileSection: section || null }, '', location.href);
    } catch {
      // ignore (sandboxed contexts)
    }
  };

  const pushSection = (section) => {
    try {
      history.pushState({ mobileSection: section }, '', location.href);
    } catch {
      // ignore
    }
  };

  // Close the open project/misc section and return to the landing.
  const showLanding = () => {
    activeSectionId = null;
    landingMode = true;
    hideSections();
    document.body.classList.remove('mobile-project-view', 'mobile-profile-open');
    setHasSection(false);
    setLandingLock(true);
    const profile = document.getElementById('profile');
    if (profile) profile.classList.remove('profile-fade-in');
    landingSection.classList.add('landing-active');
    setActiveLink(null);
    setNegativeSurface(false);
    showSlitscan();
    scrollImmediate(0);
    setHistory(null);
  };

  // Profile opens as a fade-in overlay over the landing (mobile), with the name
  // link pinned on top. Tapping the name again (or browser back) closes it.
  const openProfile = ({ push = true } = {}) => {
    if (busy) return;
    if (isProfileOpen()) return;
    activeSectionId = null;
    setNegativeSurface(false);
    setHasSection(false);
    setLandingLock(true);
    setActiveLink('profile');
    landingSection.classList.remove('landing-active');
    document.body.classList.remove('mobile-project-view');
    document.body.classList.add('mobile-profile-open');

    allHideable().forEach((s) => {
      if (s.id === 'profile') {
        s.classList.remove('mobile-hidden-project');
        s.classList.add('mobile-active-project');
      } else {
        s.classList.add('mobile-hidden-project');
        s.classList.remove('mobile-active-project');
      }
    });

    hideSlitscan();
    resetPageScroll();
    document.body.classList.remove('mobile-profile-scrolled');

    const target = document.getElementById('profile');
    if (target) {
      target.scrollTop = 0;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => target.classList.add('profile-fade-in'));
      });
    }
    if (push) {
      // If a project was open, neutralise its history entry so closing the
      // bio always returns to the landing, never back into the project.
      if (history.state && history.state.mobileSection) setHistory(null);
      pushSection('profile');
    }
  };

  const closeProfile = ({ fromHistory = false } = {}) => {
    if (!fromHistory && history.state && history.state.mobileSection === 'profile') {
      history.back();
      return;
    }
    const target = document.getElementById('profile');
    if (target) target.classList.remove('profile-fade-in');

    setTimeout(() => {
      if (!document.body.classList.contains('mobile-profile-open')) return;
      document.body.classList.remove(
        'mobile-profile-open',
        'mobile-project-view',
        'mobile-profile-scrolled'
      );
      activeSectionId = null;
      landingMode = true;
      setHasSection(false);
      setLandingLock(true);
      if (target) {
        target.classList.remove('mobile-active-project');
        target.classList.add('mobile-hidden-project');
      }
      landingSection.classList.add('landing-active');
      setActiveLink(null);
      setNegativeSurface(false);
      showSlitscan();
      resetPageScroll();
      requestAnimationFrame(resetPageScroll);
      setHistory(null);
    }, 600);
  };

  const applyProjectShell = (targetId, target) => {
    if (isProfileOpen()) {
      document.body.classList.remove('mobile-profile-open');
      const profile = document.getElementById('profile');
      if (profile) profile.classList.remove('profile-fade-in');
    }
    hideSections();
    target.classList.remove('mobile-hidden-project');
    target.classList.add('mobile-active-project');

    document.body.classList.remove('mobile-profile-open');
    document.body.classList.add('mobile-project-view');
    setHasSection(true);
    setLandingLock(false);
    landingSection.classList.add('landing-active');
    setActiveLink(targetId);
    activeSectionId = targetId;
    landingMode = false;
    setNegativeSurface(target.classList.contains('has-negative'));
    // Stop the slitscan loop as soon as we leave the landing; the observer
    // resumes it as soon as the landing scrolls back into view.
    pauseSlitscan();
  };

  const scrollToSection = (target) => {
    // Wait one frame so the newly revealed section has a stable layout before
    // measuring its offset; scrollTo called in the same click tick can be
    // dropped by the browser before the new document height is applied.
    requestAnimationFrame(() => {
      const targetY = Math.max(0, target.getBoundingClientRect().top + window.scrollY);
      // Instant jump to the section (the section fade supplies the transition);
      // smooth scrolling can be delayed or dropped while the page repaints.
      scrollImmediate(targetY);

      // Safety net for iOS Safari: if the page still cannot scroll far enough
      // to put the project top at the viewport top (leaving a strip of the
      // white landing visible), grow the section's tail and retry.
      requestAnimationFrame(() => {
        if (!isMobile() || activeSectionId === null) return;
        const drift = target.getBoundingClientRect().top;
        if (drift > 1) {
          const extra = Math.ceil(drift) + 4;
          const current = parseFloat(getComputedStyle(target).paddingBottom) || 0;
          target.style.setProperty('padding-bottom', `${current + extra}px`, 'important');
          scrollImmediate(Math.max(0, target.getBoundingClientRect().top + window.scrollY));
        }
      });
    });
  };

  const showOnly = async (targetId, { push = true } = {}) => {
    if (targetId === 'profile') {
      if (isProfileOpen()) return;
      openProfile({ push });
      return;
    }
    if (busy) return;
    busy = true;
    try {
      if (targetId === 'misc-section') {
        const target = document.getElementById(targetId);
        if (!target) return;
        applyProjectShell(targetId, target);
        if (push) pushSection(targetId);
        try {
          await loadMiscImages();
        } catch {
          // keep the shell; a retry happens on the next open
        }
        scrollToSection(target);
        return;
      }

      // Projects load while the landing stays visible, then the page scrolls
      // down to the new section.
      const loaded = await loadProject(targetId);
      const target = loaded || document.getElementById(targetId);
      if (!target) return;
      applyProjectShell(targetId, target);
      if (push) pushSection(targetId);
      scrollToSection(target);
    } finally {
      busy = false;
    }
  };

  const handleHistory = (state) => {
    const section = state && state.mobileSection;
    if (section === 'profile') {
      if (!isProfileOpen()) openProfile({ push: false });
      return;
    }

    if (isProfileOpen()) {
      // Closing the bio always lands on the landing, even if a project was
      // open before opening the profile.
      closeProfile({ fromHistory: true });
      return;
    }

    if (section) {
      showOnly(section, { push: false });
    } else {
      showLanding();
    }
  };

  landingNav.querySelectorAll('.landing-nav-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isMobile() || busy) return;
      const targetId = link.dataset.section;
      if (targetId === 'profile' && isProfileOpen()) {
        closeProfile();
        return;
      }
      showOnly(targetId, { push: true });
    });

    // Warm the section while the finger touches the link so the switch feels
    // immediate; still idempotent when the click arrives.
    link.addEventListener(
      'pointerdown',
      () => {
        if (!isMobile()) return;
        const id = link.dataset.section;
        if (!id || id === 'profile' || id === 'misc-section') return;
        loadProject(id).then((sec) => {
          if (
            sec &&
            isMobile() &&
            !sec.classList.contains('mobile-active-project')
          ) {
            sec.classList.add('mobile-hidden-project');
          }
        });
      },
      { passive: true }
    );
  });

  window.addEventListener('popstate', (e) => {
    if (!isMobile()) return;
    handleHistory(e.state);
  });

  document.addEventListener('keydown', (e) => {
    if (!isMobile() || e.key !== 'Escape') return;
    if (isProfileOpen()) closeProfile();
    else if (activeSectionId) {
      if (history.state && history.state.mobileSection) history.back();
      else showLanding();
    }
  });

  // The landing stays in the flow above the open project, so scrolling up
  // simply reveals the menu and scrolling down returns to the project. The
  // project is never closed by scrolling: the user can hesitate, peek at the
  // menu and come back. Only the menu-only UI (language switch) toggles once
  // the landing is essentially at the top.
  const syncLandingFromScroll = () => {
    if (!isMobile() || isProfileOpen() || !activeSectionId) return;
    // Only switch the menu UI when the user is really at the top. Using a
    // percentage threshold + programmatic snap fought Safari's native scroll
    // and exposed the project section below the landing.
    const atLanding = window.scrollY <= 6;
    if (atLanding === landingMode) return;
    landingMode = atLanding;
    document.body.classList.toggle('mobile-project-view', !atLanding);
    if (atLanding) {
      showSlitscan();
      requestAnimationFrame(() => {
        syncMobileViewportHeight();
        showSlitscan();
      });
      setTimeout(() => {
        if (landingMode && !document.hidden) showSlitscan();
      }, 180);
    }
  };

  window.addEventListener(
    'scroll',
    () => {
      if (!isMobile()) return;
      syncLandingFromScroll();
      scheduleSurfaceSync();
    },
    { passive: true }
  );

  // Safari toolbars change the visual viewport height while scrolling; keep
  // the full-screen height, negative root/edge strips and slitscan in sync.
  const syncViewportAndSurface = () => {
    syncMobileViewportHeight();
    scheduleSurfaceSync();
    if (isMobile() && landingMode && !isProfileOpen() && !document.hidden) {
      showSlitscan();
    }
  };
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewportAndSurface, {
      passive: true
    });
  }
  window.addEventListener('resize', syncViewportAndSurface, { passive: true });
  window.addEventListener('orientationchange', syncViewportAndSurface, { passive: true });

  // Pause the slitscan while the landing is offscreen and resume it as soon as
  // any part of the landing comes back into view (scrolling up or returning).
  if ('IntersectionObserver' in window) {
    const homeObserver = new IntersectionObserver(
      (entries) => {
        if (!isMobile()) return;
        entries.forEach((entry) => {
          if (isProfileOpen()) return;
          if (entry.isIntersecting) {
            showSlitscan();
          } else if (activeSectionId && !landingMode) {
            pauseSlitscan();
          }
        });
      },
      { threshold: 0.01 }
    );
    homeObserver.observe(landingSection);
  }

  if (isMobile()) {
    hideSections();
    landingSection.classList.add('landing-active');
    document.body.classList.remove('mobile-project-view', 'mobile-profile-open');
    setHasSection(false);
    setLandingLock(true);
    resetPageScroll();
    showSlitscan();
    setHistory(null);
    requestAnimationFrame(resetPageScroll);
    window.addEventListener('load', resetPageScroll, { once: true });
    window.addEventListener('pageshow', resetPageScroll);
    // iOS Safari can restore the old scroll offset slightly after load.
    [80, 250, 500].forEach((ms) => {
      setTimeout(() => {
        if (!activeSectionId && !isProfileOpen()) resetPageScroll();
      }, ms);
    });
  }

  let lastMobile = isMobile();
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(async () => {
      const nowMobile = isMobile();
      if (nowMobile === lastMobile) return;
      lastMobile = nowMobile;
      if (!nowMobile) {
        activeSectionId = null;
        landingMode = true;
        setNegativeSurface(false);
        setHasSection(false);
        setLandingLock(false);
        document.body.classList.remove('mobile-project-view', 'mobile-profile-open');
        document
          .querySelectorAll('.profile-fade-in')
          .forEach((s) => s.classList.remove('profile-fade-in'));
        document
          .querySelectorAll('.mobile-hidden-project, .mobile-active-project')
          .forEach((s) => {
            s.classList.remove('mobile-hidden-project', 'mobile-active-project');
          });
        setActiveLink(null);
        syncMobileViewportHeight();
        showSlitscan();
        await reloadAllProjects();
        if (document.querySelector('#misc-section .misc-mini-gallery')) {
          await reloadMiscImages();
        }
      } else {
        showLanding();
        if (document.querySelector('#misc-section .misc-mini-gallery')) {
          await reloadMiscImages();
        }
      }
    }, 200);
  });

  // Rebuild projects when the language changes (mobile). The language toggle
  // lives on the landing/profile, so returning to the landing is safe.
  window.addEventListener('languagechange', () => {
    if (!isMobile()) return;
    const profileOpen = isProfileOpen();
    document.querySelectorAll('.project-section').forEach((s) => s.remove());
    if (profileOpen) return;
    if (activeSectionId) {
      showLanding();
    } else {
      hideSections();
      setNegativeSurface();
      setHistory(null);
    }
  });
}

async function bootstrap() {
  if (isCompact()) resetPageScroll();
  await buildLandingNav();
  initMobileProjectRouter();

  // On mobile, warm the lightweight data caches (manifest, projects.json, text
  // files) during idle time so opening a project feels instant. Images are left
  // lazy so the page isn't overloaded.
  if (isMobile()) {
    if ('requestIdleCallback' in window) {
      requestIdleCallback(() => prefetchMobileProjectData(), { timeout: 4000 });
    } else {
      setTimeout(() => prefetchMobileProjectData(), 1500);
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
