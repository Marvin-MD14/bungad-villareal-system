// src/utils/tabSession.js
//
// Keeps each browser TAB's login separate, so different people can be signed in
// at the same time on the same computer: e.g. the cashier at /cashierportal
// (-> /pos) in one tab, the owner at /owner/login in another, a staff member at
// /employee-portal/login in a third. Signing in or out in one tab never touches
// the others.
//
// How: the session keys the app already uses (authToken, authUser,
// authBusinesses, activeBusiness, loginPortal) are redirected from localStorage
// (shared by every tab) to sessionStorage (one per tab). No other file has to
// change - they keep calling localStorage.getItem('authToken') exactly as before.
//
// 'loginPortal' remembers WHICH login page this tab signed in from; the POS
// (/pos) only opens when it is 'cashier' (see utils/portals.js).
//
// Import this ONCE, before anything else, in main.jsx.
//
// Trade-off: a session now lives as long as its tab. Refreshing keeps you signed
// in; closing the tab (or the browser) signs you out, and a new tab asks for a
// login. For a shared till that is usually what you want.

const SESSION_KEYS = new Set([
  'authToken', 'authUser', 'authBusinesses', 'activeBusiness', 'loginPortal',
]);

(function install() {
  if (typeof window === 'undefined' || typeof Storage === 'undefined') return;
  if (Storage.prototype.__tabSessionInstalled) return;

  let local;
  let session;
  try {
    local = window.localStorage;
    session = window.sessionStorage;
  } catch {
    return; // storage blocked: leave the browser's behaviour alone
  }

  const proto = Storage.prototype;
  const { getItem, setItem, removeItem } = proto;
  const route = (store, key) => (store === local && SESSION_KEYS.has(key) ? session : store);

  proto.getItem = function patchedGetItem(key) {
    return getItem.call(route(this, key), key);
  };
  proto.setItem = function patchedSetItem(key, value) {
    return setItem.call(route(this, key), key, value);
  };
  proto.removeItem = function patchedRemoveItem(key) {
    return removeItem.call(route(this, key), key);
  };
  Object.defineProperty(proto, '__tabSessionInstalled', { value: true });

  // One-time clean-up: a login left in shared storage by the old version would
  // otherwise be ignored but linger forever.
  SESSION_KEYS.forEach((key) => {
    try { removeItem.call(local, key); } catch { /* ignore */ }
  });
}());