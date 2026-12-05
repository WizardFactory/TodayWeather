(() => {
  const id = document.currentScript.dataset.measurementId;
  if (!/^G-[A-Z0-9]+$/.test(id)) return;
  const controls = document.getElementById('analytics-preferences');
  const settings = document.getElementById('analytics-settings');
  const options = document.getElementById('analytics-options');
  const readChoice = () => document.cookie.match(/(?:^|; )tw_consent=(granted|denied)(?:;|$)/)?.[1];
  const page = new URL(location.pathname, location.origin);
  const incoming = new URLSearchParams(location.search);
  const campaigns = {
    utm_source: ['google', 'todayweather.ai'],
    utm_medium: ['cpc', 'web'],
    utm_campaign: ['landing', 'winter_2026_12'],
    utm_content: ['gloves', 'daycare', 'snow'],
  };
  for (const [field, allowed] of Object.entries(campaigns)) {
    const value = incoming.get(field);
    if (allowed.includes(value)) page.searchParams.set(field, value);
  }
  const changes = typeof BroadcastChannel === 'function' ? new BroadcastChannel('landing-consent') : null;
  let started = false;

  function setExpanded(expanded) {
    options.hidden = !expanded;
    settings.setAttribute('aria-expanded', String(expanded));
  }

  function command() {
    window.dataLayer.push(arguments);
  }

  function start() {
    if (started || readChoice() !== 'granted') return;
    // The tag can inspect the document before it processes queued settings.
    // Start on a clean URL and, when needed, a document with no referrer.
    if (location.search !== page.search || location.hash || document.referrer) {
      try {
        if (sessionStorage.getItem('tw_cleaning_landing_url')) return;
        sessionStorage.setItem('tw_cleaning_landing_url', '1');
      } catch {
        return;
      }
      location.replace(page.href);
      return;
    }
    try { sessionStorage.removeItem('tw_cleaning_landing_url'); } catch { /* Already clean. */ }
    started = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = command;
    command('consent', 'default', {analytics_storage: 'denied', ad_storage: 'denied',
      ad_user_data: 'denied', ad_personalization: 'denied'});
    command('consent', 'update', {analytics_storage: 'granted'});
    command('js', new Date());
    command('set', {page_location: page.href,
      page_referrer: '', page_title: 'TodayWeather Landing', cookie_domain: 'none',
      allow_google_signals: false, allow_ad_personalization_signals: false, locale: document.documentElement.lang});
    command('config', id, {send_page_view: true, page_location: page.href, page_referrer: '',
      cookie_domain: 'none', allow_google_signals: false, allow_ad_personalization_signals: false});
    const tag = document.createElement('script');
    tag.async = true;
    tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
    document.head.append(tag);
  }

  function clearMeasurement() {
    if (started) window['ga-disable-' + id] = true;
    for (const name of ['_ga', '_ga_' + id.slice(2)]) {
      const expire = name + '=; Max-Age=0; Path=/; Secure; SameSite=Lax';
      document.cookie = expire;
      document.cookie = expire + '; Domain=' + location.hostname;
    }
    if (started) location.reload();
  }

  function choose(choice) {
    document.cookie = 'tw_consent=' + choice + '; Path=/; Max-Age=15552000; SameSite=Lax; Secure';
    changes?.postMessage(choice);
    if (choice === 'denied') {
      clearMeasurement();
      if (started) return;
    }
    start();
    setExpanded(false);
    settings.focus();
  }

  controls.hidden = false;
  setExpanded(!readChoice());
  settings.addEventListener('click', () => setExpanded(options.hidden));
  document.getElementById('analytics-grant').addEventListener('click', () => choose('granted'));
  document.getElementById('analytics-deny').addEventListener('click', () => choose('denied'));
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[data-cta][data-placement]');
    if (link && started && readChoice() === 'granted') {
      command('event', 'cta_click', {send_to: id, target: link.dataset.cta,
        placement: link.dataset.placement, locale: document.documentElement.lang});
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && started && readChoice() !== 'granted') location.reload();
  });
  changes?.addEventListener('message', () => {
    if (readChoice() !== 'granted') clearMeasurement();
  });
  if (readChoice() !== 'granted') clearMeasurement();
  start();
})();
