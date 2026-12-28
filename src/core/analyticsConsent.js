// src/core/analyticsConsent.js
export const CONSENT_KEY = 'ww_ga_consent_v1';
export const GA_MEASUREMENT_ID = 'G-FYW9EX8V5G';
export const GA_SCRIPT_ID = 'ww-ga-script';

export function getAnalyticsConsent() {
  if (typeof localStorage === 'undefined') return null;
  try {
    const val = localStorage.getItem(CONSENT_KEY);
    return val === 'granted' || val === 'denied' ? val : null;
  } catch {
    return null;
  }
}

export function clearGaCookies() {
  if (typeof document === 'undefined' || !document.cookie) return;
  const hostname = typeof location !== 'undefined' ? location.hostname : '';
  const parts = hostname ? hostname.split('.').filter(Boolean) : [];
  const domains = [undefined];
  if (hostname) {
    domains.push(hostname, `.${hostname}`);
    for (let i = 1; i < parts.length - 1; i++) {
      domains.push(`.${parts.slice(i).join('.')}`);
    }
  }
  const cookies = document.cookie.split(';');
  for (const raw of cookies) {
    const eqIdx = raw.indexOf('=');
    const name = (eqIdx >= 0 ? raw.slice(0, eqIdx) : raw).trim();
    if (!name || !/^(_ga|_gid|_gat)/.test(name)) continue;
    for (const dom of domains) {
      const domainAttr = dom ? `; domain=${dom}` : '';
      document.cookie = `${name}=; Max-Age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domainAttr}; SameSite=Lax`;
    }
  }
}

function ensureGtagStub() {
  if (typeof window === 'undefined') return null;
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag() {
      window.dataLayer.push(arguments);
    };
  }
  return window.gtag;
}

export function enableGoogleAnalytics() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window[`ga-disable-${GA_MEASUREMENT_ID}`] = false;
  const gtag = ensureGtagStub();
  if (gtag) {
    gtag('consent', 'update', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
  }
  if (!document.getElementById(GA_SCRIPT_ID)) {
    const s = document.createElement('script');
    s.id = GA_SCRIPT_ID;
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
    document.head.appendChild(s);
    if (gtag) {
      gtag('js', new Date());
      gtag('config', GA_MEASUREMENT_ID, {
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        anonymize_ip: true,
      });
    }
  }
}

export function disableGoogleAnalytics() {
  if (typeof window === 'undefined') return;
  window[`ga-disable-${GA_MEASUREMENT_ID}`] = true;
  if (typeof window.gtag === 'function') {
    window.gtag('consent', 'update', {
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
  }
  clearGaCookies();
}

export function setAnalyticsConsent(choice) {
  const normalized = choice === 'granted' ? 'granted' : 'denied';
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(CONSENT_KEY, normalized);
    } catch {}
  }
  if (normalized === 'granted') {
    enableGoogleAnalytics();
  } else {
    disableGoogleAnalytics();
  }
  return normalized;
}

export function initAnalyticsFromSavedConsent() {
  const saved = getAnalyticsConsent();
  if (saved === 'granted') {
    enableGoogleAnalytics();
  } else {
    if (typeof window !== 'undefined') {
      window[`ga-disable-${GA_MEASUREMENT_ID}`] = true;
    }
  }
  return saved;
}
