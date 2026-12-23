// Mobile shell: landing nav + project/misc/profile routing.
// Visibility is gated by CSS (css/mobile.css, <=768px). The project view hides
// the landing entirely and uses a persistent minimal bar + browser history.

import {
  loadProject,
  prefetchMobileProjectData,
  ensureProjectNav,
  reloadAllProjects
} from './project-loader.js';
import { loadMiscImages } from './misc-loader.js';

const MOBILE_BP = 768;
const isMobile = () => window.innerWidth <= MOBILE_BP;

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
  const backBtn = document.getElementById('mobile-back');
  const projectTitle = document.getElementById('mobile-project-title');
  if (!landingNav || !landingSection) return;

  let busy = false;

  const allHideable = () =>
    document.querySelectorAll('.project-section, #misc-section, #profile');

  const projectLinks = () =>
    landingNav.querySelectorAll('.landing-nav-links .landing-nav-link');

  const setActiveLink = (targetId) => {
    projectLinks().forEach((link) => {
      link.classList.toggle('active', link.dataset.section === targetId);
    });
  };

  const isProfileOpen = () => document.body.classList.contains('mobile-profile-open');
  const isProjectView = () => document.body.classList.contains('mobile-project-view');

  const fadeSlitscan = (visible) => {
    if (window.slitScan && typeof window.slitScan.setVisibility === 'function') {
      window.slitScan.setVisibility(visible);
    }
  };

  const labelFor = (targetId) => {
    const links = Array.from(landingNav.querySelectorAll('.landing-nav-link'));
    const link = links.find((l) => l.dataset.section === targetId);
    if (link) return link.textContent.replace(/\s+/g, ' ').trim();
    if (targetId === 'misc-section') return ':~}';
    return String(targetId || '').toUpperCase();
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

  // Show the landing and hide every project/misc/profile section.
  const showLanding = () => {
    hideSections();
    document.body.classList.remove('mobile-project-view', 'mobile-profile-open');
    const profile = document.getElementById('profile');
    if (profile) profile.classList.remove('profile-fade-in');
    landingSection.classList.add('landing-active');
    setActiveLink(null);
    if (projectTitle) projectTitle.textContent = '';
    fadeSlitscan(true);
    window.scrollTo(0, 0);
  };

  // Profile opens as a fade-in overlay over the landing (mobile), with the name
  // link pinned on top. Tapping the name again (or browser back) closes it.
  const openProfile = ({ push = true } = {}) => {
    if (busy) return;
    if (isProfileOpen()) return;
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

    fadeSlitscan(false);

    const target = document.getElementById('profile');
    if (target) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => target.classList.add('profile-fade-in'));
      });
    }
    if (push) pushSection('profile');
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
      document.body.classList.remove('mobile-profile-open');
      if (target) {
        target.classList.remove('mobile-active-project');
        target.classList.add('mobile-hidden-project');
      }
      landingSection.classList.add('landing-active');
      setActiveLink(null);
      fadeSlitscan(true);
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
    landingSection.classList.remove('landing-active');
    setActiveLink(targetId);
    if (projectTitle) projectTitle.textContent = labelFor(targetId);
    fadeSlitscan(false);
    window.scrollTo(0, 0);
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
      // Misc images are measured against the real section layout, so reveal
      // the section shell first and then load/place the collage.
      if (targetId === 'misc-section') {
        const target = document.getElementById(targetId);
        if (!target) return;
        applyProjectShell(targetId, target);
        try {
          await loadMiscImages();
        } catch {
          // keep the shell; a retry happens on the next open
        }
        window.scrollTo(0, 0);
        if (push) pushSection(targetId);
        return;
      }

      // Projects load while the landing stays visible, then switch atomically
      // so the section always exists during the class update.
      const loaded = await loadProject(targetId);
      const target = loaded || document.getElementById(targetId);
      if (!target) return;
      applyProjectShell(targetId, target);
      if (push) pushSection(targetId);
    } finally {
      busy = false;
    }
  };

  // Back control: return to the landing, preferring real browser history.
  const goBackToLanding = () => {
    if (busy) return;
    if (!isProjectView()) return;
    if (history.state && history.state.mobileSection) {
      history.back();
    } else {
      showLanding();
    }
  };

  const handleHistory = (state) => {
    const section = state && state.mobileSection;
    if (section === 'profile') {
      if (!isProfileOpen()) openProfile({ push: false });
      return;
    }

    if (isProfileOpen()) {
      if (!section) {
        closeProfile({ fromHistory: true });
        return;
      }
      document.body.classList.remove('mobile-profile-open');
      const profile = document.getElementById('profile');
      if (profile) profile.classList.remove('profile-fade-in');
      hideSections();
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
        // Build the hidden section ahead of the click; never hide a section
        // that has just become active in the meantime.
        loadProject(id).then((sec) => {
          if (
            sec &&
            isMobile() &&
            !isProjectView() &&
            !sec.classList.contains('mobile-active-project')
          ) {
            sec.classList.add('mobile-hidden-project');
          }
        });
      },
      { passive: true }
    );
  });

  backBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    goBackToLanding();
  });

  window.addEventListener('popstate', (e) => {
    if (!isMobile()) return;
    handleHistory(e.state);
  });

  document.addEventListener('keydown', (e) => {
    if (!isMobile() || e.key !== 'Escape') return;
    if (isProfileOpen()) closeProfile();
    else if (isProjectView()) goBackToLanding();
  });

  if (isMobile()) {
    hideSections();
    landingSection.classList.add('landing-active');
    document.body.classList.remove('mobile-project-view', 'mobile-profile-open');
    fadeSlitscan(true);
    setHistory(null);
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
        if (projectTitle) projectTitle.textContent = '';
        fadeSlitscan(true);
        await reloadAllProjects();
        await loadMiscImages();
      } else {
        showLanding();
        setHistory(null);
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
    showLanding();
    setHistory(null);
  });
}

async function bootstrap() {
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
