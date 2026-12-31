// A created A2U PaymentDTO is not proof that Pi moved. Strict read-back only.
import { toStroops } from './mandates.mjs';
const networks = { mainnet:['mainnet','Pi Network'], testnet:['testnet','Pi Testnet'] };
export function confirmOutgoing(dto, expected) {
 if (!dto || dto.identifier !== expected.paymentId || dto.direction !== 'app_to_user' || !networks[expected.network]?.includes(dto.network)) return false;
 if (dto.user_uid !== expected.uid || dto.from_address !== expected.fromWallet || dto.to_address !== expected.toWallet) return false;
 try { if (toStroops(String(dto.amount)) !== toStroops(String(expected.amountPi))) return false; } catch { return false; }
 return dto.status?.developer_completed === true && dto.status?.transaction_verified === true && !dto.status?.cancelled && !dto.status?.user_cancelled && dto.transaction?.verified === true && typeof dto.transaction.txid === 'string' && dto.transaction.txid.length >= 8;
}
export function validRequestKey(value) { return typeof value === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(value); }
export function canRequestBuyerCase(payment, session) { return !!session?.uid && payment?.uid === session.uid && payment.status === 'PAID'; }
