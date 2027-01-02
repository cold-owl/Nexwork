#!/usr/bin/env bash
set -euo pipefail

# Reproducible browser verification for Nexwork visual blinking/flickering fixes.
# Uses globally installed playwright-cli (headless Chromium) against http://localhost:3000.

APP_URL="${1:-http://localhost:3000}"
OUT_DIR=".playwright-cli"
mkdir -p "$OUT_DIR"

cleanup() {
  playwright-cli close >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[1/5] Opening ${APP_URL}..."
playwright-cli open "$APP_URL" >/dev/null
playwright-cli resize 1440 900 >/dev/null
sleep 1.5

# Capture early loading frame before 3D world finishes initializing
playwright-cli screenshot --filename="${OUT_DIR}/blink-01-cold-load.png" >/dev/null || true

echo "[2/5] Waiting for 3D world ready and auditing dark+day saved theme preservation..."
playwright-cli eval "new Promise((resolve) => {
  const start = Date.now();
  const check = () => {
    const root = document.querySelector('[data-testid=\"draftwork-world-root\"]');
    if (root && root.getAttribute('data-world-ready') === 'true') {
      resolve({ readyMs: Date.now() - start, tod: document.documentElement.dataset.timeOfDay });
      return;
    }
    if (Date.now() - start > 30000) {
      resolve({ timedOut: true, readyMs: Date.now() - start });
      return;
    }
    setTimeout(check, 250);
  };
  check();
})"

# Verify dark theme + saved day timeOfDay does NOT flash to night on reload
playwright-cli eval "(() => {
  localStorage.setItem('draftwork_theme', 'dark');
  localStorage.setItem('draftwork.nocturne.render-settings.v2', JSON.stringify({
    timeOfDay: 'day',
    cameraMode: 'third-person',
    thirdPersonDistanceM: 7.5,
    resolutionScale: 1.0,
    crowdDensity: 'medium',
    drawDistance: 'far',
    ambientMotion: true
  }));
  return true;
})()" >/dev/null

playwright-cli goto "$APP_URL" >/dev/null
sleep 3
playwright-cli eval "new Promise((resolve) => {
  const start = Date.now();
  const check = () => {
    const root = document.querySelector('[data-testid=\"draftwork-world-root\"]');
    if (root && root.getAttribute('data-world-ready') === 'true') {
      setTimeout(() => {
        const diag = window.__draftworkWorldDebug?.blinkDiagnostics ?? null;
        resolve({
          theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          todDom: document.documentElement.dataset.timeOfDay,
          loadingMapStillPresent: Boolean(document.querySelector('[data-testid=\"draftwork-world-loading-map\"]')),
          waystoneWebGLCount: document.querySelectorAll('canvas').length,
          recentEvents: diag?.recentEvents?.slice(-10) ?? []
        });
      }, 600);
      return;
    }
    if (Date.now() - start > 30000) {
      resolve({ timedOut: true });
      return;
    }
    setTimeout(check, 250);
  };
  check();
})"
playwright-cli screenshot --filename="${OUT_DIR}/blink-02-dark-day-ready.png" >/dev/null || true

echo "[3/5] Installing MutationObserver and testing /, /discover, /community, /, /academy, /..."
playwright-cli eval "(() => {
  const hostEl = document.querySelector('[data-testid=\"adaptive-workspace-host\"]');
  const canvasEl = document.querySelector('[data-testid=\"draftwork-world-root\"] canvas');
  window.__blinkAudit = {
    initialHostConnected: Boolean(hostEl),
    initialHost: hostEl,
    initialCanvas: canvasEl,
    hostAdds: 0,
    hostRemoves: 0,
    canvasAdds: 0,
    canvasRemoves: 0,
  };
  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.getAttribute?.('data-testid') === 'adaptive-workspace-host' || n.querySelector?.('[data-testid=\"adaptive-workspace-host\"]')) {
          window.__blinkAudit.hostAdds += 1;
        }
        if (n.tagName === 'CANVAS' || n.querySelector?.('[data-testid=\"draftwork-world-root\"] canvas')) {
          window.__blinkAudit.canvasAdds += 1;
        }
      }
      for (const n of m.removedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.getAttribute?.('data-testid') === 'adaptive-workspace-host' || n.querySelector?.('[data-testid=\"adaptive-workspace-host\"]')) {
          window.__blinkAudit.hostRemoves += 1;
        }
        if (n.tagName === 'CANVAS' || n.querySelector?.('[data-testid=\"draftwork-world-root\"] canvas')) {
          window.__blinkAudit.canvasRemoves += 1;
        }
      }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });
  window.__blinkAuditObserver = mo;
  return { initialHostConnected: window.__blinkAudit.initialHostConnected };
})()"

for route in "/discover" "/community" "/" "/academy" "/"; do
  playwright-cli eval "(() => {
    window.history.pushState({}, '', '${route}');
    window.dispatchEvent(new PopStateEvent('popstate'));
    return location.pathname;
  })()" >/dev/null
  sleep 0.7
done

playwright-cli eval "(() => {
  window.__blinkAuditObserver?.disconnect();
  const hostNow = document.querySelector('[data-testid=\"adaptive-workspace-host\"]');
  const canvasNow = document.querySelector('[data-testid=\"draftwork-world-root\"] canvas');
  return {
    sameHost: hostNow === window.__blinkAudit.initialHost && Boolean(hostNow),
    sameCanvas: canvasNow === window.__blinkAudit.initialCanvas && Boolean(canvasNow),
    hostAdds: window.__blinkAudit.hostAdds,
    hostRemoves: window.__blinkAudit.hostRemoves,
    canvasAdds: window.__blinkAudit.canvasAdds,
    canvasRemoves: window.__blinkAudit.canvasRemoves,
  };
})()"
playwright-cli screenshot --filename="${OUT_DIR}/blink-03-post-nav.png" >/dev/null || true

echo "[4/5] Testing viewport resize matrix..."
for size in "1024 768" "768 1024" "1440 900"; do
  w="${size% *}"
  h="${size#* }"
  playwright-cli resize "$w" "$h" >/dev/null
  sleep 0.5
  playwright-cli eval "(() => {
    const c = document.querySelector('[data-testid=\"draftwork-world-root\"] canvas');
    return { vw: innerWidth, vh: innerHeight, bufW: c?.width ?? 0, bufH: c?.height ?? 0 };
  })()"
done
playwright-cli screenshot --filename="${OUT_DIR}/blink-04-post-resize.png" >/dev/null || true

echo "[5/5] Checking browser console errors..."
playwright-cli console error || true
echo "Done."
