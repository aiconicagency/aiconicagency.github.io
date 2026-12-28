// api.js — warstwa providerów generowania wzorów tatuaży.
// ZERO kluczy API w tym pliku. Klucz żyje wyłącznie w sekretach Workera
// (Cloudflare Worker: wrangler secret put ...) — patrz worker/worker.js i DEPLOY.md.
//
// Tryb demo: CONFIG.apiEndpoint jest pusty -> generate() zwraca 4 przykładowe
// wzory z katalogu samples/. Podgląd na skórze i szablon działają w pełni
// także w trybie demo (na przykładowych wzorach lub wgranych przez użytkownika).
// Po wdrożeniu Workera wystarczy wpisać jego URL w CONFIG.apiEndpoint.

const TattooGen = (() => {
  const CONFIG = {
    // URL wdrożonego Workera, np.:
    // 'https://tattoo-gen-proxy.twoja-subdomena.workers.dev/generate'
    // Puste = tryb demo (bez generowania, przykładowe wzory).
    apiEndpoint: 'https://tattoo-gen-proxy.mxtaiconic60.workers.dev/generate',
    // Domyślny provider: 'cloudflare' (FLUX.1 schnell, darmowy, komercyjnie OK).
    // Alternatywy: 'nvidia' (FLUX.1-dev — UWAGA licencja non-commercial, patrz DEPLOY.md),
    // 'fal' (pay-as-you-go, Nano Banana / wideo).
    provider: 'cloudflare',
    demoSamples: [
      'samples/blazen-szkielet.webp',
      'samples/meduza-flat.webp',
      'samples/cleo-sylwetka.webp',
      'samples/dripping-blackwork-1.png',
    ],
  };

  // Presety stylów — fragment promptu po angielsku (modele rozumieją EN najlepiej).
  // 'dripping' pochodzi z karty stylu ~/workspace/tattoo-tool/styles/blackwork-dripping-gothic.md
  const STYLES = {
    blackwork: { label: 'Blackwork', prompt: 'bold blackwork tattoo flash, solid black fills, thin white negative-space lines for internal detail' },
    oldschool: { label: 'Old school', prompt: 'American traditional old school tattoo flash, bold black outlines, limited black and red palette' },
    linework:  { label: 'Linework / fine line', prompt: 'fine line tattoo design, thin precise black lines, minimal, elegant' },
    dotwork:   { label: 'Dotwork', prompt: 'dotwork tattoo design, stippled black dots shading, no grey wash' },
    dripping:  { label: 'Dripping gothic', prompt: 'bold blackwork tattoo flash, solid black silhouette fills, thin white negative-space lines for internal detail, long black ink drips hanging from the bottom of the motif, one tiny red accent only in the eyes, flat design, no grey shading, no gradients, gothic dark motifs' },
    y2k:       { label: 'Y2K', prompt: 'Y2K tattoo flash, bold black outlines, chrome details, playful' },
  };

  // To jest kluczowe dla szablonu: szarości i gradienty rozpadają się przy progu.
  const STENCIL_SUFFIX = 'Clean black line art on pure white background, bold clear outlines, no shading, no grey wash, no gradients, no colour, no text, no watermark, single design centred, high contrast, stencil-ready tattoo flash design.';

  function buildPrompt(idea, styleKey, placement) {
    const ideaTxt = (idea || '').trim() || 'swallow with anchor';
    const style = STYLES[styleKey] || STYLES.blackwork;
    return 'Tattoo flash design: ' + ideaTxt + ', ' + style.prompt +
      ', for ' + (placement || 'forearm') + '. ' + STENCIL_SUFFIX;
  }

  function isDemo() { return !CONFIG.apiEndpoint; }

  // Zwraca: [{src, label, demo, prompt}] — 4 warianty.
  // Fallback: gdy wybrany darmowy silnik zwróci błąd (np. HTTP 500 jak 27.12),
  // próbujemy drugi darmowy silnik, zanim pokażemy błąd użytkownikowi.
  const FREE_FALLBACK = { cloudflare: 'nvidia', nvidia: 'cloudflare' };
  // NVIDIA przy filtrze treści zwraca HTTP 200 i w pełni czarny placeholder
  // (finishReason CONTENT_FILTERED, którego Worker nie przekazuje) — 28.12
  // każdy prompt dawał identyczny czarny 1024×1024. Wykrywamy czerń na
  // próbce pikseli i traktujemy jak błąd silnika -> fallback na drugi.
  function isBlackImage(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 32; c.height = 32;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, 32, 32);
          const d = ctx.getImageData(0, 0, 32, 32).data;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i] > 16 || d[i + 1] > 16 || d[i + 2] > 16) return resolve(false);
          }
          resolve(true);
        } catch (e) { resolve(false); }
      };
      img.onerror = () => resolve(false);
      img.src = src;
    });
  }
  async function generateOnce(provider, prompt) {
    const res = await fetch(CONFIG.apiEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, prompt, count: 4 }),
    });
    if (!res.ok) throw new Error(provider + ': HTTP ' + res.status);
    const data = await res.json();
    if (!data.images || !data.images.length) throw new Error(provider + ': brak obrazów');
    const checks = await Promise.all(data.images.map(isBlackImage));
    const good = data.images.filter((_, i) => !checks[i]);
    if (!good.length) throw new Error(provider + ': czarny obraz (filtr treści)');
    return good;
  }
  async function generate({ idea, style, placement }) {
    const prompt = buildPrompt(idea, style, placement);
    if (isDemo()) return demoGenerate(prompt);
    const order = [CONFIG.provider, FREE_FALLBACK[CONFIG.provider]].filter(Boolean);
    let lastErr;
    for (const provider of order) {
      try {
        const images = await generateOnce(provider, prompt);
        return images.map((src, i) => ({ src, label: 'Wariant ' + (i + 1), demo: false, prompt, provider }));
      } catch (e) { lastErr = e; }
    }
    throw new Error('Generowanie chwilowo niedostępne (' + (lastErr && lastErr.message) + '). Spróbuj ponownie za chwilę albo napisz WZÓR w DM.');
  }

  // Tryb demo: 4 przykładowe wzory (w losowej kolejności).
  function demoGenerate(prompt) {
    const arr = CONFIG.demoSamples.slice().sort(() => Math.random() - 0.5);
    return Promise.resolve(arr.map((src, i) => ({
      src, label: 'Wariant ' + (i + 1) + ' (demo)', demo: true, prompt,
    })));
  }

  return { CONFIG, STYLES, buildPrompt, generate, isDemo };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = TattooGen;
