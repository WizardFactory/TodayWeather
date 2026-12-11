(() => {
  const id = document.currentScript.dataset.measurementId;
  if (!/^G-[A-Z0-9]+$/.test(id)) return;
  const COPY = {
    ko: {
      label: '분석 설정',
      notice: '선택 사항입니다. 동의하면 Google Analytics가 쿠키를 사용해 랜딩 방문과 앱·스토어 버튼 클릭을 측정합니다. 광고 개인 최적화에는 사용하지 않습니다. 하단 ‘분석 설정’에서 언제든 철회할 수 있습니다.',
      grant: '동의',
      deny: '거부',
      withdraw: '동의 철회',
    },
    en: {
      label: 'Analytics settings',
      notice: 'Analytics is optional. If you agree, Google Analytics uses cookies to measure visits to this landing page and clicks on app and store buttons. We do not use this data for personalized advertising. You can withdraw consent at any time in the analytics settings in the footer.',
      grant: 'Accept',
      deny: 'Decline',
      withdraw: 'Withdraw consent',
    },
    ja: {
      label: '解析設定',
      notice: 'アクセス解析は任意です。同意すると、Google Analytics が Cookie を使ってこのページへの訪問とアプリ・ストアボタンのクリックを計測します。広告のパーソナライズには使用しません。ページ下部の解析設定でいつでも同意を撤回できます。',
      grant: '同意',
      deny: '拒否',
      withdraw: '同意を撤回',
    },
  };
  const resolveLocale = () => {
    const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const tag of candidates) {
      const base = tag?.toLowerCase().split('-')[0];
      if (base && base in COPY) return base;
    }
    const docLang = document.documentElement.lang?.toLowerCase().split('-')[0];
    return docLang && docLang in COPY ? docLang : 'ko';
  };
  const controls = document.getElementById('analytics-preferences');
  const settings = document.getElementById('analytics-settings');
  const options = document.getElementById('analytics-options');
  const notice = document.getElementById('analytics-notice');
  const grantButton = document.getElementById('analytics-grant');
  const denyButton = document.getElementById('analytics-deny');
  const activeLocale = resolveLocale();
  const copy = COPY[activeLocale];
  const readChoice = () => document.cookie.match(/(?:^|; )tw_consent=(granted|denied)(?:;|$)/)?.[1];
  const syncCopy = () => {
    controls.setAttribute('lang', activeLocale);
    controls.setAttribute('aria-label', copy.label);
    settings.textContent = copy.label;
    if (notice) {
      notice.setAttribute('lang', activeLocale);
      notice.textContent = copy.notice;
    }
    grantButton.textContent = copy.grant;
    denyButton.textContent = readChoice() === 'granted' ? copy.withdraw : copy.deny;
  };
  const page = new URL(location.pathname, location.origin);
  const incoming = new URLSearchParams(location.search);
  const campaigns = {
    utm_source: ['google', 'todayweather.ai'],
    utm_medium: ['cpc', 'web'],
    utm_campaign: ['landing', 'winter_2026_12', 'yesterday_search_2026_12', 'yesterday_dg_2026_12'],
    utm_content: ['gloves', 'daycare', 'snow', 'compare', 'widget', 'number', 'simple'],
  };
  for (const [field, allowed] of Object.entries(campaigns)) {
    const value = incoming.get(field);
    if (allowed.includes(value)) page.searchParams.set(field, value);
  }
  const changes = typeof BroadcastChannel === 'function' ? new BroadcastChannel('landing-consent') : null;
  let started = false;

  function setExpanded(expanded) {
    syncCopy();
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
  grantButton.addEventListener('click', () => choose('granted'));
  denyButton.addEventListener('click', () => choose('denied'));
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
    syncCopy();
  });
  if (readChoice() !== 'granted') clearMeasurement();
  start();
})();
