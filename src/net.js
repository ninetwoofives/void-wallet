// Network settings for TESTNET and MAINNET, known tokens, prices.
export const NETS = {
  test: {
    label: 'TESTNET',
    sol: { vault: '', rpc: 'https://api.devnet.solana.com', genesis: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', name: 'devnet', tx: (id) => `https://explorer.solana.com/tx/${id}?cluster=devnet` },
    eth: { rpc: 'https://ethereum-sepolia-rpc.publicnode.com', chainId: 11155111n, name: 'sepolia', tx: (id) => `https://sepolia.etherscan.io/tx/${id}` },
    btc: { api: 'https://mempool.space/signet/api', name: 'signet', tx: (id) => `https://mempool.space/signet/tx/${id}` },
    base: { rpc: 'https://base-sepolia-rpc.publicnode.com', chainId: 84532n, name: 'base sepolia', opStack: true, tx: (id) => `https://sepolia.basescan.org/tx/${id}` },
    bnb: { rpc: 'https://bsc-testnet-rpc.publicnode.com', chainId: 97n, name: 'bnb testnet', tx: (id) => `https://testnet.bscscan.com/tx/${id}` },
    hype: { rpc: 'https://rpc.hyperliquid-testnet.xyz/evm', chainId: 998n, name: 'hyperevm testnet', tx: (id) => `https://testnet.purrsec.com/tx/${id}` },
    hood: { rpc: 'https://rpc.testnet.chain.robinhood.com', chainId: 46630n, name: 'robinhood testnet', tx: (id) => `https://explorer.testnet.chain.robinhood.com/tx/${id}` },
    arc: { rpc: 'https://rpc.testnet.arc.io', chainId: 5042002n, name: 'arc testnet', tx: (id) => `https://explorer.testnet.arc.io/tx/${id}` },
    ink: { rpc: 'https://rpc-gel-sepolia.inkonchain.com', chainId: 763373n, name: 'ink sepolia', opStack: true, tx: (id) => `https://explorer-sepolia.inkonchain.com/tx/${id}` },
  },
  main: {
    label: 'MAINNET',
    sol: { vault: '', rpc: 'https://solana-rpc.publicnode.com', genesis: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', name: 'solana', tx: (id) => `https://explorer.solana.com/tx/${id}` },
    eth: { rpc: 'https://ethereum-rpc.publicnode.com', chainId: 1n, name: 'ethereum', kyber: 'ethereum', tx: (id) => `https://etherscan.io/tx/${id}` },
    btc: { api: 'https://mempool.space/api', alt: ['https://blockstream.info/api'], name: 'bitcoin', tx: (id) => `https://mempool.space/tx/${id}` },
    base: { rpc: 'https://base-rpc.publicnode.com', chainId: 8453n, name: 'base', opStack: true, kyber: 'base', tx: (id) => `https://basescan.org/tx/${id}` },
    bnb: { rpc: 'https://bsc-rpc.publicnode.com', chainId: 56n, name: 'bnb chain', kyber: 'bsc', tx: (id) => `https://bscscan.com/tx/${id}` },
    hype: { rpc: 'https://rpc.hyperliquid.xyz/evm', chainId: 999n, name: 'hyperevm', kyber: 'hyperevm', tx: (id) => `https://hyperevmscan.io/tx/${id}` },
    // nodes, chain ids and explorers from each chain's own docs, chain ids checked live
    hood: { rpc: 'https://rpc.mainnet.chain.robinhood.com', chainId: 4663n, name: 'robinhood chain', kyber: 'robinhood', tx: (id) => `https://robinhoodchain.blockscout.com/tx/${id}` },
    arc: { rpc: 'https://rpc.mainnet.arc.io', chainId: 5042n, name: 'arc', kyber: 'arc', tx: (id) => `https://explorer.arc.io/tx/${id}` },
    ink: { rpc: 'https://rpc-gel.inkonchain.com', chainId: 57073n, name: 'ink', opStack: true, tx: (id) => `https://explorer.inkonchain.com/tx/${id}` },
  },
};

// cg = CoinGecko id, used for prices and the send limit
export const NATIVE = {
  sol: { sym: 'SOL', decimals: 9, cg: 'solana' },
  eth: { sym: 'ETH', decimals: 18, cg: 'ethereum' },
  btc: { sym: 'BTC', decimals: 8, cg: 'bitcoin' },
  base: { sym: 'ETH', decimals: 18, cg: 'ethereum' },
  bnb: { sym: 'BNB', decimals: 18, cg: 'binancecoin' },
  hype: { sym: 'HYPE', decimals: 18, cg: 'hyperliquid' },
  hood: { sym: 'ETH', decimals: 18, cg: 'ethereum' },
  // Arc pays gas in USDC: its native coin IS USDC (18 decimals). The ERC-20 at 0x3600…0000
  // is the same balance seen with 6 decimals, so it is never listed as a second token.
  arc: { sym: 'USDC', decimals: 18, cg: 'usd-coin' },
  ink: { sym: 'ETH', decimals: 18, cg: 'ethereum' },
};
export const ARC_USDC_ERC20 = '0x3600000000000000000000000000000000000000';
// Ethereum-style chains: one key and one 0x address works on all of them
export const EVM = ['eth', 'base', 'bnb', 'hype', 'hood', 'arc', 'ink'];
export const KNOWN_SPL = {
  test: { '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU': { sym: 'USDC', cg: 'usd-coin', decimals: 6 } },
  main: {
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { sym: 'USDC', cg: 'usd-coin', decimals: 6 },
    Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { sym: 'USDT', cg: 'tether', decimals: 6 },
    So11111111111111111111111111111111111111112: { sym: 'wSOL', cg: 'solana', decimals: 9 },
    JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { sym: 'JUP', cg: 'jupiter-exchange-solana', decimals: 6 },
    DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { sym: 'BONK', cg: 'bonk', decimals: 5 },
  },
};
export const KNOWN_ERC20 = {
  test: [
    { addr: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', sym: 'USDC', decimals: 6, cg: 'usd-coin' },
    { chain: 'base', addr: '0x036cbd53842c5426634e7929541ec2318f3dcf7e', sym: 'USDC', decimals: 6, cg: 'usd-coin' },
    { chain: 'arc', addr: '0x89b50855aa3be2f677cd6303cec089b5f319d72a', sym: 'EURC', decimals: 6 },
  ],
  main: [
    { addr: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', sym: 'USDC', decimals: 6, cg: 'usd-coin' },
    { addr: '0xdac17f958d2ee523a2206206994597c13d831ec7', sym: 'USDT', decimals: 6, cg: 'tether' },
    { addr: '0x6b175474e89094c44da98b954eedeac495271d0f', sym: 'DAI', decimals: 18, cg: 'dai' },
    // checked against each chain's node: symbol() and decimals()
    { chain: 'base', addr: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', sym: 'USDC', decimals: 6, cg: 'usd-coin' },
    { chain: 'bnb', addr: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', sym: 'USDC', decimals: 18, cg: 'usd-coin' },
    { chain: 'bnb', addr: '0x55d398326f99059ff775485246999027b3197955', sym: 'USDT', decimals: 18, cg: 'tether' },
    { chain: 'hype', addr: '0xb88339cb7199b77e23db6e890353e22632ba630f', sym: 'USDC', decimals: 6, cg: 'usd-coin' },
    { chain: 'hype', addr: '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb', sym: 'USDT0', decimals: 6, cg: 'tether' },
    { chain: 'arc', addr: '0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1', sym: 'EURC', decimals: 6 },
  ],
};
// per-send USD caps on mainnet; 0 = off
export const LIMITS = [100, 500, 2000, 10000, 0];
