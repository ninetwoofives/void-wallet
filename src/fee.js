// Void Wallet's own fee: 0.5% of each swap, nothing else. Sends, burns,
// the vault and website signing stay free. The fee is shown on the swap
// review before you sign, and it's paid inside the swap itself:
//  - Solana: Jupiter takes it from the token you receive and pays it to
//    FEE.sol's token account for that token. If that account doesn't exist
//    yet, the swap simply has no fee.
//  - Ethereum, Base, BNB, HyperEVM, Robinhood, Arc: KyberSwap takes it from
//    the token you pay with and sends it to FEE.evm.
// An empty address turns the fee off on that side.
export const FEE = {
  bps: 50, // 0.5%
  sol: '7XS3JXjYbxARyxnjAZShjkuMqfwoFyenLqeH7X8w4To8', // Solana wallet that collects fees (its token accounts receive them)
  evm: '0x9BfF076F90F2f98Ecf33De312941Aca23664d8cE', // 0x address that collects fees on every EVM chain
};
export const feePct = (bps = FEE.bps) => `${bps / 100}%`;
