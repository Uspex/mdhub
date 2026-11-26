// Server messages. Replies to requests — in the client's language: the client sends X-MDHub-Lang with every request;
// devices and old clients without it get the instance language (MDHUB_LANG in .env, English by default). Logs and other
// texts outside a request — in the instance language too. Messages in the code are English templates, translations —
// public/js/shared/locales.
import { translate, translateN, pickLang } from '../public/js/shared/i18n.js';

let serverLang = 'en';
/** The instance language (settings.lang): main.mjs and deploy/update.mjs set it at startup. */
export function setDefaultLang(lang) { serverLang = pickLang(lang); }
export const defaultLang = () => serverLang;

export const reqLang = (req) => {
  const h = req?.headers?.['x-mdhub-lang'];
  return h ? pickLang(h) : serverLang;
};
/** Translate a message for this request: tr(req, englishTemplate, params). */
export const tr = (req, text, params) => translate(reqLang(req), text, params);
export const trN = (req, n, one, other, params) => translateN(reqLang(req), n, one, other, params);
/** A text outside a request (logs, console, update state) — in the instance language. */
export const trSrv = (text, params) => translate(serverLang, text, params);
