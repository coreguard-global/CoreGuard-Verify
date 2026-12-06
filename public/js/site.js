/* Per-page boot for language and accessibility.
 *
 * Loaded by all seven public pages before their own script, so the document's
 * lang/dir and the language switcher exist even on a page whose script fails.
 * English is the default: with no `?lang=` and no stored choice nothing is
 * translated and `dir` stays `ltr`.
 */
import { initI18n } from './i18n.js';

initI18n();
