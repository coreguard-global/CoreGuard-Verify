import assert from 'node:assert/strict';
import {TRUST_KEYS} from '../web/src/lib/trust-keys';
import {AR} from '../web/src/lib/i18n-ar';
import {AR_EXTRA} from '../web/src/lib/i18n-ar-extra';
import {FR} from '../web/src/lib/i18n-fr';
import {ES} from '../web/src/lib/i18n-es';
import {PT} from '../web/src/lib/i18n-pt';
import {ID} from '../web/src/lib/i18n-id';
import {HI} from '../web/src/lib/i18n-hi';
let n=0;
const holders=(s:string)=>(s.match(/\{\w+\}/g)||[]).sort().join();
for(const [lang,dict] of Object.entries({ar:{...AR,...AR_EXTRA},fr:FR,es:ES,pt:PT,id:ID,hi:HI})) for(const key of TRUST_KEYS){assert.ok(dict[key],`${lang}: ${key}`);assert.equal(holders(key),holders(dict[key]),`${lang} placeholders: ${key}`);n+=2;}
console.log(`${n} trust-language checks passed: all six packs cover every new review text and placeholder. English remains the source.`);
