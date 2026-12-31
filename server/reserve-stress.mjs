// Illustrative, exact micro-value stress model. Not a calibrated credit opinion.
// Reserve is Pi, so its value falls with Pi; fee income is not new capital.
const micro = v => { const m=/^(\d+)(?:\.(\d{1,6}))?$/.exec(String(v)); if(!m) throw new TypeError('non-negative micro-value required'); return BigInt(m[1])*1000000n+BigInt((m[2]||'').padEnd(6,'0')); };
const text = n => `${n/1000000n}${n%1000000n ? '.'+(n%1000000n).toString().padStart(6,'0').replace(/0+$/,'') : ''}`;
export function stressReserve({ exposureUsd, reservePi, referencePriceUsd='1', spotPriceUsd, defaultBps=0, recoveryBps=0, refundBps=0, operationsUsd='0' }) {
 const E=micro(exposureUsd), R=micro(reservePi), P=micro(spotPriceUsd), P0=micro(referencePriceUsd), O=micro(operationsUsd);
 if(!P0 || !P) throw new TypeError('positive prices required');
 for(const n of [defaultBps,recoveryBps,refundBps]) if(!Number.isInteger(n)||n<0||n>10000) throw new TypeError('basis points out of range');
 const effective=P<P0*8n/10n?P0*8n/10n:P>P0*12n/10n?P0*12n/10n:P;
 const nonDefault=E*(10000n-BigInt(defaultBps))/10000n;
 const buyerValue=nonDefault*P/effective;
 const floor=nonDefault*8n/10n;
 const volatilityNeed=floor>buyerValue?floor-buyerValue:0n;
 // Conservative: defaults require replacing the 80% target less actual recovery.
 const defaultNeed=E*BigInt(defaultBps)*(10000n-BigInt(recoveryBps))*8n/1000000000n;
 const refundNeed=E*BigInt(refundBps)/10000n;
 const need=volatilityNeed+defaultNeed+refundNeed+O;
 const capitalValue=R*P/1000000n;
 const gap=need>capitalValue?need-capitalValue:0n;
 return { exposureUsd:text(E), spotPriceUsd:text(P), reserveValueUsd:text(capitalValue), volatilityNeedUsd:text(volatilityNeed), defaultNeedUsd:text(defaultNeed), refundLiquidityUsd:text(refundNeed), requiredValueUsd:text(need), shortfallUsd:text(gap), capitalPiRequired:text((need*1000000n+P-1n)/P), funded:gap===0n };
}
